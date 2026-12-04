import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("The dietary smoke script must provide MYSQL_PASSWORD.");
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
  await page.locator("#df-allergens").fill(dish.allergens);
  await page.locator("#df-allergen-info-provided").setChecked(dish.allergenInfoProvided);
  await page.locator("#df-dietary-tags").fill(dish.dietaryTags);
  const saved = page.waitForResponse(response =>
    response.url().endsWith(`/api/menu/dishes/${id}`) && response.request().method() === "PUT"
  );
  await page.locator('#dish-form-modal button[onclick="saveDish()"]').click();
  const result = await (await saved).json();
  expect(result.code).toBe(0);
}

test("dietary menu labels flow through filters and a completed order", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const merchant = await register(request, "Dietary merchant E2E");
  const diner = await register(request, "Dietary diner E2E");
  let orderId;
  let completed = false;
  let merchantContext;
  let dinerContext;

  try {
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);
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

    await updateDish(merchantPage, 1, {
      name: "麻婆豆腐", ingredients: "豆腐,猪肉,豆瓣酱,花椒", allergens: "",
      allergenInfoProvided: false, dietaryTags: "dairy-free"
    });
    await updateDish(merchantPage, 3, {
      name: "水煮鱼", ingredients: "鱼片,豆芽,辣椒,花椒", allergens: "鱼类,大豆",
      allergenInfoProvided: true, dietaryTags: "dairy-free"
    });
    console.log("merchant edits complete");

    const menu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=1`)).json();
    expect(menu.code).toBe(0);
    expect(menu.data.items.find(item => Number(item.dishId) === 1)).toMatchObject({
      allergenInfoProvided: false, dietaryTags: "dairy-free"
    });
    expect(menu.data.items.find(item => Number(item.dishId) === 3)).toMatchObject({
      allergenInfoProvided: true, allergens: "鱼类,大豆", dietaryTags: "dairy-free"
    });

    const pickupWindowsResponse = dinerPage.waitForResponse(response =>
      response.url().includes("/api/order/orders/pickup-windows?merchantId=1") && response.status() === 200
    );
    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);
    const pickupWindows = await (await pickupWindowsResponse).json();
    expect(pickupWindows.code).toBe(0);
    expect(pickupWindows.data.slots.some(slot => Number(slot.remaining) > 0)).toBe(true);
    await dinerPage.locator('[data-dietary-filter="dairy-free"]').check();
    const filteredRequest = dinerPage.waitForResponse(response => {
      if (!response.url().includes("/api/menu/daily?")) return false;
      const query = new URL(response.url()).searchParams;
      return query.get("dietaryTags") === "dairy-free"
        && query.get("excludedAllergens") === "花生"
        && query.get("includeUnknownAllergens") === "false";
    });
    await dinerPage.locator('[data-allergen-filter="花生"]').check();
    await filteredRequest;
    console.log("diner filter request complete");

    const unknownCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: "麻婆豆腐" });
    const matchingCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: "水煮鱼" });
    await expect(unknownCard).toHaveCount(0);
    await expect(matchingCard).toBeVisible();
    await expect(dinerPage.locator(".merchant-label-notice").first())
      .toContainText("不能保证避免交叉接触");
    await expect(dinerPage.locator(".merchant-label-notice").first())
      .toContainText("未列出的过敏原不代表菜品不含");

    await dinerPage.locator("#include-unknown-allergens").check();
    await expect(unknownCard).toBeVisible();
    await expect(unknownCard).toContainText("过敏原信息未填写");
    await dinerPage.locator('[data-tab="profile"]').click();
    await expect(dinerPage.locator('[data-profile-dietary="dairy-free"]')).toBeChecked();
    await expect(dinerPage.locator('[data-profile-allergen="花生"]')).toBeChecked();
    await expect(dinerPage.locator("#profile-include-unknown-allergens")).toBeChecked();
    await dinerPage.reload();
    await expect(dinerPage.locator('[data-dietary-filter="dairy-free"]')).toBeChecked();
    await expect(dinerPage.locator('[data-allergen-filter="花生"]')).toBeChecked();
    await expect(dinerPage.locator("#include-unknown-allergens")).toBeChecked();

    await matchingCard.locator(".qa button").last().click();
    await expect(dinerPage.locator("#cart-items")).toContainText("标注过敏原：鱼类、大豆");
    await expect(dinerPage.locator("#cart-items")).toContainText("食材：鱼片、豆芽、辣椒、花椒");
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
      dishId: 3, quantity: 1, ingredientsSnapshot: "鱼片,豆芽,辣椒,花椒",
      allergensSnapshot: "鱼类,大豆", dietaryTagsSnapshot: "dairy-free", allergenInfoProvidedSnapshot: true
    })]);
    console.log("order created with declarations");
    const dinerOrderCard = dinerPage.locator("#order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(dinerOrderCard).toContainText("下单时商户声明：饮食标签：dairy-free");
    await expect(dinerOrderCard).toContainText("标注过敏原：鱼类、大豆");
    await expect(dinerOrderCard).toContainText("食材：鱼片、豆芽、辣椒、花椒");
    await expect(dinerOrderCard).toContainText("不能保证避免交叉接触");
    await expect(dinerOrderCard).toContainText("未列出的过敏原不代表菜品不含");

    const payResponse = dinerPage.waitForResponse(response =>
      response.url().endsWith(`/api/order/orders/${orderId}/pay`)
    );
    await dinerPage.locator("#order-confirmation").getByRole("button", { name: "确认支付并开始备餐" }).click();
    expect((await (await payResponse).json()).code).toBe(0);
    console.log("order paid");

    await merchantPage.locator('[data-tab="merchant"]').click();
    const orderCard = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(orderCard.getByRole("button", { name: "开始制作" })).toBeVisible();
    await orderCard.getByRole("button", { name: "开始制作" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "制作中" }).click();
    const preparingCard = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(preparingCard.getByRole("button", { name: "标记为可取" })).toBeVisible();
    await preparingCard.getByRole("button", { name: "标记为可取" }).click();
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
    console.log("pickup verified");

    const finalOrder = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${diner.accessToken}` }
    })).json();
    expect(finalOrder.data.status).toBe("COMPLETED");
    expect(finalOrder.data.items[0]).toMatchObject({
      ingredientsSnapshot: "鱼片,豆芽,辣椒,花椒",
      allergensSnapshot: "鱼类,大豆",
      dietaryTagsSnapshot: "dairy-free",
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
    mysql(`
      UPDATE canteen_menu.dish SET ingredients='豆腐,猪肉,豆瓣酱,花椒', allergens='大豆',
        allergen_info_provided=1, dietary_tags='高蛋白' WHERE id=1;
      UPDATE canteen_menu.dish SET ingredients='鱼片,豆芽,辣椒,花椒', allergens='鱼类,大豆',
        allergen_info_provided=1, dietary_tags='高蛋白,无麸质' WHERE id=3;
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${merchant.userId},${diner.userId});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${merchant.userId},${diner.userId});
    `);
  }
});
