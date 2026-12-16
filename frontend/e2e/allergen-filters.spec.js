import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("请通过 MYSQL_PASSWORD 环境变量提供本地数据库密码。");
  return execFileSync("docker", ["exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"], {
    encoding: "utf8", input: `SET time_zone = '+08:00';\n${sql}`, env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Allergen-${String(Date.now()).slice(-10)}`;
  const response = await request.post(`${apiBase}/api/user/auth/register`, {
    data: { phone, password, nickname }
  });
  const result = await response.json();
  expect(result.code).toBe(0);
  return { phone, password, userId: Number(result.data.userId) };
}

async function authHeaders(request, account) {
  const response = await request.post(`${apiBase}/api/user/auth/login`, {
    data: { phone: account.phone, password: account.password, loginType: "password" }
  });
  const result = await response.json();
  expect(result.code).toBe(0);
  return { Authorization: `Bearer ${result.data.accessToken}` };
}

async function login(page, account) {
  await page.locator("#btn-login-out").click();
  await page.locator("#l-phone").fill(account.phone);
  await page.locator("#l-pass").fill(account.password);
  await page.locator("#login-form button").click();
  await expect(page.locator("#login-modal")).toHaveClass(/hidden/);
}

function menuResponse(page, allergen, includeUnknownAllergens = false) {
  return page.waitForResponse(response => {
    if (!response.url().includes("/api/menu/daily?")) return false;
    const query = new URL(response.url()).searchParams;
    return query.get("excludedAllergens") === allergen
      && query.get("includeUnknownAllergens") === String(includeUnknownAllergens);
  });
}

function dietaryMenuResponse(page, tag) {
  return page.waitForResponse(response => {
    if (!response.url().includes("/api/menu/daily?")) return false;
    const query = new URL(response.url()).searchParams;
    return query.get("dietaryTags") === tag
      && !query.has("excludedAllergens")
      && query.get("includeUnknownAllergens") === "false";
  });
}

test("商家维护多种过敏原后，学生可按过敏原筛选、查看成分、结算前复核并下单保存声明快照", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const run = Date.now();
  const dishes = [
    { label: "花生菜", name: `过敏原烟测花生菜 ${run}`, ingredients: "鸡肉、花生、辣椒、酱油（过敏原筛选烟测）", allergens: "花生", dietaryTags: "", commonAllergen: "花生" },
    { label: "芝麻菜", name: `过敏原烟测芝麻菜 ${run}`, ingredients: "牛肉、芝麻、芒果、米饭（过敏原筛选烟测）", allergens: "芝麻,芒果", dietaryTags: "", customAllergen: "芝麻、芒果" },
    { label: "安全菜", name: `过敏原烟测安全菜 ${run}`, ingredients: "米饭、鸡肉、西兰花（过敏原筛选烟测）", allergens: "", dietaryTags: "" },
    { label: "素食菜", name: `过敏原烟测素食菜 ${run}`, ingredients: "菌菇、豆腐、米饭（饮食偏好筛选烟测）", allergens: "大豆", dietaryTags: "vegetarian", commonAllergen: "大豆" },
    { label: "声明未知菜", name: `过敏原烟测声明未知菜 ${run}`, ingredients: "鸡肉、米饭（过敏原声明未知筛选烟测）", allergens: "", dietaryTags: "", allergenInfoProvided: false }
  ];
  let merchant;
  let diner;
  let merchantContext;
  let dinerContext;
  let dailyMenuId;
  let originalMenuHours;
  let merchantHeaders;
  let dinerHeaders;
  let originalWindowHours;
  let orderId;
  let orderCanceled = false;
  let createdDailyMenu = false;

  try {
    merchant = await register(request, "过敏原烟测商家");
    diner = await register(request, "过敏原烟测学生");
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);
    merchantHeaders = await authHeaders(request, merchant);
    dinerHeaders = await authHeaders(request, diner);

    const windowHours = await (await request.get(
      `${apiBase}/api/menu/merchants/1/window-hours`, { headers: merchantHeaders }
    )).json();
    expect(windowHours.code).toBe(0);
    originalWindowHours = windowHours.data;
    const opened = await (await request.put(`${apiBase}/api/menu/merchants/1/window-hours`, {
      headers: merchantHeaders,
      data: {
        weeklyPeriods: Array.from({ length: 7 }, (_, index) => ({
          dayOfWeek: index + 1, openTime: "00:00", closeTime: "23:59"
        })),
        paused: false,
        resumeAt: null,
        pauseReason: null
      }
    })).json();
    expect(opened.code).toBe(0);

    const existingMenu = mysql(`SELECT CONCAT(id,'|',TIME_FORMAT(sell_start,'%H:%i:%s'),'|',TIME_FORMAT(sell_end,'%H:%i:%s'))
      FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE()`);
    if (existingMenu) {
      const [id, sellStart, sellEnd] = existingMenu.split("|");
      dailyMenuId = Number(id);
      originalMenuHours = `${sellStart}|${sellEnd}`;
    } else {
      dailyMenuId = Number(mysql(`INSERT INTO canteen_menu.daily_menu
        (merchant_id,biz_date,sell_start,sell_end) VALUES (1,CURDATE(),'00:00:00','23:59:59');
        SELECT LAST_INSERT_ID();`));
      createdDailyMenu = true;
    }
    expect(dailyMenuId).toBeGreaterThan(0);
    mysql(`UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59' WHERE id=${dailyMenuId}`);

    merchantContext = await browser.newContext();
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();

    for (const dish of dishes) {
      await merchantPage.locator('button[onclick="showDishForm()"]')
        .click();
      await merchantPage.locator("#df-name").fill(dish.name);
      await merchantPage.locator("#df-price").fill("1780");
      await merchantPage.locator("#df-merchant").selectOption("1");
      await merchantPage.locator("#df-ingredients").fill(dish.ingredients);
      await merchantPage.locator("#df-dietary-tags").fill(dish.dietaryTags);
      if (dish.commonAllergen) await merchantPage.locator(`[data-common-allergen="${dish.commonAllergen}"]`).check();
      if (dish.customAllergen) await merchantPage.locator("#df-allergens").fill(dish.customAllergen);
      await merchantPage.locator("#df-allergen-info-provided").setChecked(dish.allergenInfoProvided !== false);

      const createResponse = merchantPage.waitForResponse(response =>
        response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
      );
      await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
        .click();
      const created = await (await createResponse).json();
      expect(created.code).toBe(0);
      dish.id = Number(created.data.id);

      const linkCount = Number(mysql(`INSERT INTO canteen_menu.daily_menu_item
        (daily_menu_id,dish_id,stock_init,stock_left,availability_from,availability_until)
        VALUES (${dailyMenuId},${dish.id},8,8,'00:00:00','23:59:59'); SELECT ROW_COUNT();`).split("\n").at(-1));
      expect(linkCount).toBe(1);

      const persisted = await (await request.get(`${apiBase}/api/menu/dishes/${dish.id}`)).json();
      expect(persisted.code).toBe(0);
      expect(persisted.data).toMatchObject({
        name: dish.name, ingredients: dish.ingredients, allergens: dish.allergens,
        dietaryTags: dish.dietaryTags, allergenInfoProvided: dish.allergenInfoProvided !== false
      });
    }

    const preparedMenu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=1`)).json();
    expect(preparedMenu.code, "服务端应按上海时区日期读取刚准备的当日菜单").toBe(0);
    expect(preparedMenu.data?.id, "今日菜单 ID 应与烟测准备的菜单一致").toBe(dailyMenuId);
    const preparedDishIds = preparedMenu.data.items.map(item => Number(item.dishId));
    for (const dish of dishes) expect(preparedDishIds).toContain(dish.id);
    expect(preparedMenu.data.items.find(item => Number(item.dishId) === dishes[3].id).dietaryTags).toBe("vegetarian");

    const editedDish = dishes[0];
    const editedIngredients = `${editedDish.ingredients}、编辑保存回显确认`;
    const merchantDishCard = merchantPage.locator("#dish-admin-list .oc").filter({ hasText: editedDish.name });
    await expect(merchantDishCard).toBeVisible();
    await merchantDishCard.getByRole("button", { name: "编辑" }).click();
    await expect(merchantPage.locator("#dish-form-modal")).toBeVisible();
    await expect(merchantPage.locator("#df-ingredients")).toHaveValue(editedDish.ingredients);
    await expect(merchantPage.locator('[data-common-allergen="花生"]')).toBeChecked();
    await merchantPage.locator("#df-ingredients").fill(editedIngredients);
    await merchantPage.locator('[data-common-allergen="大豆"]').check();

    const updateResponse = merchantPage.waitForResponse(response =>
      response.url().endsWith(`/api/menu/dishes/${editedDish.id}`) && response.request().method() === "PUT"
    );
    await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
      .click();
    const updated = await (await updateResponse).json();
    expect(updated.code).toBe(0);
    editedDish.ingredients = editedIngredients;
    editedDish.allergens = "花生,大豆";

    const editedPersisted = await (await request.get(`${apiBase}/api/menu/dishes/${editedDish.id}`)).json();
    expect(editedPersisted.code).toBe(0);
    expect(editedPersisted.data).toMatchObject({
      name: editedDish.name,
      ingredients: editedIngredients,
      allergens: editedDish.allergens,
      allergenInfoProvided: true
    });
    await expect(merchantPage.locator("#dish-admin-list .oc").filter({ hasText: editedIngredients })).toBeVisible();

    dinerContext = await browser.newContext();
    const dinerPage = await dinerContext.newPage();
    await dinerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);

    const cardFor = dish => dinerPage.locator("#dish-grid .dc").filter({ hasText: dish.name });
    for (const dish of dishes) await expect(cardFor(dish)).toBeVisible();
    await expect(cardFor(editedDish)).toContainText(editedIngredients);
    await expect(cardFor(editedDish)).toContainText("含花生");
    await expect(cardFor(editedDish)).toContainText("含大豆");
    await expect(cardFor(dishes[1])).toContainText("含芝麻");
    await expect(cardFor(dishes[1])).toContainText("含芒果");
    await expect(cardFor(dishes[3]).locator(".diet-badges")).toContainText("素食");
    await cardFor(dishes[0]).getByRole("button", { name: "营养与食材详情" }).click();
    const details = dinerPage.locator("#dish-detail-content");
    await expect(details).toContainText("商户声明含有：花生、大豆");
    await expect(details).toContainText(editedIngredients);
    await details.getByRole("button", { name: "完成" }).click();
    await cardFor(dishes[1]).getByRole("button", { name: "营养与食材详情" }).click();
    await expect(details).toContainText("商户声明含有：芝麻、芒果");
    await expect(details).toContainText(dishes[1].ingredients);
    await details.getByRole("button", { name: "完成" }).click();

    const peanutFilteredResponse = menuResponse(dinerPage, "花生");
    await dinerPage.locator('[data-allergen-filter="花生"]').check();
    const peanutFiltered = await (await peanutFilteredResponse).json();
    expect(peanutFiltered.code).toBe(0);
    const peanutResultIds = peanutFiltered.data.items.map(item => Number(item.dishId));
    expect(peanutResultIds).not.toContain(dishes[0].id);
    expect(peanutResultIds).toContain(dishes[1].id);
    expect(peanutResultIds).toContain(dishes[2].id);
    expect(peanutResultIds).not.toContain(dishes[4].id);
    await expect(cardFor(dishes[0])).toHaveCount(0);
    await expect(cardFor(dishes[1])).toBeVisible();
    const unknownDeclarationCard = cardFor(dishes[4]);
    await expect(unknownDeclarationCard).toHaveCount(0);

    const unknownIncludedResponse = menuResponse(dinerPage, "花生", true);
    await dinerPage.locator("#include-unknown-allergens").check();
    const unknownIncluded = await (await unknownIncludedResponse).json();
    expect(unknownIncluded.code).toBe(0);
    const unknownIncludedIds = unknownIncluded.data.items.map(item => Number(item.dishId));
    expect(unknownIncludedIds).not.toContain(dishes[0].id);
    expect(unknownIncludedIds).toContain(dishes[4].id);
    await expect(unknownDeclarationCard).toBeVisible();
    await expect(unknownDeclarationCard).toContainText("过敏原信息未提供");
    await expect(cardFor(dishes[0])).toHaveCount(0);

    const unknownExcludedResponse = menuResponse(dinerPage, "花生");
    await dinerPage.locator("#include-unknown-allergens").uncheck();
    const unknownExcluded = await (await unknownExcludedResponse).json();
    expect(unknownExcluded.code).toBe(0);
    expect(unknownExcluded.data.items.map(item => Number(item.dishId))).not.toContain(dishes[4].id);
    await expect(unknownDeclarationCard).toHaveCount(0);

    const safeCard = cardFor(dishes[2]);
    await expect(safeCard).toBeVisible();
    await safeCard.getByRole("button", { name: "营养与食材详情" }).click();
    await expect(details).toContainText(dishes[2].ingredients);
    await expect(details).toContainText("商户已声明未标注过敏原");
    await details.getByRole("button", { name: "完成" }).click();
    await safeCard.locator('.qa button[aria-label^="添加"]').click();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishes[2].name);
    await expect(dinerPage.locator("#cart-items")).toContainText(dishes[2].ingredients);
    await expect(dinerPage.locator("#cart-items")).toContainText("商户已声明未标注过敏原");

    const sesameFilteredResponse = menuResponse(dinerPage, "芝麻");
    await dinerPage.locator('[data-allergen-filter="花生"]').uncheck();
    await dinerPage.locator('[data-allergen-filter="芝麻"]').check();
    const sesameFiltered = await (await sesameFilteredResponse).json();
    expect(sesameFiltered.code).toBe(0);
    const sesameResultIds = sesameFiltered.data.items.map(item => Number(item.dishId));
    expect(sesameResultIds).toContain(dishes[0].id);
    expect(sesameResultIds).not.toContain(dishes[1].id);
    expect(sesameResultIds).toContain(dishes[2].id);
    await expect(cardFor(dishes[0])).toBeVisible();
    await expect(cardFor(dishes[1])).toHaveCount(0);
    await expect(dinerPage.locator("#cart-items")).toContainText(dishes[2].name);

    const mangoFilteredResponse = menuResponse(dinerPage, "芒果");
    await dinerPage.locator('[data-allergen-filter="芝麻"]').uncheck();
    await dinerPage.locator('[data-allergen-filter="芒果"]').check();
    const mangoFiltered = await (await mangoFilteredResponse).json();
    expect(mangoFiltered.code).toBe(0);
    const mangoResultIds = mangoFiltered.data.items.map(item => Number(item.dishId));
    expect(mangoResultIds).toContain(dishes[0].id);
    expect(mangoResultIds).not.toContain(dishes[1].id);
    expect(mangoResultIds).toContain(dishes[2].id);
    await expect(cardFor(dishes[0])).toBeVisible();
    await expect(cardFor(dishes[1])).toHaveCount(0);
    await expect(cardFor(dishes[2])).toBeVisible();

    const vegetarianFilteredResponse = dietaryMenuResponse(dinerPage, "vegetarian");
    await dinerPage.locator('[data-allergen-filter="芒果"]').uncheck();
    await dinerPage.locator('[data-dietary-filter="vegetarian"]').check();
    const vegetarianFiltered = await (await vegetarianFilteredResponse).json();
    expect(vegetarianFiltered.code).toBe(0);
    const vegetarianResultIds = vegetarianFiltered.data.items.map(item => Number(item.dishId));
    expect(vegetarianResultIds).toContain(dishes[3].id);
    for (const dish of dishes.slice(0, 3)) expect(vegetarianResultIds).not.toContain(dish.id);
    const vegetarianCard = cardFor(dishes[3]);
    await expect(vegetarianCard).toBeVisible();
    await expect(cardFor(dishes[1])).toHaveCount(0);
    await expect(vegetarianCard.locator(".diet-badges")).toContainText("素食");
    await vegetarianCard.getByRole("button", { name: "营养与食材详情" }).click();
    await expect(details).toContainText(dishes[3].ingredients);
    await expect(details.locator(".diet-badges")).toContainText("素食");
    await expect(details).toContainText("商户声明含有：大豆");
    await details.getByRole("button", { name: "完成" }).click();
    await vegetarianCard.locator('.qa button[aria-label^="添加"]').click();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishes[3].name);

    await expect(dinerPage.locator("#pickup-window")).toBeEnabled({ timeout: 30_000 });
    const pickupWindows = await (await request.get(
      `${apiBase}/api/order/orders/pickup-windows?merchantId=1`
    )).json();
    expect(pickupWindows.code).toBe(0);
    const pickupSlot = pickupWindows.data.slots.find(slot => Number(slot.remaining) > 0);
    expect(pickupSlot, "应有可预约的取餐时段").toBeTruthy();
    await dinerPage.locator("#pickup-window").selectOption(pickupSlot.value);
    await expect(dinerPage.locator("#checkout")).toBeEnabled();

    const orderResponse = dinerPage.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await dinerPage.locator("#checkout").click();
    const order = await (await orderResponse).json();
    expect(order.code).toBe(0);
    orderId = Number(order.data.id);
    expect(orderId).toBeGreaterThan(0);
    expect(order.data.items).toHaveLength(2);
    expect(order.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        dishId: dishes[2].id,
        quantity: 1,
        ingredientsSnapshot: dishes[2].ingredients,
        allergensSnapshot: "",
        allergenInfoProvidedSnapshot: true
      }),
      expect.objectContaining({
        dishId: dishes[3].id,
        quantity: 1,
        ingredientsSnapshot: dishes[3].ingredients,
        allergensSnapshot: "大豆",
        dietaryTagsSnapshot: "vegetarian",
        allergenInfoProvidedSnapshot: true
      })
    ]));
    const orderCard = dinerPage.locator("#order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(orderCard).toContainText(`食材：${dishes[2].ingredients}`);
    await expect(orderCard).toContainText("商户已声明未标注过敏原");
    await expect(orderCard).toContainText(`下单时商户声明：饮食标签：${dishes[3].dietaryTags}`);
  } finally {
    await merchantContext?.close().catch(() => {});
    await dinerContext?.close().catch(() => {});
    if (orderId && dinerHeaders) {
      try {
        const canceled = await (await request.put(
          `${apiBase}/api/order/orders/${orderId}/cancel?reason=Allergen%20smoke%20cleanup`,
          { headers: dinerHeaders }
        )).json();
        expect(canceled.code).toBe(0);
        orderCanceled = true;
      } catch (error) {
        console.error(`清理烟测订单 #${orderId} 失败：${error.message}`);
      }
    }
    if (orderId && orderCanceled) {
      mysql(`DELETE FROM canteen_order.order_item WHERE order_id=${orderId};
        DELETE FROM canteen_order.orders WHERE id=${orderId};
        DELETE FROM canteen_menu.stock_reservation WHERE order_id=${orderId};`);
    }
    if (originalWindowHours && merchantHeaders) {
      await request.put(`${apiBase}/api/menu/merchants/1/window-hours`, {
        headers: merchantHeaders,
        data: {
          weeklyPeriods: originalWindowHours.weeklyPeriods || [],
          paused: originalWindowHours.paused === true || originalWindowHours.status === "PAUSED",
          resumeAt: originalWindowHours.resumeAt || null,
          pauseReason: originalWindowHours.pauseReason || null
        }
      }).catch(error => console.error(`恢复原营业时段失败：${error.message}`));
    }
    const dishIds = dishes.map(dish => dish.id).filter(id => Number.isInteger(id) && id > 0);
    if (dishIds.length) {
      const ids = dishIds.join(",");
      mysql(`DELETE FROM canteen_menu.daily_menu_item WHERE dish_id IN (${ids}); DELETE FROM canteen_menu.dish WHERE id IN (${ids});`);
    }
    if (dailyMenuId && createdDailyMenu) {
      mysql(`DELETE FROM canteen_menu.daily_menu WHERE id=${dailyMenuId}`);
    } else if (dailyMenuId && originalMenuHours) {
      const [sellStart, sellEnd] = originalMenuHours.split("|");
      mysql(`UPDATE canteen_menu.daily_menu SET sell_start='${sellStart}', sell_end='${sellEnd}' WHERE id=${dailyMenuId}`);
    }
    if (merchant || diner) {
      const userIds = [merchant?.userId, diner?.userId].filter(Boolean).join(",");
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
        DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});`);
    }
  }
});
