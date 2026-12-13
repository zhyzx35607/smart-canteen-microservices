import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

async function dataOf(pending) {
  const response = await pending;
  const result = await response.json();
  expect(response.ok(), `${response.status()} ${response.url()}: ${result.message}`).toBe(true);
  expect(result.code, result.message).toBe(0);
  return result.data;
}

test("真实服务验证订单历史日期与状态筛选、查看详情和清除条件", async ({ page, request }) => {
  const { E2E_API_BASE_URL: base, MYSQL_CONTAINER: container, MYSQL_PASSWORD } = process.env;
  if (!base || !container?.startsWith("dietary-menu-smoke-") || !MYSQL_PASSWORD) {
    throw new Error("请通过 scripts/smoke-order-history-filters.sh 使用隔离的 MySQL 环境");
  }
  const phone = `138${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `History-${String(Date.now()).slice(-10)}`;
  const account = await dataOf(request.post(`${base}/api/user/auth/register`, {
    data: { phone, password, nickname: "订单筛选顾客" }
  }));
  const headers = { Authorization: `Bearer ${account.accessToken}` };
  const orders = `${base}/api/order/orders`;
  const menu = await dataOf(request.get(`${base}/api/menu/daily?merchantId=1`));
  const windows = await dataOf(request.get(`${orders}/pickup-windows?merchantId=1`));
  const dish = menu.items.find(item => item.available && Number(item.stockLeft) >= 3);
  const slot = windows.slots.find(item => Number(item.remaining) >= 3);
  expect(dish, "需要库存充足的在售菜品").toBeTruthy();
  expect(slot, "需要至少三个可预约名额").toBeTruthy();

  async function placeOrder(key) {
    const order = await dataOf(request.post(orders, {
      headers: { ...headers, "Idempotency-Key": `history-${phone}-${key}` },
      data: { merchantId: 1, pickupWindow: slot.value, items: [{ dishId: Number(dish.dishId), quantity: 1 }] }
    }));
    expect(order.status).toBe("CREATED");
    return Number(order.id);
  }

  const previous = await placeOrder(1);
  const cancelled = await placeOrder(2);
  const pending = await placeOrder(3);
  for (const id of [previous, cancelled]) {
    const order = await dataOf(request.put(`${orders}/${id}/cancel`, { headers }));
    expect(order.status).toBe("CANCELLED");
  }
  const [yesterday, today] = execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", container, "mysql", "-uroot", "-N", "-B", "canteen_order"
  ], {
    encoding: "utf8",
    env: { ...process.env, MYSQL_PWD: MYSQL_PASSWORD },
    input: `
      SET @day = (SELECT DATE(placed_at) FROM orders WHERE id = ${pending});
      UPDATE orders SET placed_at = CASE id
        WHEN ${previous} THEN TIMESTAMP(DATE_SUB(@day, INTERVAL 1 DAY), '23:59:59')
        WHEN ${cancelled} THEN TIMESTAMP(@day, '00:00:00')
        ELSE placed_at END
        WHERE user_id = ${Number(account.userId)} AND id IN (${previous}, ${cancelled});
      SELECT DATE_SUB(@day, INTERVAL 1 DAY), @day;
    `
  }).trim().split("\t");

  const errors = [];
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("response", response => {
    if (response.status() >= 500) errors.push(`HTTP ${response.status()}: ${response.url()}`);
  });
  await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
  await page.goto("/user.html");
  await page.locator("#btn-login-out").click();
  await page.locator("#l-phone").fill(phone);
  await page.locator("#l-pass").fill(password);
  await page.locator("#login-form button").click();
  await expect(page.locator("#login-modal")).toBeHidden();
  await page.locator('[data-tab="orders"]').click();

  const tab = page.locator("#tab-orders");
  const start = tab.locator("#order-start-date");
  const end = tab.locator("#order-end-date");
  const status = tab.locator("#order-status");
  const rows = tab.locator("#order-list .oc");
  async function expectOrders(...ids) {
    await expect(rows).toHaveCount(ids.length);
    for (const id of ids) await expect(rows.getByText(`#${id}`, { exact: true })).toBeVisible();
  }
  async function filter(value, from = "", to = "") {
    await start.fill(from);
    await end.fill(to);
    await status.selectOption(value);
    await tab.locator("#order-filter-apply").click();
  }

  await expectOrders(previous, cancelled, pending);
  await filter("ACTIVE");
  await expectOrders(pending);
  await expect(rows.locator(".os")).toHaveText("待支付");
  await filter("CLOSED");
  await expectOrders(previous, cancelled);
  await filter("ALL", "", yesterday);
  await expectOrders(previous);
  await filter("ALL", today);
  await expectOrders(cancelled, pending);
  await filter("CANCELLED", today, today);
  await expectOrders(cancelled);
  await filter("CREATED", today, today);
  await expectOrders(pending);

  await filter("CANCELLED", today, today);
  await rows.getByText("查看详情").click();
  const detail = page.locator("dialog#order-detail");
  await expect(detail).toBeVisible();
  await expect(detail).toContainText(`#${cancelled}`);
  await expect(detail).toContainText(dish.dishName);
  await expect(detail).toContainText("已取消");
  await detail.locator("#order-detail-close").click();
  await expect(detail).toBeHidden();
  await expect(start).toHaveValue(today);
  await expect(end).toHaveValue(today);
  await expect(status).toHaveValue("CANCELLED");
  await expectOrders(cancelled);

  await filter("CREATED", yesterday, yesterday);
  await expectOrders();
  await expect(tab.getByText("暂无匹配的订单")).toBeVisible();
  await tab.locator("#order-filter-clear").click();
  await expect(start).toHaveValue("");
  await expect(end).toHaveValue("");
  await expect(status).toHaveValue("ALL");
  await expectOrders(previous, cancelled, pending);
  expect(errors).toEqual([]);
});
