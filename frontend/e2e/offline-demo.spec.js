import { expect, test } from "@playwright/test";

test("开启离线演示后从首页到用户下单不访问后端且不报接口错误", async ({ page }) => {
  const backendRequests = [];
  const browserErrors = [];
  const serverErrors = [];
  page.on("request", request => {
    if (request.url().startsWith("http://localhost:8080/")) backendRequests.push(request.url());
  });
  page.on("response", response => {
    if (response.status() >= 500) serverErrors.push(`${response.status()} ${response.url()}`);
  });
  page.on("console", message => {
    if (message.type() === "error") browserErrors.push(`console.error: ${message.text()}`);
  });
  page.on("pageerror", error => browserErrors.push(`pageerror: ${error.message}`));

  await page.goto("/");
  await page.getByRole("button", { name: "开启离线演示" }).click();
  await expect(page.getByRole("button", { name: "退出离线演示" })).toBeVisible();
  await page.getByRole("link", { name: /用户端/ }).click();

  const dish = page.locator("article.dc").filter({ hasText: "晨星椒香鸡饭" });
  await expect(dish).toBeVisible();
  await dish.getByRole("button", { name: "添加晨星椒香鸡饭" }).click();
  await expect(page.locator("#cart-count")).toHaveText("1");
  await page.locator("#checkout").click();
  await expect(page.locator("#order-confirmation")).toContainText("预约已确认");
  await expect(page.locator("body")).not.toContainText("演示接口不可用");
  expect(backendRequests).toEqual([]);
  expect(browserErrors).toEqual([]);
  expect(serverErrors).toEqual([]);
});
