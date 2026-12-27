import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("请通过 MYSQL_PASSWORD 环境变量提供本地数据库密码。");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, process.env.MYSQL_CLIENT || "mysql", "-uroot", "-N", "-B"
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
    await expect(dinerPage.getByText("今日营业时段与可下单时间", { exact: true })).toBeVisible();
    await expect(dinerPage.locator("#window-hours-detail")).toContainText("今日时段：00:00–23:59");
    await expect(dinerPage.locator("#window-hours-detail")).toContainText("可下单时间：当前可下单");
    console.log("商家保存每周时段后，学生菜单状态与时段详情已同步");

    const openStatus = await (await request.get(`${apiBase}/api/menu/merchants/1/window-hours`)).json();
    expect(openStatus.code).toBe(0);
    expect(openStatus.data.status).toBe("OPEN");
    expect(openStatus.data.acceptingOrders).toBe(true);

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
    const resumeAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pauseReason = "设备检修，预计稍后恢复";
    await merchantPage.locator("#window-hours-resume-at").fill(shanghaiDateTimeInput(resumeAt));
    await merchantPage.locator("#window-hours-pause-reason").fill(pauseReason);
    const pauseSaved = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#window-hours-pause-button").click();
    const pausedStatus = await (await pauseSaved).json();
    expect(pausedStatus.code).toBe(0);
    expect(pausedStatus.data.status).toBe("PAUSED");
    const nextOrderTime = pausedStatus.data.nextOpenAt.replace("T", " ").slice(0, 16);
    const expectedResume = pausedStatus.data.resumeAt.replace("T", " ").slice(0, 16);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("临时暂停", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-detail")).toContainText("今日时段：00:00–23:59");
    await expect(dinerPage.locator("#window-hours-detail")).toContainText(`下一次可下单：${nextOrderTime}`);
    await expect(dinerPage.locator("#window-hours-detail")).toContainText(`预计恢复：${expectedResume}`);
    await expect(dinerPage.locator("#window-hours-detail")).toContainText(`暂停说明：${pauseReason}`);
    await expect(dinerPage.locator("#window-hours-cart-notice")).toContainText("购物车已保留");
    await expect(dinerPage.locator("#window-hours-cart-notice")).toContainText(pauseReason);
    await expect(dinerPage.locator("#window-hours-cart-notice")).toContainText(`下一次可下单：${nextOrderTime}`);
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);
    await expect(dinerPage.locator("#checkout")).toBeDisabled();

    const rejected = await (await request.post(`${apiBase}/api/order/orders`, {
      headers: { ...dinerHeaders, "Idempotency-Key": `window-hours-paused-${Date.now()}` },
      data: { merchantId: 1, items: [{ dishId, quantity: 1 }], pickupWindow: slot.value }
    })).json();
    expect(rejected.code).toBe(30001);
    expect(rejected.message).toContain("窗口临时暂停接单，暂不能下单");

    console.log("暂停后购物车仍保留且学生端和服务端均无法接收新订单");

    const resumed = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#window-hours-resume-button").click();
    expect((await (await resumed).json()).code).toBe(0);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("营业中 · 正在接单", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-detail")).toContainText("可下单时间：当前可下单");
    await expect(dinerPage.locator("#window-hours-cart-notice")).toBeHidden();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);
    await expect(dinerPage.locator("#checkout")).toBeEnabled();

    const orderResponse = dinerPage.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await dinerPage.locator("#checkout").click();
    const placed = await (await orderResponse).json();
    expect(placed.code).toBe(0);
    orderId = Number(placed.data.id);
    expect(orderId).toBeGreaterThan(0);
    expect(placed.data).toMatchObject({
      pickupWindow: slot.value,
      items: [expect.objectContaining({ dishId, quantity: 1 })]
    });

    const orderDetail = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: dinerHeaders
    })).json();
    expect(orderDetail.code).toBe(0);
    expect(orderDetail.data.status).toBe("CREATED");
    await expect(dinerPage.locator("#order-confirmation")).toContainText(`订单 #${orderId}`);
    await expect(dinerPage.locator("#order-confirmation")).toContainText(slot.value.replace("-", "–"));
    console.log(`真实服务成功下单：菜单 ${dishName}（${dishId}），营业状态 ${openStatus.data.status}/${openStatus.data.acceptingOrders}，订单 #${orderId} 状态 ${orderDetail.data.status}，取餐时段 ${slot.value}`);
  } finally {
    if (orderId && dinerHeaders) {
      await request.put(`${apiBase}/api/order/orders/${orderId}/cancel`, { headers: dinerHeaders }).catch(() => {});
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
    mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${merchant.userId},${diner.userId});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${merchant.userId},${diner.userId});`);
  }
});
