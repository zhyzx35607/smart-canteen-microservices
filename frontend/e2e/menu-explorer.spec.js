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

test("商家录入营养信息后，学生查看菜品详情并核对购物车整餐营养合计", async ({ page, request }) => {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Menu-${Date.now()}`;
  const dishName = `Allergen E2E ${Date.now()}`;
  let userId;
  let dishId;

  try {
    const registration = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone, password, nickname: "Menu E2E" }
    });
    const registrationBody = await registration.json();
    expect(registrationBody.code).toBe(0);
    userId = registrationBody.data.userId;
    mysql("UPDATE canteen_user.`user` SET role='merchant', merchant_id=1 WHERE id=" + Number(userId));

    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/merchant.html");
    await page.locator("#btn-login-out").click();
    await page.locator("#l-phone").fill(phone);
    await page.locator("#l-pass").fill(password);
    await page.locator("#login-form button").click();
    await expect(page.locator("#login-modal")).toHaveClass(/hidden/);

    await page.locator('[data-tab="dishes-admin"]').click();
    await page.locator('button[onclick="showDishForm()"]').click();
    await page.locator("#df-name").fill(dishName);
    await page.locator("#df-price").fill("1780");
    await page.locator("#df-merchant").selectOption("1");
    await page.locator("#df-ingredients").fill("鸡肉,糙米,花生");
    await page.locator("#df-allergens").fill("花生");
    await page.locator("#df-dietary-tags").fill("高蛋白");
    await page.locator("#df-calories").fill("420");
    await page.locator("#df-protein").fill("32");
    await page.locator("#df-carbs").fill("48");
    await page.locator("#df-fat").fill("12");
    const createResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
    );
    await page.locator('#dish-form-modal button[onclick="saveDish()"]').click();
    const created = await (await createResponse).json();
    expect(created.code).toBe(0);
    dishId = Number(created.data.id);

    const persisted = await request.get(`${apiBase}/api/menu/dishes/${dishId}`);
    const persistedBody = await persisted.json();
    expect(persistedBody.code).toBe(0);
    expect(persistedBody.data).toMatchObject({
      name: dishName, merchantId: 1, allergens: "花生", caloriesKcal: 420,
      proteinGrams: 32, carbsGrams: 48, fatGrams: 12
    });

    // Daily menus are published once per merchant and date; attach this test dish to the seeded local menu.
    const linked = Number(mysql(`
      INSERT INTO canteen_menu.daily_menu_item (daily_menu_id, dish_id, stock_init, stock_left)
      SELECT id, ${dishId}, 8, 8 FROM canteen_menu.daily_menu
      WHERE merchant_id=1 AND biz_date=CURDATE();
      SELECT ROW_COUNT();
    `).split("\n").at(-1));
    expect(linked).toBeGreaterThan(0);

    await page.goto("/user.html");
    await page.locator("#dish-search").fill(dishName);
    const dishCard = page.locator("#dish-grid .dc").filter({ hasText: dishName });
    await expect(dishCard).toBeVisible();
    await page.locator('[data-allergen-filter="花生"]').check();
    await expect(dishCard).toHaveCount(0);
    await page.locator('[data-allergen-filter="花生"]').uncheck();
    await expect(dishCard).toBeVisible();
    await dishCard.getByRole("button", { name: "营养与食材详情" }).click();

    const details = page.locator("#dish-detail-content");
    await expect(details).toContainText("过敏原警示 · 含花生");
    await expect(details.locator(".dish-fact").filter({ hasText: "热量" })).toContainText("420 千卡");
    await expect(details.locator(".dish-fact").filter({ hasText: "蛋白质" })).toContainText("32 克");
    await expect(details.locator(".dish-fact").filter({ hasText: "碳水化合物" })).toContainText("48 克");
    await expect(details.locator(".dish-fact").filter({ hasText: "脂肪" })).toContainText("12 克");
    await expect(details).toContainText("鸡肉、糙米、花生");

    await details.getByRole("button", { name: "关闭菜品详情" }).click();
    const addDish = dishCard.getByRole("button", { name: `添加${dishName}` });
    await addDish.click();
    await addDish.click();

    await expect(page.locator("#cart-count")).toHaveText("2");
    const cartItem = page.locator("#cart-items .cart-review-item");
    await expect(cartItem).toContainText(`${dishName} × 2`);
    await expect(cartItem.locator(".cart-review-nutrition")).toContainText("热量 840 千卡");
    await expect(cartItem.locator(".cart-review-nutrition")).toContainText("蛋白质 64 克");
    await expect(cartItem.locator(".cart-review-nutrition")).toContainText("脂肪 24 克");
    await expect(cartItem.locator(".cart-review-nutrition")).toContainText("碳水 96 克");

    const mealNutrition = page.locator("#cart-nutrition");
    await expect(mealNutrition).toBeVisible();
    await expect(mealNutrition).toContainText("整餐营养合计");
    await expect(mealNutrition.locator(".cart-nutrition-total").filter({ hasText: "热量" })).toContainText("840 千卡");
    await expect(mealNutrition.locator(".cart-nutrition-total").filter({ hasText: "蛋白质" })).toContainText("64 克");
    await expect(mealNutrition.locator(".cart-nutrition-total").filter({ hasText: "脂肪" })).toContainText("24 克");
    await expect(mealNutrition.locator(".cart-nutrition-total").filter({ hasText: "碳水" })).toContainText("96 克");
  } finally {
    const cleanup = [
      dishId && `DELETE FROM canteen_menu.daily_menu_item WHERE dish_id=${dishId}; DELETE FROM canteen_menu.dish WHERE id=${dishId};`,
      userId && "DELETE FROM canteen_user.refresh_token WHERE user_id=" + Number(userId)
        + "; DELETE FROM canteen_user.`user` WHERE id=" + Number(userId) + ";"
    ].filter(Boolean).join("\n");
    if (cleanup) mysql(cleanup);
  }
});
