import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const merchantId = 1;
const availableDishId = 1;
const soldOutDishId = 2;
const changedPriceCents = 2468;
const alwaysOpenPeriods = Array.from({ length: 7 }, (_, index) => ({
  dayOfWeek: index + 1,
  openTime: "00:00",
  closeTime: "23:59:59"
}));

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("套餐冒烟测试需要 MYSQL_PASSWORD。");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"
  ], {
    encoding: "utf8",
    input: sql,
    env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

function sqlValue(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

async function register(request, nickname, createdPhones) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  createdPhones.push(phone);
  const password = `Saved-${String(Date.now()).slice(-10)}`;
  const response = await request.post(`${apiBase}/api/user/auth/register`, {
    data: { phone, password, nickname }
  });
  const result = await response.json();
  expect(result.code).toBe(0);
  return { phone, password, userId: Number(result.data.userId), accessToken: result.data.accessToken };
}

async function login(page, account) {
  await page.locator("#btn-login-out").click();
  await page.locator("#l-phone").fill(account.phone);
  await page.locator("#l-pass").fill(account.password);
  await page.locator("#login-form button").click();
  await expect(page.locator("#login-modal")).toHaveClass(/hidden/);
}

test("真实服务保存并编辑套餐、替换缺货菜品后加入当前购物车并可移除", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const availableDishResult = await (await request.get(`${apiBase}/api/menu/dishes/${availableDishId}`)).json();
  const soldOutDishResult = await (await request.get(`${apiBase}/api/menu/dishes/${soldOutDishId}`)).json();
  expect(availableDishResult.code).toBe(0);
  expect(soldOutDishResult.code).toBe(0);
  const originalDishes = {
    [availableDishId]: availableDishResult.data,
    [soldOutDishId]: soldOutDishResult.data
  };

  const reasonTag = `saved-meal-smoke-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const originalMenuState = JSON.parse(mysql(`
    SELECT COALESCE(JSON_ARRAYAGG(JSON_OBJECT(
      'dishId', d.id,
      'priceCents', d.price_cents,
      'onShelf', d.on_shelf,
      'dishUpdatedAt', DATE_FORMAT(d.updated_at, '%Y-%m-%d %H:%i:%s'),
      'menuItemId', i.id,
      'stockInit', i.stock_init,
      'stockLeft', i.stock_left,
      'stockAdjustment', i.stock_adjustment,
      'soldOut', i.sold_out,
      'availabilityFrom', TIME_FORMAT(i.availability_from, '%H:%i:%s'),
      'availabilityUntil', TIME_FORMAT(i.availability_until, '%H:%i:%s'),
      'itemUpdatedAt', DATE_FORMAT(i.updated_at, '%Y-%m-%d %H:%i:%s')
    )), JSON_ARRAY())
    FROM canteen_menu.dish d
    LEFT JOIN canteen_menu.daily_menu m
      ON m.merchant_id = d.merchant_id AND m.biz_date = CURDATE() AND m.deleted_at IS NULL
    LEFT JOIN canteen_menu.daily_menu_item i
      ON i.daily_menu_id = m.id AND i.dish_id = d.id
    WHERE d.id IN (${availableDishId}, ${soldOutDishId})
  `));
  let merchantToken;
  let originalWindowConfig;
  let userContext;
  let diner;
  let merchant;
  const createdPhones = [];

  try {
    expect(originalMenuState).toHaveLength(2);
    expect(originalMenuState.every(item => item.menuItemId !== null)).toBe(true);
    mysql(`${originalMenuState.map(item => `
      UPDATE canteen_menu.daily_menu_item
      SET availability_from='00:00:00', availability_until='23:59:59'
      WHERE id=${sqlValue(item.menuItemId)}
    `).join(";\n")};`);
    diner = await register(request, "套餐冒烟顾客", createdPhones);
    merchant = await register(request, "套餐冒烟窗口", createdPhones);
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=${merchantId} WHERE id=${merchant.userId}`);
    const merchantLogin = await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchant.phone, password: merchant.password, loginType: "password" }
    });
    const merchantLoginResult = await merchantLogin.json();
    expect(merchantLoginResult.code).toBe(0);
    merchantToken = merchantLoginResult.data.accessToken;

    const windowResult = await (await request.get(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
      headers: auth(merchantToken)
    })).json();
    expect(windowResult.code).toBe(0);
    originalWindowConfig = windowResult.data;
    const openWindow = await request.put(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
      headers: auth(merchantToken),
      data: { weeklyPeriods: alwaysOpenPeriods, paused: false, resumeAt: null, pauseReason: null }
    });
    expect((await openWindow.json()).code).toBe(0);

    for (const id of [availableDishId, soldOutDishId]) {
      if (Number(originalDishes[id].onShelf) !== 1) {
        const listed = await request.put(`${apiBase}/api/menu/dishes/${id}/on-shelf`, {
          headers: auth(merchantToken)
        });
        expect((await listed.json()).code).toBe(0);
      }
      const stock = await request.put(`${apiBase}/api/menu/inventory/${id}/quantity`, {
        headers: auth(merchantToken),
        data: { stockLeft: 6, reason: `${reasonTag}-准备库存` }
      });
      expect((await stock.json()).code).toBe(0);
      const available = await request.put(`${apiBase}/api/menu/inventory/${id}/sold-out`, {
        headers: auth(merchantToken),
        data: { soldOut: false, reason: `${reasonTag}-准备售卖` }
      });
      expect((await available.json()).code).toBe(0);
    }

    userContext = await browser.newContext();
    const page = await userContext.newPage();
    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/user.html");
    await login(page, diner);

    for (const id of [availableDishId, soldOutDishId]) {
      const dishName = originalDishes[id].name;
      const card = page.locator("#dish-grid .dc").filter({
        has: page.getByText(dishName, { exact: true })
      });
      await expect(card).toBeVisible();
      const quantity = id === availableDishId ? 2 : 1;
      for (let index = 0; index < quantity; index += 1) {
        await card.getByRole("button", { name: `添加${dishName}` }).click();
      }
    }
    await expect(page.locator("#cart-count")).toHaveText("3");

    page.once("dialog", dialog => dialog.accept("工作日午餐"));
    const saveResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/user/saved-meals") && response.request().method() === "POST"
    );
    await page.locator("[data-saved-meal-save]").click();
    expect((await (await saveResponse).json()).code).toBe(0);
    await expect(page.locator("#cart-count")).toHaveText("3");

    const changedDish = { ...originalDishes[availableDishId], priceCents: changedPriceCents };
    const priceUpdate = await request.put(`${apiBase}/api/menu/dishes/${availableDishId}`, {
      headers: auth(merchantToken), data: changedDish
    });
    expect((await priceUpdate.json()).code).toBe(0);
    const soldOut = await request.put(`${apiBase}/api/menu/inventory/${soldOutDishId}/sold-out`, {
      headers: auth(merchantToken),
      data: { soldOut: true, reason: `${reasonTag}-售罄` }
    });
    expect((await soldOut.json()).code).toBe(0);

    const cartRows = page.locator("#cart-items .cart-review-item");
    while (await cartRows.count()) await cartRows.first().locator(".cx").click();
    await expect(page.locator("#cart-count")).toHaveText("0");

    await page.locator('[data-tab="saved-meals"]').click();
    const mealCard = page.locator('#saved-meals-list [data-saved-meal-card]').filter({ hasText: "工作日午餐" });
    await expect(mealCard).toBeVisible();
    await expect(mealCard).toContainText(`保存时 ¥${(originalDishes[availableDishId].priceCents / 100).toFixed(2)}`);
    await expect(mealCard).toContainText(`当前 ¥${(changedPriceCents / 100).toFixed(2)}`);
    await expect(mealCard).toContainText("价格已变化");
    await expect(mealCard).toContainText("已售罄");
    const initialCurrentTotal = (changedPriceCents * 2 + originalDishes[soldOutDishId].priceCents) / 100;
    await expect(mealCard.locator(".saved-meal-total strong"))
      .toHaveText(`¥${initialCurrentTotal.toFixed(2)}`);

    await mealCard.locator("[data-saved-meal-edit]").click();
    const editor = mealCard.locator('[aria-label="编辑套餐"]');
    await expect(editor).toBeVisible();
    await editor.locator("[data-saved-meal-edit-name]").fill("工作日午餐加量");
    await editor.locator(`[data-saved-meal-edit-quantity="${availableDishId}"]`).fill("3");
    const editedTotal = (changedPriceCents * 3 + originalDishes[soldOutDishId].priceCents) / 100;
    await expect(editor.locator("[data-saved-meal-edit-total]"))
      .toHaveText(`¥${editedTotal.toFixed(2)}`);
    const savedMealId = await mealCard.getAttribute("data-saved-meal-card");
    const updateResponse = page.waitForResponse(response =>
      response.url().endsWith(`/api/user/saved-meals/${savedMealId}`)
      && response.request().method() === "PUT"
    );
    await editor.locator("[data-saved-meal-save-edit]").click();
    expect((await (await updateResponse).json()).code).toBe(0);

    const editedMealCard = page.locator('#saved-meals-list [data-saved-meal-card]')
      .filter({ hasText: "工作日午餐加量" });
    await expect(editedMealCard).toBeVisible();
    await expect(editedMealCard.locator(".saved-meal-total strong"))
      .toHaveText(`¥${editedTotal.toFixed(2)}`);

    await editedMealCard.locator("[data-saved-meal-add]").click();
    const review = editedMealCard.locator('[aria-label="套餐加入购物车复核"]');
    await expect(review).toBeVisible();
    const soldOutChoice = review.locator(`[data-saved-meal-review-choice="${soldOutDishId}"]`);
    await expect(soldOutChoice).toHaveValue("");
    await expect(review.locator(`[data-saved-meal-review-row="${soldOutDishId}"]`))
      .toContainText("已售罄");
    await soldOutChoice.selectOption(String(availableDishId));
    await expect(review.locator("[data-saved-meal-review-total]"))
      .toHaveText(`¥${(changedPriceCents * 4 / 100).toFixed(2)}`);
    await review.locator("[data-saved-meal-review-confirm]").click();

    await expect(page.locator("#cart-count")).toHaveText("4");
    await expect(page.locator("#cart-items .cn")).toHaveText(`${originalDishes[availableDishId].name} × 4`);
    await expect(page.locator("#cart-total")).toHaveText("98.72");
    await expect(page.locator("#cart-items .cn")).not.toContainText(originalDishes[soldOutDishId].name);

    while (await cartRows.count()) await cartRows.first().locator(".cx").click();
    await expect(page.locator("#cart-count")).toHaveText("0");
    await editedMealCard.locator("[data-saved-meal-add]").click();
    const removalReview = editedMealCard.locator('[aria-label="套餐加入购物车复核"]');
    await expect(removalReview).toBeVisible();
    await expect(removalReview.locator(`[data-saved-meal-review-choice="${soldOutDishId}"]`))
      .toHaveValue("");
    await expect(removalReview.locator("[data-saved-meal-review-total]"))
      .toHaveText("¥74.04");
    await removalReview.locator("[data-saved-meal-review-confirm]").click();
    await expect(page.locator("#cart-count")).toHaveText("3");
    await expect(page.locator("#cart-items .cn"))
      .toHaveText(`${originalDishes[availableDishId].name} × 3`);
    await expect(page.locator("#cart-total")).toHaveText("74.04");

    const saved = await (await request.get(`${apiBase}/api/user/saved-meals`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(saved.code).toBe(0);
    expect(saved.data).toHaveLength(1);
    expect(saved.data[0].name).toBe("工作日午餐加量");
    expect(saved.data[0].items.map(item => Number(item.dishId)).sort()).toEqual([availableDishId, soldOutDishId]);
    expect(saved.data[0].items.find(item => Number(item.dishId) === availableDishId).quantity).toBe(3);
    expect(saved.data[0].items.find(item => Number(item.dishId) === availableDishId).savedPriceCents)
      .toBe(changedPriceCents);
  } finally {
    await userContext?.close();

    const cleanupFailures = [];
    if (merchantToken && originalWindowConfig) {
      try {
        const response = await request.put(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
          headers: auth(merchantToken),
          data: {
            weeklyPeriods: originalWindowConfig.weeklyPeriods,
            paused: originalWindowConfig.paused,
            resumeAt: originalWindowConfig.resumeAt,
            pauseReason: originalWindowConfig.pauseReason
          }
        });
        expect((await response.json()).code).toBe(0);
      } catch (error) {
        cleanupFailures.push(error);
      }
    }

    if (merchantToken) {
      for (const item of originalMenuState) {
        try {
          const quantity = await request.put(`${apiBase}/api/menu/inventory/${item.dishId}/quantity`, {
            headers: auth(merchantToken),
            data: { stockLeft: Number(item.stockLeft), reason: `${reasonTag}-恢复库存` }
          });
          expect((await quantity.json()).code).toBe(0);

          const soldOut = await request.put(`${apiBase}/api/menu/inventory/${item.dishId}/sold-out`, {
            headers: auth(merchantToken),
            data: { soldOut: Boolean(item.soldOut), reason: `${reasonTag}-恢复售卖状态` }
          });
          expect((await soldOut.json()).code).toBe(0);
        } catch (error) {
          cleanupFailures.push(error);
        }
      }
    }

    try {
      const statements = [];
      for (const item of originalMenuState) {
        statements.push(`
          UPDATE canteen_menu.dish
          SET price_cents=${sqlValue(item.priceCents)}, on_shelf=${sqlValue(item.onShelf)},
              updated_at=${sqlValue(item.dishUpdatedAt)}
          WHERE id=${sqlValue(item.dishId)}
        `);
        if (item.menuItemId !== null) {
          statements.push(`
            UPDATE canteen_menu.daily_menu_item
            SET stock_init=${sqlValue(item.stockInit)}, stock_left=${sqlValue(item.stockLeft)},
                stock_adjustment=${sqlValue(item.stockAdjustment)}, sold_out=${sqlValue(item.soldOut)},
                availability_from=${sqlValue(item.availabilityFrom)},
                availability_until=${sqlValue(item.availabilityUntil)},
                updated_at=${sqlValue(item.itemUpdatedAt)}
            WHERE id=${sqlValue(item.menuItemId)}
          `);
        }
      }
      statements.push(`DELETE FROM canteen_menu.inventory_adjustment WHERE reason LIKE '${reasonTag}-%'`);

      if (createdPhones.length) {
        const phones = createdPhones.map(sqlValue).join(", ");
        statements.push(`
          DELETE FROM canteen_user.refresh_token
          WHERE user_id IN (SELECT id FROM canteen_user.user WHERE phone IN (${phones}))
        `);
        statements.push(`
          DELETE FROM canteen_user.user_favorite_dish
          WHERE user_id IN (SELECT id FROM canteen_user.user WHERE phone IN (${phones}))
        `);
        statements.push(`
          DELETE FROM canteen_user.user_saved_meal
          WHERE user_id IN (SELECT id FROM canteen_user.user WHERE phone IN (${phones}))
        `);
        statements.push(`DELETE FROM canteen_user.user WHERE phone IN (${phones})`);
      }
      mysql(`${statements.join(";\n")};`);
    } catch (error) {
      cleanupFailures.push(error);
    }
    if (cleanupFailures.length) {
      console.error("套餐冒烟测试清理失败", cleanupFailures);
      throw cleanupFailures[0];
    }
  }
});
