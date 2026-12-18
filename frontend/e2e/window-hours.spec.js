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

test("提交前强制检查会拦截旧菜单尚未同步的暂停状态并保留购物车", async ({ page }) => {
  let paused = false;
  let hoursRequests = 0;
  let postedOrders = 0;
  await page.addInitScript(() => {
    localStorage.setItem("canteen-demo-mode", "off");
    localStorage.setItem("_tk", "window-hours-test-token");
  });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let data = [];
    if (path === "/api/user/users/me") {
      data = { id: 101, role: "user", nickname: "营业状态测试学生" };
    } else if (path === "/api/menu/daily") {
      data = {
        merchantId: 1,
        acceptingOrders: true,
        orderabilityStatus: "OPEN",
        orderabilityMessage: "当前可下单",
        nextMealAt: null,
        items: [{ dishId: 11, dishName: "测试套餐", priceCents: 1800, available: true, stockLeft: 10 }]
      };
    } else if (path === "/api/menu/merchants/1/window-hours") {
      hoursRequests++;
      data = {
        status: paused ? "PAUSED" : "OPEN",
        acceptingOrders: !paused,
        todayPeriods: [{ startTime: "00:00", endTime: "23:59" }],
        pauseReason: paused ? "设备维护" : null
      };
    } else if (path === "/api/order/orders/pickup-windows") {
      data = { slots: [{ start: "11:00", end: "11:15", remaining: 10 }] };
    } else if (path === "/api/order/orders" && route.request().method() === "POST") {
      postedOrders++;
      await route.fulfill({ json: { code: 409, message: "暂停时不应发送订单请求" } });
      return;
    }
    await route.fulfill({ json: { code: 0, data } });
  });

  await page.goto("/user.html");
  await expect(page.locator("#window-hours-banner")).toContainText("当前可下单 · 营业中");
  await expect(page.locator("#window-hours-detail")).toContainText("00:00–23:59");
  await page.getByRole("button", { name: "添加测试套餐", exact: true }).click();
  await page.locator("#pickup-window").selectOption("11:00-11:15");
  await expect(page.locator("#checkout")).toBeEnabled();

  const checksBeforeSubmit = hoursRequests;
  paused = true;
  await page.locator("#checkout").click();
  await expect(page.locator("#toast-container")).toContainText("窗口当前暂不能接单，购物车内容已保留");
  expect(hoursRequests).toBeGreaterThan(checksBeforeSubmit);
  expect(postedOrders).toBe(0);
  await expect(page.locator("#cart-items")).toContainText("测试套餐 × 1");
  await expect(page.locator("#pickup-window")).toHaveValue("11:00-11:15");
});

test("菜单营业状态不可用时明确提示并禁止使用旧的可营业状态", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("canteen-demo-mode", "off");
    localStorage.setItem("_tk", "window-hours-test-token");
  });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let data = [];
    if (path === "/api/user/users/me") {
      data = { id: 101, role: "user", nickname: "营业状态测试学生" };
    } else if (path === "/api/menu/daily") {
      data = {
        merchantId: 1,
        acceptingOrders: false,
        orderabilityStatus: "UNAVAILABLE",
        orderabilityMessage: "营业状态暂不可用",
        nextMealAt: null,
        items: [{ dishId: 11, dishName: "测试套餐", priceCents: 1800, available: true, stockLeft: 10 }]
      };
    } else if (path === "/api/menu/merchants/1/window-hours") {
      data = {
        status: "OPEN",
        acceptingOrders: true,
        todayPeriods: [{ startTime: "00:00", endTime: "23:59" }]
      };
    } else if (path === "/api/order/orders/pickup-windows") {
      data = { slots: [{ start: "11:00", end: "11:15", remaining: 10 }] };
    }
    await route.fulfill({ json: { code: 0, data } });
  });

  await page.goto("/user.html");
  await expect(page.locator("#window-hours-banner")).toContainText("营业状态暂不可用");
  await page.getByRole("button", { name: "添加测试套餐", exact: true }).click();
  await page.locator("#pickup-window").selectOption("11:00-11:15");
  await expect(page.locator("#checkout")).toBeDisabled();
  await expect(page.locator("#window-hours-cart-notice")).toContainText("营业状态暂不可用");
});

test("窗口营业时间与临时暂停及时同步到学生菜单和购物车", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const merchant = await register(request, "窗口营业时间验收商家");
  const diner = await register(request, "窗口营业时间验收学生");
  let merchantHeaders;
  let dinerHeaders;
  let originalConfig;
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

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("当前可下单 · 营业中", { timeout: 40_000 });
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
    expect(rejected.message).toContain("商家暂时停止接单");

    console.log("暂停后购物车仍保留且学生端和服务端均无法接收新订单");

    const resumed = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/merchants/1/window-hours") && response.request().method() === "PUT"
    );
    await merchantPage.locator("#window-hours-resume-button").click();
    expect((await (await resumed).json()).code).toBe(0);

    await expect(dinerPage.locator("#window-hours-banner")).toContainText("当前可下单 · 营业中", { timeout: 40_000 });
    await expect(dinerPage.locator("#window-hours-cart-notice")).toBeHidden();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);
    await expect(dinerPage.locator("#checkout")).toBeEnabled();
    console.log("商家恢复接单后，学生端轮询已更新状态并允许提交");
  } finally {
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
