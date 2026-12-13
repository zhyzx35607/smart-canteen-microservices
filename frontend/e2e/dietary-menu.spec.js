import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const sampleMenu = JSON.parse(readFileSync(new URL("../../dietary-menu/示例菜单.json", import.meta.url), "utf8"));

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("请通过 MYSQL_PASSWORD 环境变量提供本地数据库密码。");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"
  ], {
    encoding: "utf8",
    input: sql,
    env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Diet-${String(Date.now()).slice(-10)}`;
  const response = await request.post(`${apiBase}/api/user/auth/register`, {
    data: { phone, password, nickname }
  });
  const result = await response.json();
  expect(result.code).toBe(0);
  return { phone, password, userId: Number(result.data.userId), accessToken: result.data.accessToken };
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

async function updateDish(page, id, dish) {
  const card = page.locator("#dish-admin-list .oc").filter({ hasText: dish.name });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { name: "编辑" }).click();
  await page.locator("#df-ingredients").fill(dish.ingredients);
  await page.locator("#df-allergens").fill((dish.customAllergens || []).join("、"));
  const commonAllergenCount = await page.locator("[data-common-allergen]").count();
  for (let index = 0; index < commonAllergenCount; index++) {
    const option = page.locator("[data-common-allergen]").nth(index);
    if (await option.isChecked()) await option.uncheck();
  }
  for (const allergen of dish.commonAllergens || []) {
    await page.locator(`[data-common-allergen="${allergen}"]`).check();
  }
  await page.locator("#df-allergen-info-provided").setChecked(dish.allergenInfoProvided);
  await page.locator("#df-dietary-tags").fill(dish.dietaryTags);
  const saved = page.waitForResponse(response =>
    response.url().endsWith(`/api/menu/dishes/${id}`) && response.request().method() === "PUT"
  );
  await page.locator('#dish-form-modal button[onclick="saveDish()"]').click();
  const result = await (await saved).json();
  expect(result.code).toBe(0);
}

test("商家标注经忌口筛选进入购物车并完成下单取餐", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const merchant = await register(request, "忌口菜单商家验收");
  const diner = await register(request, "忌口菜单用户验收");
  let orderId;
  let completed = false;
  let merchantContext;
  let dinerContext;
  let merchantHeaders;
  let originalWindowHours;

  try {
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);
    merchantHeaders = await authHeaders(request, merchant);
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
    mysql(`UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59'
      WHERE merchant_id=1 AND biz_date=CURDATE();
      UPDATE canteen_menu.daily_menu_item SET availability_from='00:00:00', availability_until='23:59:59'
      WHERE daily_menu_id=(SELECT id FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE())`);

    merchantContext = await browser.newContext();
    dinerContext = await browser.newContext();
    const merchantPage = await merchantContext.newPage();
    const dinerPage = await dinerContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await dinerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));

    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();

    for (const dish of sampleMenu) await updateDish(merchantPage, dish.dishId, dish);
    await merchantPage.reload();
    await expect(merchantPage.locator("#uname")).toHaveText("忌口菜单商家验收", { timeout: 30_000 });
    await expect(merchantPage.locator("#login-modal")).toHaveClass(/hidden/);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();
    for (const dish of sampleMenu) {
      const card = merchantPage.locator("#dish-admin-list .oc").filter({ hasText: dish.name });
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card).toContainText(dish.allergenInfoProvided
        ? dish.allergens.replaceAll(",", "、") || "已核对 · 未发现需声明的过敏原"
        : "过敏原信息未提供");
    }
    console.log("商家保存三种过敏原标注并刷新核对完成");

    const menu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=1`)).json();
    expect(menu.code).toBe(0);
    expect(menu.data, `今日菜单接口未返回菜单：${JSON.stringify(menu)}`).toBeTruthy();
    expect(Array.isArray(menu.data.items), `今日菜单项目格式无效：${JSON.stringify(menu)}`).toBe(true);
    for (const dish of sampleMenu) {
      expect(menu.data.items.find(item => Number(item.dishId) === dish.dishId)).toMatchObject({
        ingredients: dish.ingredients,
        allergens: dish.allergens,
        allergenInfoProvided: dish.allergenInfoProvided,
        dietaryTags: dish.dietaryTags
      });
    }

    const pickupWindowsResponse = dinerPage.waitForResponse(response =>
      response.url().includes("/api/order/orders/pickup-windows?merchantId=1") && response.status() === 200
    );
    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);
    const pickupWindows = await (await pickupWindowsResponse).json();
    expect(pickupWindows.code).toBe(0);
    expect(pickupWindows.data.slots.some(slot => Number(slot.remaining) > 0)).toBe(true);
    const sesameFilteredRequest = dinerPage.waitForResponse(response => {
      if (!response.url().includes("/api/menu/daily?")) return false;
      const query = new URL(response.url()).searchParams;
      return query.get("excludedAllergens") === "芝麻"
        && query.get("includeUnknownAllergens") === "false";
    });
    await dinerPage.locator("#custom-allergen-filter").fill("芝麻");
    const sesameResult = await (await sesameFilteredRequest).json();
    const peanutDish = sampleMenu.find(dish => dish.allergens.includes("花生"));
    const sesameUnmatchedDish = sampleMenu.find(dish => dish.allergenInfoProvided && !dish.allergens.includes("芝麻"));
    expect(sesameResult.code).toBe(0);
    expect(sesameResult.data.items.some(item => Number(item.dishId) === peanutDish.dishId)).toBe(false);
    expect(sesameResult.data.items.some(item => Number(item.dishId) === sesameUnmatchedDish.dishId)).toBe(true);
    const peanutCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: peanutDish.name });
    await expect(peanutCard).toHaveCount(0);
    await dinerPage.locator('[data-tab="profile"]').click();
    await expect(dinerPage.locator("#profile-custom-allergens")).toHaveValue("芝麻");
    await dinerPage.reload();
    await expect(dinerPage.locator("#custom-allergen-filter")).toHaveValue("芝麻");
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: peanutDish.name })).toHaveCount(0);
    console.log("自定义芝麻忌口已提交筛选并在个人中心和刷新后保留");

    const noAllergenFilterRequest = dinerPage.waitForResponse(response => {
      if (!response.url().includes("/api/menu/daily?")) return false;
      const query = new URL(response.url()).searchParams;
      return !query.has("excludedAllergens") && query.get("includeUnknownAllergens") === "false";
    });
    await dinerPage.locator("#custom-allergen-filter").fill("");
    await noAllergenFilterRequest;
    const filteredRequest = dinerPage.waitForResponse(response => {
      if (!response.url().includes("/api/menu/daily?")) return false;
      const query = new URL(response.url()).searchParams;
      return query.get("excludedAllergens") === "花生"
        && query.get("includeUnknownAllergens") === "false";
    });
    await dinerPage.locator('[data-allergen-filter="花生"]').check();
    await filteredRequest;
    console.log("顾客设置花生忌口并完成筛选");

    const matchingDish = sampleMenu.find(dish => dish.allergenInfoProvided && !dish.allergens.includes("花生"));
    const unknownDish = sampleMenu.find(dish => !dish.allergenInfoProvided);
    const matchingCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: matchingDish.name });
    const unknownCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: unknownDish.name });
    await expect(peanutCard).toHaveCount(0);
    await expect(unknownCard).toHaveCount(0);
    await expect(matchingCard).toBeVisible();
    await expect(dinerPage.locator(".merchant-label-notice").first())
      .toContainText("不能保证避免交叉接触");
    await expect(dinerPage.locator(".merchant-label-notice").first())
      .toContainText("未列出的过敏原不代表菜品不含");

    await dinerPage.locator("#include-unknown-allergens").check();
    await expect(unknownCard).toBeVisible();
    await expect(unknownCard).toContainText("过敏原信息未提供");
    await expect(peanutCard).toHaveCount(0);
    await dinerPage.locator('[data-tab="profile"]').click();
    await expect(dinerPage.locator('[data-profile-allergen="花生"]')).toBeChecked();
    await expect(dinerPage.locator("#profile-include-unknown-allergens")).toBeChecked();
    await dinerPage.reload();
    await expect(dinerPage.locator('[data-allergen-filter="花生"]')).toBeChecked();
    await expect(dinerPage.locator("#include-unknown-allergens")).toBeChecked();
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: peanutDish.name })).toHaveCount(0);
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: unknownDish.name })).toBeVisible();

    const refreshedUnknownCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: unknownDish.name });
    await refreshedUnknownCard.locator(".detail-action").click();
    await expect(dinerPage.locator("#dish-detail-content")).toContainText("过敏原信息未提供");
    await expect(dinerPage.locator("#dish-detail-content")).toContainText(unknownDish.ingredients.replaceAll(",", "、"));
    await dinerPage.locator("#dish-detail-content .detail-action").click();

    const refreshedMatchingCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: matchingDish.name });
    await refreshedMatchingCard.locator(".detail-action").click();
    await expect(dinerPage.locator("#dish-detail-content")).toContainText(`商户声明含有：${matchingDish.allergens}`);
    await expect(dinerPage.locator("#dish-detail-content")).toContainText(matchingDish.ingredients.replaceAll(",", "、"));
    await expect(dinerPage.locator("#dish-detail-content")).toContainText("不能保证避免交叉接触");
    await dinerPage.locator("#dish-detail-content .detail-action").click();

    await refreshedMatchingCard.locator(".qa button").last().click();
    await expect(dinerPage.locator("#cart-items")).toContainText(`标注过敏原：${matchingDish.allergens}`);
    await expect(dinerPage.locator("#cart-items")).toContainText(`食材：${matchingDish.ingredients.replaceAll(",", "、")}`);
    await expect(dinerPage.locator("#cart-items")).toContainText("不能保证避免交叉接触");
    await expect(dinerPage.locator("#pickup-window")).toBeEnabled({ timeout: 30_000 });
    const windows = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`)).json();
    const slot = windows.data.slots.find(item => Number(item.remaining) > 0);
    expect(slot).toBeTruthy();
    await dinerPage.locator("#pickup-window").selectOption(slot.value);

    const orderResponse = dinerPage.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await dinerPage.locator("#checkout").click();
    const order = await (await orderResponse).json();
    expect(order.code).toBe(0);
    orderId = Number(order.data.id);
    expect(order.data.items).toEqual([expect.objectContaining({
      dishId: matchingDish.dishId, quantity: 1, ingredientsSnapshot: matchingDish.ingredients,
      allergensSnapshot: matchingDish.allergens, dietaryTagsSnapshot: matchingDish.dietaryTags,
      allergenInfoProvidedSnapshot: true
    })]);
    console.log("购物车与订单保存了商家标注");
    const dinerOrderCard = dinerPage.locator("#order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(dinerOrderCard).toContainText(`下单时商户声明：饮食标签：${matchingDish.dietaryTags}`);
    await expect(dinerOrderCard).toContainText(`标注过敏原：${matchingDish.allergens}`);
    await expect(dinerOrderCard).toContainText(`食材：${matchingDish.ingredients.replaceAll(",", "、")}`);
    await expect(dinerOrderCard).toContainText("不能保证避免交叉接触");
    await expect(dinerOrderCard).toContainText("未列出的过敏原不代表菜品不含");

    const payResponse = dinerPage.waitForResponse(response =>
      response.url().endsWith(`/api/order/orders/${orderId}/pay`)
    );
    await dinerPage.locator("#order-confirmation").getByRole("button", { name: "确认支付并开始备餐" }).click();
    expect((await (await payResponse).json()).code).toBe(0);
    console.log("订单支付成功");

    await merchantPage.locator('[data-tab="merchant"]').click();
    const orderCard = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(orderCard.getByRole("button", { name: "开始制作" })).toBeVisible();
    await orderCard.getByRole("button", { name: "开始制作" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "制作中" }).click();
    const preparingCard = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(preparingCard.getByRole("button", { name: "做好了，通知取餐" })).toBeVisible();
    await preparingCard.getByRole("button", { name: "做好了，通知取餐" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "待取餐" }).click();
    const readyCard = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(readyCard.locator(".pc")).toBeVisible();
    const pickupCode = await readyCard.locator(".pc").textContent();
    await merchantPage.locator("#pickup-code").fill(pickupCode.trim());
    const verified = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/pickup/pickups/verify") && response.request().method() === "POST"
    );
    await merchantPage.locator('#pickup-form button[type="submit"]').click();
    expect((await (await verified).json()).code).toBe(0);
    console.log("商家备餐并核销取餐码成功");

    const finalOrder = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${diner.accessToken}` }
    })).json();
    expect(finalOrder.data.status).toBe("COMPLETED");
    expect(finalOrder.data.items[0]).toMatchObject({
      ingredientsSnapshot: matchingDish.ingredients,
      allergensSnapshot: matchingDish.allergens,
      dietaryTagsSnapshot: matchingDish.dietaryTags,
      allergenInfoProvidedSnapshot: true
    });
    completed = true;
    await merchantContext.close();
    await dinerContext.close();
  } finally {
    if (orderId && !completed) {
      await request.put(`${apiBase}/api/order/orders/${orderId}/cancel?reason=Dietary%20smoke%20cleanup`, {
        headers: { Authorization: `Bearer ${diner.accessToken}` }
      }).catch(() => {});
    }
    await merchantContext?.close().catch(() => {});
    await dinerContext?.close().catch(() => {});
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
    mysql(`${process.env.DIETARY_KEEP_SAMPLE === "1" ? "" : `
      UPDATE canteen_menu.dish SET ingredients='豆腐,猪肉,豆瓣酱,花椒', allergens='大豆',
        allergen_info_provided=1, dietary_tags='高蛋白' WHERE id=1;
      UPDATE canteen_menu.dish SET ingredients='鱼片,豆芽,辣椒,花椒', allergens='鱼类,大豆',
        allergen_info_provided=1, dietary_tags='高蛋白,无麸质' WHERE id=3;
      UPDATE canteen_menu.dish SET ingredients='鸡腿肉,花生,辣椒,酱油', allergens='花生,大豆',
        allergen_info_provided=1, dietary_tags='高蛋白,含坚果' WHERE id=8;
    `}
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${merchant.userId},${diner.userId});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${merchant.userId},${diner.userId});
    `);
  }
});
