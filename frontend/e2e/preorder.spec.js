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
    await preparingOrder.getByRole("button", { name: "标记为可取" }).click();
    await page.locator("#msf button").filter({ hasText: "待取餐" }).click();
    const readyOrder = page.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(readyOrder).toContainText("待取餐");
    const pickupCode = (await readyOrder.locator(".pc").textContent()).trim();
    expect(pickupCode).toBeTruthy();

    await page.locator("#pickup-code").fill(pickupCode);
    await page.locator("#pickup-form button").click();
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
