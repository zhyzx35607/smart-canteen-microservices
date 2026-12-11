import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const dishIds = [1, 2, 3];
const availableDishId = 1;
const changedDishId = 2;
const otherUserDishId = 3;
const merchantId = 1;
const changedPriceCents = 2468;
const cartPriceCents = 1579;
const alwaysOpenPeriods = Array.from({ length: 7 }, (_, index) => ({
  dayOfWeek: index + 1,
  openTime: "00:00",
  closeTime: "23:59:59"
}));

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("收藏冒烟测试需要 MYSQL_PASSWORD。");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"
  ], {
    encoding: "utf8",
    input: sql,
    env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

function shanghaiDateTimeInput(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Favorite-${String(Date.now()).slice(-10)}`;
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

async function favoriteFromDishDetail(page, dishId) {
  const card = page.locator("#dish-grid .dc").filter({
    has: page.locator(`[data-favorite-dish="${dishId}"]`)
  });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "营养与食材详情" }).click();
  const detailFavorite = page.locator(`#dish-detail-content [data-favorite-dish="${dishId}"]`);
  await detailFavorite.click();
  await expect(detailFavorite).toHaveAttribute("aria-pressed", "true");
  await page.locator("#dish-detail-content button").filter({ hasText: "完成" }).click();
  await expect(card.locator(`[data-favorite-dish="${dishId}"]`)).toHaveAttribute("aria-pressed", "true");
}

async function favoriteFromMenuCard(page, dishId) {
  const favorite = page.locator(`#dish-grid [data-favorite-dish="${dishId}"]`);
  await expect(favorite).toBeVisible();
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
}

test("真实服务按账号保存收藏，重新登录后展示当前价格和售卖状态并加入购物车", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const originalDishes = {};
  const originalInventory = {};
  for (const id of dishIds) {
    const dish = await (await request.get(`${apiBase}/api/menu/dishes/${id}`)).json();
    expect(dish.code).toBe(0);
    originalDishes[id] = dish.data;
    const inventory = await (await request.get(`${apiBase}/api/menu/inventory/${id}`)).json();
    expect(inventory.code).toBe(0);
    originalInventory[id] = inventory.data;
  }

  const reasonTag = `favorite-smoke-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let merchantToken;
  let originalWindowConfig;
  let restoreMenuItem;
  let diner;
  let otherDiner;
  let merchant;
  let userContext;
  let otherContext;

  try {
    diner = await register(request, "收藏冒烟顾客甲");
    otherDiner = await register(request, "收藏冒烟顾客乙");
    merchant = await register(request, "收藏冒烟窗口");
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=${merchantId} WHERE id=${merchant.userId}`);
    const merchantLogin = await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchant.phone, password: merchant.password, loginType: "password" }
    });
    const merchantLoginResult = await merchantLogin.json();
    expect(merchantLoginResult.code).toBe(0);
    merchantToken = merchantLoginResult.data.accessToken;

    const windowConfig = await (await request.get(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
      headers: auth(merchantToken)
    })).json();
    expect(windowConfig.code).toBe(0);
    originalWindowConfig = windowConfig.data;
    const openWindow = await request.put(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
      headers: auth(merchantToken),
      data: { weeklyPeriods: alwaysOpenPeriods, paused: false, resumeAt: null, pauseReason: null }
    });
    expect((await openWindow.json()).code).toBe(0);

    for (const id of dishIds) {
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

    await favoriteFromDishDetail(page, availableDishId);
    await favoriteFromDishDetail(page, changedDishId);
    const dinerFavorites = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(dinerFavorites.code).toBe(0);
    expect(dinerFavorites.data.map(item => Number(item.dishId)).sort()).toEqual([availableDishId, changedDishId]);
    expect(dinerFavorites.data.find(item => Number(item.dishId) === availableDishId).counterId).toBeTruthy();

    await favoriteFromMenuCard(page, otherUserDishId);
    const addedFavorite = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(addedFavorite.data.map(item => Number(item.dishId))).toContain(otherUserDishId);
    const cancelFavorite = page.locator(`#dish-grid [data-favorite-dish="${otherUserDishId}"]`);
    await cancelFavorite.click();
    await expect(cancelFavorite).toHaveAttribute("aria-pressed", "false");
    const favoritesAfterCancel = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(favoritesAfterCancel.code).toBe(0);
    expect(favoritesAfterCancel.data.map(item => Number(item.dishId)).sort()).toEqual([availableDishId, changedDishId]);

    otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await otherPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await otherPage.goto("/user.html");
    await login(otherPage, otherDiner);
    await expect(otherPage.locator('[data-tab="favorites"]')).toContainText("我的常点");
    await otherPage.locator('[data-tab="favorites"]').click();
    await expect(otherPage.locator("#favorite-page-list")).toContainText("还没有收藏菜品");
    await otherPage.locator('[data-tab="menu"]').click();
    await favoriteFromMenuCard(otherPage, otherUserDishId);
    const otherFavorites = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(otherDiner.accessToken)
    })).json();
    expect(otherFavorites.code).toBe(0);
    expect(otherFavorites.data.map(item => Number(item.dishId))).toEqual([otherUserDishId]);
    await otherPage.locator('[data-tab="favorites"]').click();
    await expect(otherPage.locator("#favorite-page-list [data-favorite-card]")).toHaveCount(1);
    await expect(otherPage.locator(`#favorite-page-list [data-favorite-card="${otherUserDishId}"]`)).toBeVisible();
    await otherPage.reload();
    await otherPage.locator('[data-tab="favorites"]').click();
    await expect(otherPage.locator(`#favorite-page-list [data-favorite-card="${otherUserDishId}"]`)).toBeVisible();

    await page.locator("#btn-login-out").click();
    await expect(page.locator("#btn-login-out")).toHaveText("登录");
    await page.reload();
    await login(page, diner);
    await page.locator('[data-tab="favorites"]').click();
    const availableCard = page.locator(`#favorite-page-list [data-favorite-card="${availableDishId}"]`);
    const changedCard = page.locator(`#favorite-page-list [data-favorite-card="${changedDishId}"]`);
    await expect(availableCard).toBeVisible();
    await expect(changedCard).toBeVisible();
    await expect(changedCard.locator(".favorite-dish-meta").first()).toContainText(/\([^)]+\)/);
    await expect(changedCard).toContainText(`当前价格 ¥${(originalDishes[changedDishId].priceCents / 100).toFixed(2)}`);
    await expect(page.locator(`#favorite-page-list [data-favorite-card="${otherUserDishId}"]`)).toHaveCount(0);

    const changedDish = { ...originalDishes[changedDishId], priceCents: changedPriceCents };
    const priceUpdate = await request.put(`${apiBase}/api/menu/dishes/${changedDishId}`, {
      headers: auth(merchantToken), data: changedDish
    });
    expect((await priceUpdate.json()).code).toBe(0);
    const soldOut = await request.put(`${apiBase}/api/menu/inventory/${changedDishId}/sold-out`, {
      headers: auth(merchantToken),
      data: { soldOut: true, reason: `${reasonTag}-售罄` }
    });
    expect((await soldOut.json()).code).toBe(0);

    await page.locator('[data-tab="menu"]').click();
    await page.locator('[data-tab="favorites"]').click();
    await expect(changedCard).toContainText(`当前价格 ¥${(changedPriceCents / 100).toFixed(2)}`);
    await expect(changedCard).toContainText("已售罄");
    await expect(changedCard.locator(`[data-favorite-add="${changedDishId}"]`)).toBeDisabled();

    const unlisted = await request.put(`${apiBase}/api/menu/dishes/${changedDishId}/on-shelf`, {
      headers: auth(merchantToken)
    });
    expect((await unlisted.json()).code).toBe(0);
    await page.locator('[data-tab="menu"]').click();
    await page.locator('[data-tab="favorites"]').click();
    await expect(changedCard).toContainText("当前未售卖");
    await expect(changedCard.locator(`[data-favorite-add="${changedDishId}"]`)).toBeDisabled();

    const availableOnly = page.locator("#favorite-page-list [data-favorite-available-only]");
    await availableOnly.check();
    await expect(changedCard).toHaveCount(0);
    await expect(availableCard).toBeVisible();
    await availableOnly.uncheck();
    await expect(changedCard).toBeVisible();

    const pauseWindow = await request.put(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
      headers: auth(merchantToken),
      data: {
        weeklyPeriods: alwaysOpenPeriods,
        paused: true,
        resumeAt: shanghaiDateTimeInput(new Date(Date.now() + 2 * 60 * 60 * 1000)),
        pauseReason: reasonTag
      }
    });
    expect((await pauseWindow.json()).code).toBe(0);
    const favoritesWhilePaused = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(favoritesWhilePaused.code).toBe(0);
    const pausedFavorite = favoritesWhilePaused.data.find(item => Number(item.dishId) === availableDishId);
    expect(pausedFavorite).toMatchObject({
      available: false,
      availabilityStatus: "WINDOW_PAUSED",
      reason: reasonTag
    });
    await page.locator('[data-tab="menu"]').click();
    await page.locator('[data-tab="favorites"]').click();
    await expect(availableCard).toContainText("窗口临时暂停接单");
    await expect(availableCard).toContainText(`暂停说明：${reasonTag}`);
    await expect(availableCard.locator(`[data-favorite-add="${availableDishId}"]`)).toBeDisabled();

    const resumedWindow = await request.put(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
      headers: auth(merchantToken),
      data: { weeklyPeriods: alwaysOpenPeriods, paused: false, resumeAt: null, pauseReason: null }
    });
    expect((await resumedWindow.json()).code).toBe(0);
    await page.locator('[data-tab="menu"]').click();
    await page.locator('[data-tab="favorites"]').click();
    await expect(availableCard).toContainText("可售");
    const cartPriceUpdate = await request.put(`${apiBase}/api/menu/dishes/${availableDishId}`, {
      headers: auth(merchantToken),
      data: { ...originalDishes[availableDishId], priceCents: cartPriceCents }
    });
    expect((await cartPriceUpdate.json()).code).toBe(0);
    await page.locator("#tab-favorites [data-favorite-refresh]").click();
    await expect(availableCard).toContainText(`当前价格 ¥${(cartPriceCents / 100).toFixed(2)}`);
    await availableCard.locator(`[data-favorite-add="${availableDishId}"]`).click();
    await expect(page.locator("#cart-count")).toHaveText("1");
    const cartItem = page.locator("#cart-items .cart-review-item");
    await expect(cartItem).toHaveCount(1);
    await expect(cartItem.locator(".cn")).toHaveText(`${originalDishes[availableDishId].dishName} × 1`);
    await expect(cartItem.locator(".cp")).toHaveText(`¥${(cartPriceCents / 100).toFixed(2)}`);
    await expect(page.locator("#cart-total")).toHaveText((cartPriceCents / 100).toFixed(2));

    const menuItemValues = mysql(`
      SELECT CONCAT_WS(',', i.id, i.daily_menu_id, i.dish_id, i.stock_init, i.stock_left,
        QUOTE(i.created_at), i.stock_adjustment, i.sold_out,
        IFNULL(QUOTE(i.availability_from), 'NULL'), IFNULL(QUOTE(i.availability_until), 'NULL'), QUOTE(i.updated_at))
      FROM canteen_menu.daily_menu_item i JOIN canteen_menu.daily_menu m ON m.id=i.daily_menu_id
      WHERE m.biz_date=CURDATE() AND m.merchant_id=${merchantId} AND i.dish_id=${availableDishId}
    `);
    expect(menuItemValues).not.toBe("");
    restoreMenuItem = `INSERT INTO canteen_menu.daily_menu_item
      (id, daily_menu_id, dish_id, stock_init, stock_left, created_at, stock_adjustment,
       sold_out, availability_from, availability_until, updated_at) VALUES (${menuItemValues})`;
    mysql(`DELETE i FROM canteen_menu.daily_menu_item i
      JOIN canteen_menu.daily_menu m ON m.id=i.daily_menu_id
      WHERE m.biz_date=CURDATE() AND m.merchant_id=${merchantId} AND i.dish_id=${availableDishId}`);

    // 收藏页仍显示旧供应快照，加购时必须重新查询今日菜单。
    await expect(availableCard.locator(`[data-favorite-add="${availableDishId}"]`)).toBeEnabled();
    await availableCard.locator(`[data-favorite-add="${availableDishId}"]`).click();
    await expect(availableCard).toContainText("今日未供应");
    await expect(availableCard.locator(`[data-favorite-add="${availableDishId}"]`)).toBeDisabled();
    await expect(page.locator("#cart-count")).toHaveText("1");
    await expect(cartItem.locator(".cn")).toHaveText(`${originalDishes[availableDishId].dishName} × 1`);
    const withdrawnFavorites = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(withdrawnFavorites.code).toBe(0);
    expect(withdrawnFavorites.data.find(item => Number(item.dishId) === availableDishId)).toMatchObject({
      available: false, availabilityStatus: "NOT_ON_MENU", currentPriceCents: cartPriceCents
    });
  } finally {
    if (restoreMenuItem) mysql(restoreMenuItem);
    if (merchantToken) {
      if (originalWindowConfig) {
        await request.put(`${apiBase}/api/menu/merchants/${merchantId}/window-hours`, {
          headers: auth(merchantToken),
          data: {
            weeklyPeriods: originalWindowConfig.weeklyPeriods || [],
            paused: originalWindowConfig.paused === true || originalWindowConfig.status === "PAUSED",
            resumeAt: originalWindowConfig.resumeAt || null,
            pauseReason: originalWindowConfig.pauseReason || null
          }
        }).catch(() => {});
      }
      for (const id of dishIds) {
        await request.put(`${apiBase}/api/menu/dishes/${id}`, {
          headers: auth(merchantToken), data: originalDishes[id]
        }).catch(() => {});
        await request.put(`${apiBase}/api/menu/inventory/${id}/quantity`, {
          headers: auth(merchantToken),
          data: { stockLeft: Number(originalInventory[id].stockLeft), reason: `${reasonTag}-恢复库存` }
        }).catch(() => {});
        await request.put(`${apiBase}/api/menu/inventory/${id}/sold-out`, {
          headers: auth(merchantToken),
          data: { soldOut: Boolean(originalInventory[id].soldOut), reason: `${reasonTag}-恢复售卖状态` }
        }).catch(() => {});
        const currentDish = await request.get(`${apiBase}/api/menu/dishes/${id}`, {
          headers: auth(merchantToken)
        }).then(response => response.json()).catch(() => null);
        if (currentDish?.code === 0 && Number(currentDish.data?.onShelf) !== Number(originalDishes[id]?.onShelf)) {
          await request.put(`${apiBase}/api/menu/dishes/${id}/on-shelf`, {
            headers: auth(merchantToken)
          }).catch(() => {});
        }
      }
    }
    const userIds = [diner?.userId, otherDiner?.userId, merchant?.userId].filter(Boolean).join(",") || "0";
    mysql(`
      DELETE FROM canteen_user.user_favorite_dish WHERE user_id IN (${userIds});
      DELETE FROM canteen_menu.inventory_adjustment WHERE reason LIKE '${reasonTag}%';
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});
    `);
    await userContext?.close().catch(() => {});
    await otherContext?.close().catch(() => {});
  }
});
