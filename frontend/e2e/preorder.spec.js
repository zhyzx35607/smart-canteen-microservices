import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("Set MYSQL_PASSWORD for the local canteen-mysql container.");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"
  ], {
    encoding: "utf8",
    input: sql,
    env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

test("diner selects a meal within stock and reserves an available pickup window", async ({ page, request }) => {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Pre-${String(Date.now()).slice(-12)}`;
  let userId;
  let accessToken;
  let orderId;

  try {
    const registered = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone, password, nickname: "Preorder E2E" }
    });
    const registration = await registered.json();
    expect(registration.code).toBe(0);
    userId = Number(registration.data.userId);
    accessToken = registration.data.accessToken;

    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/user.html");
    await page.locator("#btn-login-out").click();
    await page.locator("#l-phone").fill(phone);
    await page.locator("#l-pass").fill(password);
    await page.locator("#login-form button").click();
    await expect(page.locator("#login-modal")).toHaveClass(/hidden/);

    const menuResponse = await request.get(`${apiBase}/api/menu/daily?merchantId=1`);
    const menu = await menuResponse.json();
    expect(menu.code).toBe(0);
    const dish = menu.data.items.find(item => Number(item.stockLeft) > 0);
    expect(dish, "seeded C01 menu should contain an in-stock meal").toBeTruthy();
    const allowedQuantity = Math.min(100, Number(dish.stockLeft));

    const windowsResponse = await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`);
    const windows = await windowsResponse.json();
    expect(windows.code).toBe(0);
    const slot = windows.data.slots.find(item => Number(item.remaining) > 0);
    expect(slot, "seeded C01 menu should contain an available pickup window").toBeTruthy();

    await page.locator("#dish-search").fill(dish.dishName);
    const card = page.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(card).toBeVisible();
    const add = card.getByRole("button", { name: `添加${dish.dishName}` });
    for (let quantity = 0; quantity < allowedQuantity; quantity += 1) await add.click();
    await expect(card.locator(".qa span")).toHaveText(String(allowedQuantity));
    await expect(add).toBeDisabled();
    await expect(page.locator("#cart-count")).toHaveText(String(allowedQuantity));

    await expect(page.locator("#pickup-window")).toBeEnabled();
    await page.locator("#pickup-window").selectOption(slot.value);
    const orderResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await page.locator("#checkout").click();
    const placed = await (await orderResponse).json();
    expect(placed.code).toBe(0);
    orderId = Number(placed.data.id);
    expect(placed.data).toMatchObject({
      pickupWindow: slot.value,
      items: [expect.objectContaining({ dishId: Number(dish.dishId), quantity: allowedQuantity })]
    });

    const confirmation = page.locator("#order-confirmation");
    await expect(confirmation).toContainText(`订单 #${orderId}`);
    await expect(confirmation).toContainText(slot.value.replace("-", "–"));
    const reserved = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`)).json();
    expect(reserved.data.slots.find(item => item.value === slot.value).remaining).toBe(slot.remaining - 1);

    const detail = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json();
    expect(detail.data.status).toBe("CREATED");

    await page.locator("#order-confirmation").getByRole("button", { name: "确认支付并开始备餐" }).click();
    await expect.poll(async () => (await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json()).data.status).toBe("PAID");

    mysql("UPDATE canteen_user.`user` SET role='merchant', merchant_id=1 WHERE id=" + userId + ";");
    await page.evaluate(() => { localStorage.removeItem("_tk"); localStorage.removeItem("_rtk"); });
    await page.goto("/merchant.html");
    await page.locator("#btn-login-out").click();
    await page.locator("#l-phone").fill(phone);
    await page.locator("#l-pass").fill(password);
    await page.locator("#login-form button").click();

    const queueOrder = page.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(queueOrder).toContainText("已支付");
    await queueOrder.getByRole("button", { name: "开始制作" }).click();
    await page.locator("#msf button").filter({ hasText: "制作中" }).click();
    const preparingOrder = page.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(preparingOrder).toContainText("制作中");
    await preparingOrder.getByRole("button", { name: "做好了，通知取餐" }).click();
    await page.locator("#msf button").filter({ hasText: "待取餐" }).click();
    const readyOrder = page.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(readyOrder).toContainText("待取餐");
    const pickupCode = (await readyOrder.locator(".pc").textContent()).trim();
    expect(pickupCode).toBeTruthy();

    const screen = await page.context().newPage();
    await screen.goto("/screen.html?counter=C01");
    await expect(screen.locator("#pickup-code-list")).toContainText(pickupCode);
    await expect(screen.locator("body")).not.toContainText(`订单 #${orderId}`);
    await expect(screen.locator("body")).not.toContainText(phone);
    await expect(screen.locator("body")).not.toContainText(dish.dishName);

    await page.locator("#call-next").click();
    await expect(screen.locator("#current-pickup-code")).toHaveText(pickupCode);

    await page.locator("#pickup-code").fill(pickupCode);
    await page.locator("#pickup-form button").click();
    await expect(screen.locator("#current-pickup-code")).toHaveText("暂无叫号");
    await expect(screen.locator("#pickup-code-list")).not.toContainText(pickupCode);
    await page.locator("#msf button").filter({ hasText: "已取餐" }).click();
    await page.locator("#msf button").filter({ hasText: "已取餐" }).click();
    await expect(page.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` })).toContainText("已取餐");
    const completed = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json();
    expect(completed.data.status).toBe("COMPLETED");
  } finally {
    if (orderId && accessToken) {
      await request.put(`${apiBase}/api/order/orders/${orderId}/cancel`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
    }
    if (userId) {
      mysql("DELETE FROM canteen_user.refresh_token WHERE user_id=" + userId
        + "; DELETE FROM canteen_user.`user` WHERE id=" + userId + ";");
    }
  }
});

test("pickup board separates counters and removes a cancelled order", async ({ page, request }) => {
  const customerPhone = `138${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const merchantPhone = `137${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Board-${String(Date.now()).slice(-12)}`;
  let customerId;
  let merchantUserId;
  let customerToken;
  let merchantToken;
  const liveOrders = [];

  try {
    const registeredCustomer = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone: customerPhone, password, nickname: "取餐屏验收顾客" }
    });
    const customer = await registeredCustomer.json();
    expect(customer.code).toBe(0);
    customerId = Number(customer.data.userId);
    customerToken = customer.data.accessToken;

    const registeredMerchant = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone: merchantPhone, password, nickname: "取餐屏验收商家" }
    });
    const merchantAccount = await registeredMerchant.json();
    expect(merchantAccount.code).toBe(0);
    merchantUserId = Number(merchantAccount.data.userId);
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=2 WHERE id=${merchantUserId};`);
    const merchantLogin = await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchantPhone, password, loginType: "password" }
    });
    const merchant = await merchantLogin.json();
    expect(merchant.code).toBe(0);
    merchantToken = merchant.data.accessToken;

    const menu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=2`)).json();
    const dish = menu.data.items.find(item => Number(item.stockLeft) >= 3);
    expect(dish, "seeded C02 menu should contain enough stock for this check").toBeTruthy();
    const windows = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=2`)).json();
    const slots = windows.data.slots.filter(slot => Number(slot.remaining) > 0);
    expect(slots.length).toBeGreaterThanOrEqual(2);

    const board = await page.context().newPage();
    await board.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await board.goto("/screen.html?counter=C02");

    async function createOrder(pickupWindow) {
      const response = await request.post(`${apiBase}/api/order/orders`, {
        headers: {
          Authorization: `Bearer ${customerToken}`,
          "Idempotency-Key": `pickup-board-${Date.now()}-${liveOrders.length}`
        },
        data: { merchantId: 2, pickupWindow, items: [{ dishId: Number(dish.dishId), quantity: 1 }] }
      });
      const result = await response.json();
      expect(result.code).toBe(0);
      liveOrders.push({ id: Number(result.data.id), pickupCode: result.data.pickupCode });
      return liveOrders.at(-1);
    }

    async function markReady(order) {
      expect((await (await request.put(`${apiBase}/api/order/orders/${order.id}/pay`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      })).json()).code).toBe(0);
      expect((await (await request.put(`${apiBase}/api/order/orders/${order.id}/start`, {
        headers: { Authorization: `Bearer ${merchantToken}` }
      })).json()).code).toBe(0);
      expect((await (await request.put(`${apiBase}/api/order/orders/${order.id}/ready`, {
        headers: { Authorization: `Bearer ${merchantToken}` }
      })).json()).code).toBe(0);
    }

    const first = await createOrder(slots[0].value);
    await markReady(first);
    const second = await createOrder(slots[1].value);
    await markReady(second);
    await expect(board.locator("#pickup-code-list")).toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).toContainText(second.pickupCode);

    await board.locator("#pickup-window-filter").selectOption(slots[0].value);
    await expect(board.locator("#pickup-code-list")).toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).not.toContainText(second.pickupCode);

    await board.locator('[data-counter="C01"]').click();
    await expect(board.locator("#pickup-code-list")).not.toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).not.toContainText(second.pickupCode);
    await board.locator('[data-counter="C02"]').click();

    const canceled = await createOrder(slots[0].value);
    const cancellation = await request.put(`${apiBase}/api/order/orders/${canceled.id}/cancel`, {
      headers: { Authorization: `Bearer ${customerToken}` }
    });
    expect((await cancellation.json()).data.status).toBe("CANCELLED");
    const publicBoard = await (await request.get(`${apiBase}/api/order/orders/pickup-board?counterId=C02`)).json();
    expect(publicBoard.data.map(entry => entry.pickupCode)).not.toContain(canceled.pickupCode);
    await board.locator("#pickup-window-filter").selectOption("");
    await expect(board.locator("#pickup-code-list")).not.toContainText(canceled.pickupCode);
    await expect(board.locator("body")).not.toContainText(customerPhone);
    await expect(board.locator("body")).not.toContainText(dish.dishName);

    for (const order of [first, second]) {
      const verification = await request.post(`${apiBase}/api/pickup/pickups/verify`, {
        headers: { Authorization: `Bearer ${merchantToken}` },
        data: { pickupCode: order.pickupCode, counterId: "C02" }
      });
      expect((await verification.json()).code).toBe(0);
    }
    await expect(board.locator("#pickup-code-list")).not.toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).not.toContainText(second.pickupCode);
    await board.close();
  } finally {
    if (customerId) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id=${customerId}; DELETE FROM canteen_user.\`user\` WHERE id=${customerId};`);
    }
    if (merchantUserId) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id=${merchantUserId}; DELETE FROM canteen_user.\`user\` WHERE id=${merchantUserId};`);
    }
  }
});
