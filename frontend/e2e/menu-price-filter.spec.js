import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";

test("学生按单价上限筛选真实菜单并核对购物车金额", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
  await page.goto("/user.html");

  const priceLimit = page.locator("#menu-max-price");
  const filteredResponsePromise = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === new URL(apiBase).origin
      && url.pathname.endsWith("/api/menu/daily")
      && url.searchParams.get("maxPriceCents") === "1500";
  });
  await priceLimit.fill("15");

  const filteredResponse = await filteredResponsePromise;
  expect(filteredResponse.ok()).toBeTruthy();
  const filteredMenu = await filteredResponse.json();
  expect(filteredMenu.code).toBe(0);
  const returnedDishIds = filteredMenu.data.items.map(item => Number(item.dishId));
  expect(returnedDishIds).toContain(1);
  expect(returnedDishIds).toContain(9);
  expect(returnedDishIds).not.toContain(2);
  expect(returnedDishIds).not.toContain(8);
  expect(returnedDishIds).not.toContain(3);

  const boundaryDish = page.locator("#dish-grid .dc").filter({ hasText: "香菇青菜豆腐饭" });
  await expect(boundaryDish).toBeVisible();
  await expect(page.locator("#dish-grid .dc").filter({ hasText: "回锅肉" })).toHaveCount(0);
  const affordableDish = page.locator("#dish-grid .dc").filter({ hasText: "麻婆豆腐" });
  await affordableDish.getByRole("button", { name: "添加麻婆豆腐" }).click();
  await affordableDish.getByRole("button", { name: "添加麻婆豆腐" }).click();
  await boundaryDish.getByRole("button", { name: "添加香菇青菜豆腐饭" }).click();

  const affordableCartLine = page.locator("#cart-items .cart-review-item").filter({ hasText: "麻婆豆腐 × 2" });
  await expect(affordableCartLine).toBeVisible();
  await expect(affordableCartLine.locator(".cp")).toHaveText("¥24.00");
  await expect(affordableCartLine.locator(".cart-review-price-breakdown")).toHaveText("¥12.00 × 2 = ¥24.00");
  const cartLine = page.locator("#cart-items .cart-review-item").filter({ hasText: "香菇青菜豆腐饭 × 1" });
  await expect(cartLine).toBeVisible();
  await expect(cartLine.locator(".cp")).toHaveText("¥15.00");
  await expect(page.locator("#cart-count")).toHaveText("3");
  await expect(page.locator("#cart-total")).toHaveText("39.00");
});
