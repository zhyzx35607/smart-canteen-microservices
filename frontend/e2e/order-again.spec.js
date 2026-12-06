import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const dishId = 1;
const merchantId = 1;
const changedPriceCents = 2468;

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("订单复购冒烟测试需要 MYSQL_PASSWORD。");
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

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Again-${String(Date.now()).slice(-10)}`;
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

test("真实服务支持按账号收藏，并按当前价格和库存复购到原购物车结算流程", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const dishResponse = await request.get(`${apiBase}/api/menu/dishes/${dishId}`);
  const dishResult = await dishResponse.json();
  expect(dishResult.code).toBe(0);
  const originalDish = dishResult.data;
  const inventoryResult = await (await request.get(`${apiBase}/api/menu/inventory/${dishId}`)).json();
  expect(inventoryResult.code).toBe(0);
  const originalStock = Number(inventoryResult.data.stockLeft);
  const pickupResult = await (await request.get(
    `${apiBase}/api/order/orders/pickup-windows?merchantId=${merchantId}`
  )).json();
  expect(pickupResult.code).toBe(0);
  const pickupSlot = pickupResult.data.slots.find(slot => Number(slot.remaining) >= 2);
  expect(pickupSlot, "今日窗口应至少有两个可预约名额").toBeTruthy();

  const reasonTag = `order-again-smoke-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let sourceOrderId;
  let reorderOrderId;
  let merchantToken;
  let userContext;
  let otherContext;
  let page;
  let diner;
  let otherDiner;
  let merchant;

  try {
    diner = await register(request, "复购冒烟顾客");
    otherDiner = await register(request, "复购冒烟另一顾客");
    merchant = await register(request, "复购冒烟窗口");
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=${merchantId} WHERE id=${merchant.userId}`);
    const merchantLogin = await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchant.phone, password: merchant.password, loginType: "password" }
    });
    const merchantLoginResult = await merchantLogin.json();
    expect(merchantLoginResult.code).toBe(0);
    merchantToken = merchantLoginResult.data.accessToken;

    const initialStock = await request.put(`${apiBase}/api/menu/inventory/${dishId}/quantity`, {
      headers: auth(merchantToken),
      data: { stockLeft: 6, reason: `${reasonTag}-准备库存` }
    });
    expect((await initialStock.json()).code).toBe(0);

    userContext = await browser.newContext();
    page = await userContext.newPage();
    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/user.html");
    await login(page, diner);

    const dishCard = page.locator("#dish-grid .dc").filter({
      has: page.locator(`[data-favorite-dish="${dishId}"]`)
    });
    await expect(dishCard).toBeVisible();
    const favoriteButton = dishCard.locator(`[data-favorite-dish="${dishId}"]`);
    await favoriteButton.click();
    await expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
    const favorites = await (await request.get(`${apiBase}/api/order/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(favorites.code).toBe(0);
    expect(favorites.data.map(item => Number(item.dishId))).toContain(dishId);

    otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await otherPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await otherPage.goto("/user.html");
    await login(otherPage, otherDiner);
    const otherFavorites = await (await request.get(`${apiBase}/api/order/favorites`, {
      headers: auth(otherDiner.accessToken)
    })).json();
    expect(otherFavorites.code).toBe(0);
    expect(otherFavorites.data).toEqual([]);

    await dishCard.locator(".qa button").last().click();
    await dishCard.locator(".qa button").last().click();
    await expect(page.locator("#cart-count")).toHaveText("2");
    await page.locator("#pickup-window").selectOption(pickupSlot.value);
    const sourceResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await page.locator("#checkout").click();
    const sourceResult = await (await sourceResponse).json();
    expect(sourceResult.code).toBe(0);
    sourceOrderId = Number(sourceResult.data.id);
    expect(sourceResult.data.items).toEqual([expect.objectContaining({ dishId, quantity: 2 })]);

    const updatedDish = { ...originalDish, priceCents: changedPriceCents };
    const changedPrice = await request.put(`${apiBase}/api/menu/dishes/${dishId}`, {
      headers: auth(merchantToken),
      data: updatedDish
    });
    expect((await changedPrice.json()).code).toBe(0);
    const changedStock = await request.put(`${apiBase}/api/menu/inventory/${dishId}/quantity`, {
      headers: auth(merchantToken),
      data: { stockLeft: 1, reason: `${reasonTag}-复购库存` }
    });
    expect((await changedStock.json()).code).toBe(0);

    await page.locator(`[data-order-again="${sourceOrderId}"]`).click();
    const reviewLine = page.locator(`[data-again-item="${dishId}"]`);
    await expect(reviewLine).toContainText(`今天 ¥${(changedPriceCents / 100).toFixed(2)} / 份`);
    await expect(reviewLine).toContainText("原订单 2 份，现余 1 份");
    await expect(reviewLine.locator("[data-again-qty]")).toHaveValue("1");
    await expect(page.locator("#order-again-total-value")).toHaveText(`¥${(changedPriceCents / 100).toFixed(2)}`);

    const ordersBeforeConfirm = await (await request.get(`${apiBase}/api/order/orders?page=1&size=20`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(ordersBeforeConfirm.data.records).toHaveLength(1);
    await page.locator("[data-again-confirm]").click();
    await expect(page.locator("#order-again-added")).toContainText("麻婆豆腐 × 1");
    await expect(page.locator("#cart-items")).toContainText("麻婆豆腐 × 1");
    await expect(page.locator("#cart-items")).toContainText(`¥${(changedPriceCents / 100).toFixed(2)}`);
    await expect(page.locator("#cart-total")).toHaveText((changedPriceCents / 100).toFixed(2));
    await page.locator("#pickup-window").selectOption(pickupSlot.value);

    const checkoutResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await page.locator("#checkout").click();
    const checkoutResult = await (await checkoutResponse).json();
    expect(checkoutResult.code).toBe(0);
    reorderOrderId = Number(checkoutResult.data.id);
    expect(reorderOrderId).not.toBe(sourceOrderId);
    expect(checkoutResult.data).toMatchObject({
      totalCents: changedPriceCents,
      items: [expect.objectContaining({ dishId, quantity: 1, unitPrice: changedPriceCents })]
    });
    const ordersAfterCheckout = await (await request.get(`${apiBase}/api/order/orders?page=1&size=20`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(ordersAfterCheckout.data.records).toHaveLength(2);
  } finally {
    for (const orderId of [reorderOrderId, sourceOrderId]) {
      if (orderId) {
        await request.put(`${apiBase}/api/order/orders/${orderId}/cancel?reason=${reasonTag}`, {
          headers: auth(diner.accessToken)
        }).catch(() => {});
      }
    }
    if (merchantToken) {
      await request.put(`${apiBase}/api/menu/dishes/${dishId}`, {
        headers: auth(merchantToken), data: originalDish
      }).catch(() => {});
      await request.put(`${apiBase}/api/menu/inventory/${dishId}/quantity`, {
        headers: auth(merchantToken),
        data: { stockLeft: originalStock, reason: `${reasonTag}-恢复库存` }
      }).catch(() => {});
    }
    const orderIds = [sourceOrderId, reorderOrderId].filter(Boolean).join(",") || "0";
    const userIds = [diner?.userId, otherDiner?.userId, merchant?.userId].filter(Boolean).join(",") || "0";
    mysql(`
      DELETE FROM canteen_order.order_item WHERE order_id IN (${orderIds});
      DELETE FROM canteen_menu.stock_reservation WHERE order_id IN (${orderIds});
      DELETE FROM canteen_order.orders WHERE id IN (${orderIds});
      DELETE FROM canteen_order.user_favorite_dish WHERE user_id IN (${userIds});
      DELETE FROM canteen_menu.inventory_adjustment WHERE reason LIKE '${reasonTag}%';
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});
    `);
    await userContext?.close().catch(() => {});
    await otherContext?.close().catch(() => {});
  }
});
