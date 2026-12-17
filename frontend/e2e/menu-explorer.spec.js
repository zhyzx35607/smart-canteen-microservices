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

async function enterDish(page, dish) {
  await page.locator('button[onclick="showDishForm()"]').click();
  await page.locator("#df-name").fill(dish.name);
  await page.locator("#df-price").fill(dish.price);
  await page.locator("#df-merchant").selectOption("1");
  await page.locator("#df-ingredients").fill(dish.ingredients);
  await page.locator("#df-allergens").fill(dish.allergens);
  if (dish.allergenInfoProvided) await page.locator("#df-allergen-info-provided").check();
  await page.locator("#df-dietary-tags").fill(dish.dietaryTags);
  await page.locator("#df-calories").fill(String(dish.nutrition.calories));
  await page.locator("#df-protein").fill(String(dish.nutrition.protein));
  await page.locator("#df-carbs").fill(String(dish.nutrition.carbs));
  await page.locator("#df-fat").fill(String(dish.nutrition.fat));

  const createResponse = page.waitForResponse(response =>
    response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
  );
  await page.locator('#dish-form-modal button[onclick="saveDish()"]').click();
  const created = await (await createResponse).json();
  expect(created.code).toBe(0);
  return Number(created.data.id);
}

async function expectNutrition(container, selector, nutrition, labelOverrides = {}) {
  const labels = { calories: "热量", protein: "蛋白质", carbs: "碳水化合物", fat: "脂肪", ...labelOverrides };
  for (const [key, label] of Object.entries(labels)) {
    const unit = key === "calories" ? "千卡" : "克";
    await expect(container.locator(selector).filter({ hasText: label }))
      .toContainText(`${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 }).format(nutrition[key])} ${unit}`);
  }
}

test("商家录入多道菜营养信息后，学生查看详情并核对购物车单项与整餐营养", async ({ page, request }) => {
  const runId = Date.now();
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Menu-${runId}`;
  const dishes = [
    {
      name: `鸡肉糙米 E2E ${runId}`,
      ingredients: "鸡肉,糙米,花生",
      allergens: "花生",
      allergenInfoProvided: true,
      dietaryTags: "高蛋白",
      price: "1780",
      nutrition: { calories: 420, protein: 32.5, carbs: 48.5, fat: 12.5 },
      quantity: 2
    },
    {
      name: `鱼肉藜麦 E2E ${runId}`,
      ingredients: "鱼肉,藜麦,菠菜",
      allergens: "",
      allergenInfoProvided: true,
      dietaryTags: "",
      price: "1320",
      nutrition: { calories: 315.5, protein: 21.3, carbs: 38.2, fat: 9.4 },
      quantity: 1
    }
  ];
  let userId;
  const dishIds = [];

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
    for (const dish of dishes) {
      const dishId = await enterDish(page, dish);
      dishIds.push(dishId);

      const persisted = await request.get(`${apiBase}/api/menu/dishes/${dishId}`);
      const persistedBody = await persisted.json();
      expect(persistedBody.code).toBe(0);
      expect(persistedBody.data).toMatchObject({
        name: dish.name,
        merchantId: 1,
        allergens: dish.allergens,
        allergenInfoProvided: dish.allergenInfoProvided,
        caloriesKcal: dish.nutrition.calories,
        proteinGrams: dish.nutrition.protein,
        carbsGrams: dish.nutrition.carbs,
        fatGrams: dish.nutrition.fat
      });

      const linked = Number(mysql(`
        INSERT INTO canteen_menu.daily_menu_item (daily_menu_id, dish_id, stock_init, stock_left)
        SELECT id, ${dishId}, 8, 8 FROM canteen_menu.daily_menu
        WHERE merchant_id=1 AND biz_date=CURDATE();
        SELECT ROW_COUNT();
      `).split("\n").at(-1));
      expect(linked).toBeGreaterThan(0);
    }

    await page.goto("/user.html");
    await page.locator("#dish-search").fill(dishes[0].name);
    const peanutDishCard = page.locator("#dish-grid .dc").filter({ hasText: dishes[0].name });
    await expect(peanutDishCard).toBeVisible();
    await page.locator('[data-allergen-filter="花生"]').check();
    await expect(peanutDishCard).toHaveCount(0);
    await page.locator('[data-allergen-filter="花生"]').uncheck();
    await expect(peanutDishCard).toBeVisible();

    await page.locator("#menu-max-price").fill("15");
    await expect(peanutDishCard).toHaveCount(0);
    await page.locator("#dish-search").fill("");
    const expensiveDishCard = page.locator("#dish-grid .dc").filter({ hasText: dishes[0].name });
    const affordableDishCard = page.locator("#dish-grid .dc").filter({ hasText: dishes[1].name });
    await expect(expensiveDishCard).toHaveCount(0);
    await expect(affordableDishCard).toBeVisible();
    await page.locator("#menu-max-price").fill("");
    await expect(expensiveDishCard).toBeVisible();

    const details = page.locator("#dish-detail-content");
    for (const dish of dishes) {
      await page.locator("#dish-search").fill(dish.name);
      const dishCard = page.locator("#dish-grid .dc").filter({ hasText: dish.name });
      await expect(dishCard).toBeVisible();
      await dishCard.getByRole("button", { name: "营养与食材详情" }).click();
      await expect(details).toContainText(dish.ingredients.replaceAll(",", "、"));
      await expectNutrition(details, ".dish-fact", dish.nutrition);
      if (dish.allergens) {
        await expect(details).toContainText(`商户声明含有：${dish.allergens}`);
      } else {
        await expect(details).toContainText("商户已声明未标注过敏原");
      }
      await details.getByRole("button", { name: "关闭菜品详情" }).click();

      const addDish = dishCard.getByRole("button", { name: `添加${dish.name}` });
      for (let count = 0; count < dish.quantity; count += 1) await addDish.click();
    }

    await expect(page.locator("#cart-count")).toHaveText("3");
    const cartItems = page.locator("#cart-items .cart-review-item");
    for (const dish of dishes) {
      const item = cartItems.filter({ hasText: `${dish.name} × ${dish.quantity}` });
      await expect(item).toBeVisible();
      await expect(item.locator(".cart-review-price-breakdown")).toHaveText(
        `¥${(Number(dish.price) / 100).toFixed(2)} × ${dish.quantity} = ¥${(Number(dish.price) * dish.quantity / 100).toFixed(2)}`
      );
      const contribution = Object.fromEntries(
        Object.entries(dish.nutrition).map(([key, value]) => [key, value * dish.quantity])
      );
      await expectNutrition(item, ".cart-review-nutrition", contribution, { carbs: "碳水" });
    }
    await expect(page.locator("#cart-total")).toHaveText("48.80");

    const mealNutrition = page.locator("#cart-nutrition");
    await expect(mealNutrition).toBeVisible();
    await expect(mealNutrition).toContainText("整餐营养合计");
    await expectNutrition(mealNutrition, ".cart-nutrition-total", {
      calories: 1155.5,
      protein: 86.3,
      carbs: 135.2,
      fat: 34.4
    }, { carbs: "碳水" });
  } finally {
    const ids = dishIds.filter(Number.isInteger);
    const cleanup = [
      ids.length && `DELETE FROM canteen_menu.daily_menu_item WHERE dish_id IN (${ids.join(",")}); DELETE FROM canteen_menu.dish WHERE id IN (${ids.join(",")});`,
      userId && "DELETE FROM canteen_user.refresh_token WHERE user_id=" + Number(userId)
        + "; DELETE FROM canteen_user.`user` WHERE id=" + Number(userId) + ";"
    ].filter(Boolean).join("\n");
    if (cleanup) mysql(cleanup);
  }
});
