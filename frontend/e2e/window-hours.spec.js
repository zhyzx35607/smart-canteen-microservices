import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("请通过 MYSQL_PASSWORD 环境变量提供本地数据库密码。");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"
  ], { encoding: "utf8", input: sql, env: { ...process.env, MYSQL_PWD: password } }).trim();
}

async function register(request, nickname) {
  const phone = `138${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Hours-${String(Date.now()).slice(-10)}`;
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

test("窗口营业时间与临时暂停及时同步到学生菜单和购物车", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const merchant = await register(request, "窗口营业时间验收商家");
  const diner = await register(request, "窗口营业时间验收学生");
  let merchantHeaders;
  let dinerHeaders;
  let originalConfig;
  let orderId;
  let recoveryOrderId;
  let merchantContext;
  let dinerContext;

  try {
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);
    merchantHeaders = await authHeaders(request, merchant);
    dinerHeaders = await authHeaders(request, diner);

    const initialConfig = await (await request.get(
      `${apiBase}/api/menu/merchants/1/window-hours`, { headers: merchantHeaders }
    )).json();
    expect(initialConfig.code).toBe(0);
    originalConfig = initialConfig.data;

    merchantContext = await browser.newContext({ timezoneId: "Asia/Shanghai" });
    dinerContext = await browser.newContext({ timezoneId: "Asia/Shanghai" });
    const merchantPage = await merchantContext.newPage();
    const dinerPage = await dinerContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await dinerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));

    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="window-hours"]').click();
    await expect(merchantPage.locator("#window-hours-weekly .wh-day")).toHaveCount(7);

    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);
    await expect(dinerPage.locator("#menu-merchant-select")).toHaveValue("1");

    if (originalConfig.paused === true || originalConfig.status === "PAUSED") {
      const resumed = merchantPage.waitForResponse(response =>
        response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
      );
      await merchantPage.locator("#window-hours-resume-button").click();
      expect((await (await resumed).json()).code).toBe(0);
    }

    // Set all seven days to a broad valid period so the smoke is independent of weekday/time.
    for (const day of await merchantPage.locator("#window-hours-weekly .wh-day").all()) {
      const rows = day.locator(".wh-period");
      while (await rows.count() > 1) await rows.last().locator(".wh-remove").click();
      const row = rows.first();
      await row.locator('input[type="time"]').nth(0).fill("00:00");
      await row.locator('input[type="time"]').nth(1).fill("23:59");
    }
    const scheduleSaved = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#tab-window-hours").getByRole("button", { name: "保存每周时段" }).click();
    expect((await (await scheduleSaved).json()).code).toBe(0);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("营业中 · 正在接单", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-detail")).toContainText("00:00–23:59");
    console.log("商家保存每周时段后，学生菜单状态与时段详情已同步");

    const menu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=1`)).json();
    expect(menu.code).toBe(0);
    const dish = menu.data.items.find(item => item.available && Number(item.stockLeft) > 0);
    expect(dish, "当前菜单应有一份可售菜品用于下单烟测").toBeTruthy();
    const dishCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(dishCard).toBeVisible({ timeout: 30_000 });
    const dishId = Number(dish.dishId);
    const dishName = (await dishCard.locator(".nm").textContent()).trim();
    await dishCard.locator(".qa button").last().click();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);

    await expect(dinerPage.locator("#pickup-window")).toBeEnabled({ timeout: 30_000 });
    const slots = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`)).json();
    const slot = slots.data.slots.find(item => Number(item.remaining) > 0);
    expect(slot).toBeTruthy();
    await dinerPage.locator("#pickup-window").selectOption(slot.value);

    const placed = await (await request.post(`${apiBase}/api/order/orders`, {
      headers: { ...dinerHeaders, "Idempotency-Key": `window-hours-open-${Date.now()}` },
      data: { merchantId: 1, items: [{ dishId, quantity: 1 }], pickupWindow: slot.value }
    })).json();
    expect(placed.code).toBe(0);
    orderId = Number(placed.data.id);
    expect(placed.data.status).toBe("CREATED");
    const placedOrder = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: dinerHeaders
    })).json();
    expect(placedOrder.code).toBe(0);
    expect(placedOrder.data.status).toBe("CREATED");
    console.log(`营业中成功下单并读取到订单状态：${placedOrder.data.status}`);

    const resumeAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pauseReason = "设备检修，预计稍后恢复";
    await merchantPage.locator("#window-hours-resume-at").fill(shanghaiDateTimeInput(resumeAt));
    await merchantPage.locator("#window-hours-pause-reason").fill(pauseReason);
    const pauseSaved = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#window-hours-pause-button").click();
    expect((await (await pauseSaved).json()).code).toBe(0);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("临时暂停", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-detail")).toContainText(`暂停说明：${pauseReason}`);
    await expect(dinerPage.locator("#window-hours-cart-notice")).toContainText("购物车已保留");
    await expect(dinerPage.locator("#window-hours-cart-notice")).toContainText(pauseReason);
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);
    await expect(dinerPage.locator("#checkout")).toBeDisabled();

    const rejected = await (await request.post(`${apiBase}/api/order/orders`, {
      headers: { ...dinerHeaders, "Idempotency-Key": `window-hours-paused-${Date.now()}` },
      data: { merchantId: 1, items: [{ dishId, quantity: 1 }], pickupWindow: slot.value }
    })).json();
    expect(rejected.code).not.toBe(0);
    expect(rejected.message).toContain("窗口临时暂停接单，暂不能下单");

    console.log("暂停后购物车仍保留且学生端和服务端均无法接收新订单");

    const resumed = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#window-hours-resume-button").click();
    expect((await (await resumed).json()).code).toBe(0);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("营业中 · 正在接单", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-cart-notice")).toBeHidden();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);
    await expect(dinerPage.locator("#checkout")).toBeEnabled();
    const recoveryCheckout = dinerPage.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await dinerPage.locator("#checkout").click();
    const recoveryResult = await (await recoveryCheckout).json();
    expect(recoveryResult.code).toBe(0);
    recoveryOrderId = Number(recoveryResult.data.id);
    expect(recoveryResult.data.status).toBe("CREATED");
    const recoveryOrder = await (await request.get(`${apiBase}/api/order/orders/${recoveryOrderId}`, {
      headers: dinerHeaders
    })).json();
    expect(recoveryOrder.code).toBe(0);
    expect(recoveryOrder.data).toMatchObject({
      id: recoveryOrderId,
      status: "CREATED",
      pickupWindow: slot.value
    });
    await expect(dinerPage.locator("#order-confirmation")).toContainText(`预约已确认 · 订单 #${recoveryOrderId}`);
    console.log(`商家恢复接单后，学生端从保留购物车成功结算并创建订单：${recoveryOrderId}`);

    for (const day of await merchantPage.locator("#window-hours-weekly .wh-day").all()) {
      const row = day.locator(".wh-period").first();
      await row.locator('input[type="time"]').nth(0).fill("");
      await row.locator('input[type="time"]').nth(1).fill("");
    }
    const closedScheduleSaved = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#tab-window-hours").getByRole("button", { name: "保存每周时段" }).click();
    expect((await (await closedScheduleSaved).json()).code).toBe(0);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("未营业", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-detail")).toContainText("今日暂无营业时段");
    await expect(dinerPage.locator("#checkout")).toBeDisabled();
    const closedRejected = await (await request.post(`${apiBase}/api/order/orders`, {
      headers: { ...dinerHeaders, "Idempotency-Key": `window-hours-closed-${Date.now()}` },
      data: { merchantId: 1, items: [{ dishId, quantity: 1 }], pickupWindow: slot.value }
    })).json();
    expect(closedRejected.code).not.toBe(0);
    expect(closedRejected.message).toContain("窗口当前未营业，暂不能下单");
    console.log("关闭每周时段后学生端显示未营业、禁用结算且服务端拒绝下单");
  } finally {
    if (dinerHeaders) {
      for (const createdOrderId of [orderId, recoveryOrderId].filter(Boolean)) {
        await request.put(`${apiBase}/api/order/orders/${createdOrderId}/cancel`, { headers: dinerHeaders }).catch(() => {});
      }
    }
    if (originalConfig && merchantHeaders) {
      await request.put(`${apiBase}/api/menu/merchants/1/window-hours`, {
        headers: merchantHeaders,
        data: {
          weeklyPeriods: originalConfig.weeklyPeriods || [],
          paused: originalConfig.paused === true || originalConfig.status === "PAUSED",
          resumeAt: originalConfig.resumeAt || null,
          pauseReason: originalConfig.pauseReason || null
        }
      }).catch(() => {});
    }
    await merchantContext?.close().catch(() => {});
    await dinerContext?.close().catch(() => {});
    const createdOrderIds = [orderId, recoveryOrderId].filter(Boolean);
    const orderIdsSql = createdOrderIds.length ? createdOrderIds.join(",") : "0";
    mysql(`DELETE FROM canteen_order.order_item WHERE order_id IN (${orderIdsSql});
      DELETE FROM canteen_menu.stock_reservation WHERE order_id IN (${orderIdsSql});
      DELETE FROM canteen_order.orders WHERE id IN (${orderIdsSql});`);
    mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${merchant.userId},${diner.userId});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${merchant.userId},${diner.userId});`);
  }
});
