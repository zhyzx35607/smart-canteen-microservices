import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const dishIds = [1, 2, 3, 8];
const normalDishId = 1;
const changedPriceDishId = 2;
const soldOutDishId = 3;
const unlistedDishId = 8;
const merchantId = 1;
const changedPriceCents = 2468;
const confirmedPriceCents = 2688;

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
  const originalMenuItem = mysql(`
    SELECT i.id, i.daily_menu_id, i.dish_id, i.stock_init, i.stock_left,
           DATE_FORMAT(i.created_at, '%Y-%m-%d %H:%i:%s'), i.stock_adjustment, i.sold_out,
           COALESCE(DATE_FORMAT(i.availability_from, '%H:%i:%s'), 'NULL'),
           COALESCE(DATE_FORMAT(i.availability_until, '%H:%i:%s'), 'NULL'),
           DATE_FORMAT(i.updated_at, '%Y-%m-%d %H:%i:%s')
    FROM canteen_menu.daily_menu_item i
    JOIN canteen_menu.daily_menu m ON m.id = i.daily_menu_id
    WHERE i.dish_id = ${unlistedDishId} AND m.merchant_id = ${merchantId}
      AND m.biz_date = CURDATE() AND m.deleted_at IS NULL
  `).split("\t");
  expect(originalMenuItem, "缺席菜单场景需要先有菜品 8 的今日菜单行").toHaveLength(11);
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
  let page;
  let diner;
  let merchant;

  try {
    diner = await register(request, "复购冒烟顾客");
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
    const pageErrors = [];
    page.on("console", message => {
      if (message.type() === "error") pageErrors.push(`console.error: ${message.text()}`);
    });
    page.on("pageerror", error => pageErrors.push(`pageerror: ${error.stack || error.message}`));
    page.on("response", response => {
      const status = response.status();
      if (status >= 500 && status < 600) {
        pageErrors.push(`HTTP ${status}: ${response.request().method()} ${response.url()}`);
      }
    });
    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/user.html");
    await login(page, diner);

    const dishCard = id => page.locator("#dish-grid .dc").filter({
      has: page.locator(`[data-favorite-dish="${id}"]`)
    });
    await expect(dishCard(normalDishId)).toBeVisible();

    for (const id of dishIds) {
      await expect(dishCard(id)).toBeVisible();
      const quantity = id === normalDishId ? 2 : 1;
      for (let index = 0; index < quantity; index += 1) {
        await dishCard(id).locator(".qa button").last().click();
      }
    }
    await expect(page.locator("#cart-count")).toHaveText("5");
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

    mysql(`DELETE FROM canteen_menu.daily_menu_item WHERE id=${Number(originalMenuItem[0])}`);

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
    const unlistedLine = page.locator(`[data-again-dish="${unlistedDishId}"]`);
    const existingNormalQuantity = 1;
    const reorderedNormalQuantity = 2;
    const mergedNormalQuantity = existingNormalQuantity + reorderedNormalQuantity;
    const normalDishPrice = Number(originalDishes[normalDishId].priceCents);
    await dishCard(normalDishId).locator(".qa button").last().click();
    await expect(page.locator("#cart-count")).toHaveText(String(existingNormalQuantity));
    await expect(page.locator("#cart-items")).toContainText(`麻婆豆腐 × ${existingNormalQuantity}`);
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
    await expect(unlistedLine).toContainText("当前菜单中没有该菜品");
    await expect(unlistedLine.locator("[data-again-qty]")).toHaveValue("0");
    await expect(unlistedLine.locator("[data-again-qty]")).toBeDisabled();
    await soldOutLine.locator("[data-again-remove]").click();
    await expect(soldOutLine).toContainText("已从本次复购移除");
    const reorderPreviewTotal = normalDishPrice * reorderedNormalQuantity + changedPriceCents;
    await expect(page.locator("#order-again-total-value")).toHaveText(`¥${(reorderPreviewTotal / 100).toFixed(2)}`);

    const priceAfterPreview = await request.put(`${apiBase}/api/menu/dishes/${changedPriceDishId}`, {
      headers: auth(merchantToken),
      data: { ...updatedDish, priceCents: confirmedPriceCents }
    });
    expect((await priceAfterPreview.json()).code).toBe(0);
    const ordersBeforeConfirm = await (await request.get(`${apiBase}/api/order/orders?page=1&size=20`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(ordersBeforeConfirm.data.records).toHaveLength(1);
    const confirm = page.locator("[data-again-confirm]");
    await confirm.click();
    const refreshedPreviewTotal = normalDishPrice * reorderedNormalQuantity + confirmedPriceCents;
    await expect(repricedLine).toContainText(`当前价 ¥${(confirmedPriceCents / 100).toFixed(2)} / 份`);
    await expect(page.locator("#order-again-total-value")).toHaveText(`¥${(refreshedPreviewTotal / 100).toFixed(2)}`);
    await expect(page.locator("#order-again-added")).toHaveCount(0);
    await expect(page.locator("#cart-count")).toHaveText(String(existingNormalQuantity));
    await expect(page.locator("#cart-items")).toContainText(`麻婆豆腐 × ${existingNormalQuantity}`);
    await expect(page.locator("#cart-items")).not.toContainText("回锅肉");
    await expect(page.locator("#cart-total")).toHaveText((normalDishPrice * existingNormalQuantity / 100).toFixed(2));
    await expect(confirm).toBeEnabled();

    const expectedTotal = normalDishPrice * mergedNormalQuantity + confirmedPriceCents;
    await confirm.click();
    await expect(page.locator("#order-again-added")).toContainText("麻婆豆腐 × 2");
    await expect(page.locator("#order-again-added")).toContainText("回锅肉 × 1");
    await expect(page.locator("#cart-count")).toHaveText(String(mergedNormalQuantity + 1));
    await expect(page.locator("#cart-items")).toContainText(`麻婆豆腐 × ${mergedNormalQuantity}`);
    await expect(page.locator("#cart-items")).toContainText("回锅肉 × 1");
    await expect(page.locator("#cart-items")).not.toContainText("水煮鱼 × 1");
    await expect(page.locator("#cart-items")).not.toContainText("花生香辣鸡 × 1");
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
        expect.objectContaining({ dishId: normalDishId, quantity: mergedNormalQuantity, unitPrice: originalDishes[normalDishId].priceCents }),
        expect.objectContaining({ dishId: changedPriceDishId, quantity: 1, unitPrice: confirmedPriceCents })
      ])
    });
    expect(checkoutResult.data.items.map(item => Number(item.dishId))).not.toContain(soldOutDishId);
    expect(checkoutResult.data.items.map(item => Number(item.dishId))).not.toContain(unlistedDishId);
    const savedOrder = mysql(`
      SELECT user_id, status, total_cents, paid_cents
      FROM canteen_order.orders WHERE id=${reorderOrderId}
    `).split("\t");
    expect(savedOrder).toEqual([String(diner.userId), "CREATED", String(expectedTotal), "0"]);
    const savedItems = mysql(`
      SELECT dish_id, quantity, unit_price FROM canteen_order.order_item
      WHERE order_id=${reorderOrderId} ORDER BY dish_id
    `).split("\n").map(row => row.split("\t"));
    expect(savedItems).toEqual([
      [String(normalDishId), String(mergedNormalQuantity), String(originalDishes[normalDishId].priceCents)],
      [String(changedPriceDishId), "1", String(confirmedPriceCents)]
    ]);
    const ordersAfterCheckout = await (await request.get(`${apiBase}/api/order/orders?page=1&size=20`, {
      headers: auth(diner.accessToken)
    })).json();
    expect(ordersAfterCheckout.data.records).toHaveLength(2);
    expect(pageErrors, "用户页不应出现控制台错误、未捕获异常或 HTTP 5xx 响应").toEqual([]);
  } finally {
    for (const orderId of [reorderOrderId, sourceOrderId]) {
      if (orderId) {
        await request.put(`${apiBase}/api/order/orders/${orderId}/cancel?reason=${reasonTag}`, {
          headers: auth(diner.accessToken)
        }).catch(() => {});
      }
    }
    mysql(`
      INSERT INTO canteen_menu.daily_menu_item
        (id, daily_menu_id, dish_id, stock_init, stock_left, created_at, stock_adjustment,
         sold_out, availability_from, availability_until, updated_at)
      VALUES (${Number(originalMenuItem[0])}, ${Number(originalMenuItem[1])}, ${Number(originalMenuItem[2])},
        ${Number(originalMenuItem[3])}, ${Number(originalMenuItem[4])}, '${originalMenuItem[5]}',
        ${Number(originalMenuItem[6])}, ${Number(originalMenuItem[7])},
        ${originalMenuItem[8] === "NULL" ? "NULL" : `'${originalMenuItem[8]}'`},
        ${originalMenuItem[9] === "NULL" ? "NULL" : `'${originalMenuItem[9]}'`}, '${originalMenuItem[10]}')
      ON DUPLICATE KEY UPDATE stock_init=VALUES(stock_init), stock_left=VALUES(stock_left),
        created_at=VALUES(created_at), stock_adjustment=VALUES(stock_adjustment),
        sold_out=VALUES(sold_out), availability_from=VALUES(availability_from),
        availability_until=VALUES(availability_until), updated_at=VALUES(updated_at)
    `);
    if (merchantToken) {
      for (const id of dishIds) {
        await request.put(`${apiBase}/api/menu/dishes/${id}`, {
          headers: auth(merchantToken), data: originalDishes[id]
        }).catch(() => {});
        if (id === unlistedDishId) continue;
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
    const userIds = [diner?.userId, merchant?.userId].filter(Boolean).join(",") || "0";
    mysql(`
      DELETE FROM canteen_order.order_item WHERE order_id IN (${orderIds});
      DELETE FROM canteen_menu.stock_reservation WHERE order_id IN (${orderIds});
      DELETE FROM canteen_order.orders WHERE id IN (${orderIds});
      DELETE FROM canteen_menu.inventory_adjustment WHERE reason LIKE '${reasonTag}%';
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});
    `);
    await userContext?.close().catch(() => {});
  }
});
