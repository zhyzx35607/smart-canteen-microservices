import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const webBase = `http://127.0.0.1:${process.env.E2E_WEB_PORT || "5174"}`;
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

test("顾客查询订单状态、预计取餐时间和状态时间线", async ({ page, request, browser }) => {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Status-${String(Date.now()).slice(-12)}`;
  let userId;
  let accessToken;
  let orderId;
  let merchantContext;

  try {
    const registered = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone, password, nickname: "订单状态验收顾客" }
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

    const menu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=1`)).json();
    expect(menu.code).toBe(0);
    const dish = menu.data.items.find(item => Number(item.stockLeft) > 0);
    expect(dish, "seeded C01 menu should contain an in-stock meal").toBeTruthy();
    const windows = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`)).json();
    expect(windows.code).toBe(0);
    const slot = windows.data.slots.find(item => Number(item.remaining) > 0);
    expect(slot, "seeded C01 menu should contain an available pickup window").toBeTruthy();

    await page.locator("#dish-search").fill(dish.dishName);
    const dishCard = page.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(dishCard).toBeVisible();
    await dishCard.getByRole("button", { name: `添加${dish.dishName}` }).click();
    await page.locator("#pickup-window").selectOption(slot.value);

    const orderResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await page.locator("#checkout").click();
    const placed = await (await orderResponse).json();
    expect(placed.code).toBe(0);
    orderId = Number(placed.data.id);

    const orderCard = page.locator("#order-list .oc").filter({ hasText: `#${orderId}` });
    const timeline = orderCard.locator(".order-status-times");
    await expect(orderCard).toContainText("已下单");
    await expect(timeline).toContainText(/已下单\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    await expect(orderCard.locator("[data-eta-order]")).toHaveCount(0);

    const payResponse = page.waitForResponse(response =>
      response.url().endsWith(`/api/order/orders/${orderId}/pay`)
    );
    await page.locator("#order-confirmation").getByRole("button", { name: "确认支付并开始备餐" }).click();
    expect((await (await payResponse).json()).code).toBe(0);
    await expect(orderCard).toContainText("已支付");
    await expect(timeline).toContainText(/已支付\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    await expect(orderCard.locator("[data-eta-order]")).toHaveCount(0);

    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${userId};`);
    merchantContext = await browser.newContext({ baseURL: webBase });
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await merchantPage.locator("#btn-login-out").click();
    await merchantPage.locator("#l-phone").fill(phone);
    await merchantPage.locator("#l-pass").fill(password);
    await merchantPage.locator("#login-form button").click();
    await expect(merchantPage.locator("#login-modal")).toHaveClass(/hidden/);

    const merchantOrder = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(merchantOrder).toContainText("已支付");
    await merchantOrder.getByRole("button", { name: "开始制作" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "制作中" }).click();
    await expect(merchantOrder).toContainText("制作中");

    await page.locator("#tab-orders").getByRole("button", { name: "刷新订单" }).click();
    await expect(orderCard).toContainText("制作中");
    await expect(timeline).toContainText(/制作中\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    await expect(orderCard.locator("[data-eta-order]")).toHaveCount(0);

    await merchantPage.locator("#msf button").filter({ hasText: "待取餐" }).click();
    const preparingOrder = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(preparingOrder).toContainText("制作中");
    await preparingOrder.getByRole("button", { name: "做好了，通知取餐" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "待取餐" }).click();
    const readyOrder = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(readyOrder).toContainText("待取餐");
    const pickupCode = (await readyOrder.locator(".pc").textContent()).trim();
    expect(pickupCode).toBeTruthy();

    await page.locator("#tab-orders").getByRole("button", { name: "刷新订单" }).click();
    await expect(orderCard).toContainText("可取餐");
    await expect(timeline).toContainText(/可取餐\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    const eta = orderCard.locator(`[data-eta-order="${orderId}"]`);
    await expect(eta).toBeVisible();
    await expect(eta).toContainText(/预计可取餐时间 \d{2}-\d{2} \d{2}:\d{2}/, { timeout: 20000 });
    await expect(eta).toContainText("预计等待");

    await merchantPage.locator("#pickup-code").fill(pickupCode);
    await expect(merchantPage.locator("#pickup-form button[type=submit]")).toBeEnabled();
    await merchantPage.locator("#pickup-form button[type=submit]").click();
    await expect.poll(async () => (await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json()).data.status).toBe("COMPLETED");
  } finally {
    if (merchantContext) await merchantContext.close();
    if (orderId && accessToken) {
      await request.put(`${apiBase}/api/order/orders/${orderId}/cancel`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
    }
    if (userId) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id=${userId}; DELETE FROM canteen_user.\`user\` WHERE id=${userId};`);
    }
  }
});
