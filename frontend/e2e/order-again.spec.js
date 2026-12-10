import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const dishIds = [1, 2, 3];
const normalDishId = 1;
const changedPriceDishId = 2;
const soldOutDishId = 3;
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

test("真实服务完成历史订单复购，提示涨价与售罄并进入原购物车结算流程", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const originalDishes = {};
  const originalInventory = {};
  for (const id of dishIds) {
    const dishResult = await (await request.get(`${apiBase}/api/menu/dishes/${id}`)).json();
    expect(dishResult.code).toBe(0);
    originalDishes[id] = dishResult.data;
    const inventory = await (await request.get(`${apiBase}/api/menu/inventory/${id}`)).json();
    expect(inventory?.code).toBe(0);
    originalInventory[id] = inventory.data;
  }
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

    for (const id of dishIds) {
      const initialStock = await request.put(`${apiBase}/api/menu/inventory/${id}/quantity`, {
        headers: auth(merchantToken),
        data: { stockLeft: 6, reason: `${reasonTag}-准备库存` }
      });
      expect((await initialStock.json()).code).toBe(0);
      const available = await request.put(`${apiBase}/api/menu/inventory/${id}/sold-out`, {
        headers: auth(merchantToken),
        data: { soldOut: false, reason: `${reasonTag}-准备售卖` }
      });
      expect((await available.json()).code).toBe(0);
    }

    userContext = await browser.newContext();
    page = await userContext.newPage();
    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/user.html");
    await login(page, diner);

    const dishCard = id => page.locator("#dish-grid .dc").filter({
      has: page.locator(`[data-favorite-dish="${id}"]`)
    });
    await expect(dishCard(normalDishId)).toBeVisible();
    const favoriteButton = dishCard(normalDishId).locator(`[data-favorite-dish="${normalDishId}"]`);
    await favoriteButton.click();
    await expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
    const favorites = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(favorites.code).toBe(0);
    expect(favorites.data.map(item => Number(item.dishId))).toContain(normalDishId);

    otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await otherPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await otherPage.goto("/user.html");
    await login(otherPage, otherDiner);
    const otherFavorites = await (await request.get(`${apiBase}/api/user/favorites`, {
      headers: auth(otherDiner.accessToken)
    })).json();
    expect(otherFavorites.code).toBe(0);
    expect(otherFavorites.data).toEqual([]);

    for (const id of dishIds) {
      await expect(dishCard(id)).toBeVisible();
      const quantity = id === normalDishId ? 2 : 1;
      for (let index = 0; index < quantity; index += 1) {
        await dishCard(id).locator(".qa button").last().click();
      }
    }
    await expect(page.locator("#cart-count")).toHaveText("4");
    await page.locator("#pickup-window").selectOption(pickupSlot.value);
    const sourceResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await page.locator("#checkout").click();
    const sourceResult = await (await sourceResponse).json();
    expect(sourceResult.code).toBe(0);
    sourceOrderId = Number(sourceResult.data.id);
    expect(sourceResult.data.items.map(item => ({ dishId: Number(item.dishId), quantity: Number(item.quantity) })))
      .toEqual(dishIds.map(id => ({ dishId: id, quantity: id === normalDishId ? 2 : 1 })));
    const paidSourceResult = await (await request.put(`${apiBase}/api/order/orders/${sourceOrderId}/pay`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(paidSourceResult.code).toBe(0);
    expect(paidSourceResult.data).toMatchObject({
      status: "PAID",
      paidCents: sourceResult.data.totalCents
    });
    expect(paidSourceResult.data.paidAt).toBeTruthy();

    const updatedDish = { ...originalDishes[changedPriceDishId], priceCents: changedPriceCents };
    const changedPrice = await request.put(`${apiBase}/api/menu/dishes/${changedPriceDishId}`, {
      headers: auth(merchantToken),
      data: updatedDish
    });
    expect((await changedPrice.json()).code).toBe(0);
    const changedStock = await request.put(`${apiBase}/api/menu/inventory/${soldOutDishId}/sold-out`, {
      headers: auth(merchantToken),
      data: { soldOut: true, reason: `${reasonTag}-复购售罄` }
    });
    expect((await changedStock.json()).code).toBe(0);

    const normalLine = page.locator(`[data-again-dish="${normalDishId}"]`);
    const repricedLine = page.locator(`[data-again-dish="${changedPriceDishId}"]`);
    const soldOutLine = page.locator(`[data-again-dish="${soldOutDishId}"]`);
    await page.locator(`[aria-label="订单 ${sourceOrderId} 明细再次购买"]`).click();
    await expect(normalLine).toBeVisible();
    await page.locator("[data-again-close]").click();
    await expect(normalLine).toBeHidden();
    await page.locator(`[aria-label="订单 ${sourceOrderId} 再来一单"]`).click();
    await expect(normalLine).toContainText(`当前价 ¥${(originalDishes[normalDishId].priceCents / 100).toFixed(2)} / 份`);
    const normalQuantity = normalLine.locator("[data-again-qty]");
    await expect(normalQuantity).toHaveValue("2");
    await normalQuantity.fill("999");
    await expect(normalQuantity).toHaveValue(await normalQuantity.getAttribute("max"));
    await normalQuantity.fill("2");
    await expect(normalQuantity).toHaveValue("2");
    await expect(repricedLine).toContainText(`原价 ¥${(originalDishes[changedPriceDishId].priceCents / 100).toFixed(2)}`);
    await expect(repricedLine).toContainText(`当前价 ¥${(changedPriceCents / 100).toFixed(2)} / 份`);
    await expect(repricedLine).toContainText("涨价");
    await expect(repricedLine.locator("[data-again-qty]")).toHaveValue("1");
    await expect(soldOutLine).toContainText("今日已售罄");
    await expect(soldOutLine.locator("[data-again-qty]")).toHaveValue("0");
    await soldOutLine.locator("[data-again-remove]").click();
    await expect(soldOutLine).toContainText("已从本次复购移除");
    const expectedTotal = Number(originalDishes[normalDishId].priceCents) * 2 + changedPriceCents;
    await expect(page.locator("#order-again-total-value")).toHaveText(`¥${(expectedTotal / 100).toFixed(2)}`);

    const ordersBeforeConfirm = await (await request.get(`${apiBase}/api/order/orders?page=1&size=20`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(ordersBeforeConfirm.data.records).toHaveLength(1);
    await page.locator("[data-again-confirm]").click();
    await expect(page.locator("#order-again-added")).toContainText("麻婆豆腐 × 2");
    await expect(page.locator("#order-again-added")).toContainText("回锅肉 × 1");
    await expect(page.locator("#cart-items")).toContainText("麻婆豆腐 × 2");
    await expect(page.locator("#cart-items")).toContainText("回锅肉 × 1");
    await expect(page.locator("#cart-items")).not.toContainText("水煮鱼 × 1");
    await expect(page.locator("#cart-total")).toHaveText((expectedTotal / 100).toFixed(2));
    const ordersAfterAddingToCart = await (await request.get(`${apiBase}/api/order/orders?page=1&size=20`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(ordersAfterAddingToCart.data.records).toHaveLength(1);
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
      status: "CREATED",
      totalCents: expectedTotal,
      paidCents: 0,
      paidAt: null,
      items: expect.arrayContaining([
        expect.objectContaining({ dishId: normalDishId, quantity: 2, unitPrice: originalDishes[normalDishId].priceCents }),
        expect.objectContaining({ dishId: changedPriceDishId, quantity: 1, unitPrice: changedPriceCents })
      ])
    });
    expect(checkoutResult.data.items.map(item => Number(item.dishId))).not.toContain(soldOutDishId);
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
      }
    }
    const orderIds = [sourceOrderId, reorderOrderId].filter(Boolean).join(",") || "0";
    const userIds = [diner?.userId, otherDiner?.userId, merchant?.userId].filter(Boolean).join(",") || "0";
    mysql(`
      DELETE FROM canteen_order.order_item WHERE order_id IN (${orderIds});
      DELETE FROM canteen_menu.stock_reservation WHERE order_id IN (${orderIds});
      DELETE FROM canteen_order.orders WHERE id IN (${orderIds});
      DELETE FROM canteen_user.user_favorite_dish WHERE user_id IN (${userIds});
      DELETE FROM canteen_menu.inventory_adjustment WHERE reason LIKE '${reasonTag}%';
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});
    `);
    await userContext?.close().catch(() => {});
    await otherContext?.close().catch(() => {});
  }
});
