import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const sample = JSON.parse(readFileSync(new URL("../../dietary-menu/示例菜单.json", import.meta.url), "utf8"));
const peanutDish = sample.find(dish => dish.dishId === 8);
const availableDishId = 1;

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("请通过 MYSQL_PASSWORD 环境变量提供本地数据库密码。");
  return execFileSync("docker", ["exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"], {
    encoding: "utf8", input: sql, env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Allergen-${String(Date.now()).slice(-10)}`;
  const result = await (await request.post(`${apiBase}/api/user/auth/register`, {
    data: { phone, password, nickname }
  })).json();
  expect(result.code).toBe(0);
  return { phone, password, userId: Number(result.data.userId) };
}

async function login(page, account) {
  await page.locator("#btn-login-out").click();
  await page.locator("#l-phone").fill(account.phone);
  await page.locator("#l-pass").fill(account.password);
  await page.locator("#login-form button").click();
  await expect(page.locator("#login-modal")).toHaveClass(/hidden/);
}

function auth(token) { return { Authorization: `Bearer ${token}` }; }

function filteredMenuResponse(page) {
  return page.waitForResponse(response => {
    if (!response.url().includes("/api/menu/daily?")) return false;
    const query = new URL(response.url()).searchParams;
    return query.get("excludedAllergens") === "花生"
      && query.get("includeUnknownAllergens") === "false";
  });
}

test("商家维护配料与花生声明，学生按过敏原筛选并查看详情", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const merchant = await register(request, "过敏原烟测商家");
  const diner = await register(request, "过敏原烟测学生");
  let merchantContext;
  let dinerContext;
  let merchantToken;
  let originalInventory;
  let originalOnShelf;
  let currentSoldOut = false;
  let currentOnShelf;

  try {
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId};
      UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59'
        WHERE merchant_id=1 AND biz_date=CURDATE();
      UPDATE canteen_menu.daily_menu_item SET availability_from='00:00:00', availability_until='23:59:59'
        WHERE daily_menu_id=(SELECT id FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE());`);

    const loginResult = await (await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchant.phone, password: merchant.password, loginType: "password" }
    })).json();
    expect(loginResult.code).toBe(0);
    merchantToken = loginResult.data.accessToken;

    merchantContext = await browser.newContext();
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();

    const dishCard = merchantPage.locator("#dish-admin-list .oc").filter({ hasText: peanutDish.name });
    await expect(dishCard).toBeVisible({ timeout: 30_000 });
    await dishCard.getByRole("button", { name: "编辑" }).click();
    await merchantPage.locator("#df-ingredients").fill("鸡肉、花生、辣椒、酱油（过敏原筛选烟测）");
    for (const option of await merchantPage.locator("[data-common-allergen]").all()) {
      if (await option.isChecked()) await option.uncheck();
    }
    await merchantPage.locator('[data-common-allergen="花生"]').check();
    await merchantPage.locator("#df-allergens").fill("");
    await merchantPage.locator("#df-allergen-info-provided").setChecked(true);
    const saveResponse = merchantPage.waitForResponse(response =>
      response.url().endsWith(`/api/menu/dishes/${peanutDish.dishId}`) && response.request().method() === "PUT"
    );
    await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
      .click();
    expect((await (await saveResponse).json()).code).toBe(0);

    const dishResult = await (await request.get(`${apiBase}/api/menu/daily?merchantId=1`)).json();
    const savedDish = dishResult.data.items.find(item => Number(item.dishId) === peanutDish.dishId);
    expect(savedDish).toMatchObject({
      ingredients: "鸡肉、花生、辣椒、酱油（过敏原筛选烟测）",
      allergens: "花生",
      allergenInfoProvided: true
    });

    const originalDishResult = await (await request.get(`${apiBase}/api/menu/dishes/${availableDishId}`)).json();
    originalOnShelf = Number(originalDishResult.data.onShelf);
    currentOnShelf = originalOnShelf;
    const inventoryResult = await (await request.get(`${apiBase}/api/menu/inventory/${availableDishId}`)).json();
    expect(inventoryResult.code).toBe(0);
    originalInventory = inventoryResult.data;
    if (currentOnShelf !== 1) {
      const response = await request.put(`${apiBase}/api/menu/dishes/${availableDishId}/on-shelf`, { headers: auth(merchantToken) });
      expect((await response.json()).code).toBe(0);
      currentOnShelf = 1;
    }
    const quantity = await request.put(`${apiBase}/api/menu/inventory/${availableDishId}/quantity`, {
      headers: auth(merchantToken), data: { stockLeft: 10, reason: "过敏原筛选烟测准备库存" }
    });
    expect((await quantity.json()).code).toBe(0);
    const available = await request.put(`${apiBase}/api/menu/inventory/${availableDishId}/sold-out`, {
      headers: auth(merchantToken), data: { soldOut: false, reason: "过敏原筛选烟测准备售卖" }
    });
    expect((await available.json()).code).toBe(0);

    dinerContext = await browser.newContext();
    const dinerPage = await dinerContext.newPage();
    await dinerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);
    const matchingCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: peanutDish.name });
    await expect(matchingCard).toBeVisible();
    await matchingCard.locator(".detail-action").click();
    await expect(dinerPage.locator("#dish-detail-content")).toContainText("商户声明含有：花生");
    await expect(dinerPage.locator("#dish-detail-content")).toContainText("鸡肉、花生、辣椒、酱油（过敏原筛选烟测）");
    await dinerPage.locator("#dish-detail-content .detail-action").click();

    let filteredRequest = filteredMenuResponse(dinerPage);
    await dinerPage.locator('[data-allergen-filter="花生"]').check();
    let filteredMenu = await (await filteredRequest).json();
    expect(filteredMenu.code).toBe(0);
    expect(filteredMenu.data.items.some(item => Number(item.dishId) === peanutDish.dishId)).toBe(false);
    expect(filteredMenu.data.items.some(item => Number(item.dishId) === availableDishId)).toBe(true);
    await expect(matchingCard).toHaveCount(0);
    const availableCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: "麻婆豆腐" });
    await expect(availableCard).toBeVisible();

    const soldOut = await request.put(`${apiBase}/api/menu/inventory/${availableDishId}/sold-out`, {
      headers: auth(merchantToken), data: { soldOut: true, reason: "过敏原筛选烟测验证售罄" }
    });
    expect((await soldOut.json()).code).toBe(0);
    currentSoldOut = true;
    filteredRequest = filteredMenuResponse(dinerPage);
    await dinerPage.reload();
    filteredMenu = await (await filteredRequest).json();
    expect(filteredMenu.data.items.some(item => Number(item.dishId) === availableDishId)).toBe(false);
    await expect(availableCard).toHaveCount(0);

    const restoreAvailable = await request.put(`${apiBase}/api/menu/inventory/${availableDishId}/sold-out`, {
      headers: auth(merchantToken), data: { soldOut: false, reason: "过敏原筛选烟测继续验证" }
    });
    expect((await restoreAvailable.json()).code).toBe(0);
    currentSoldOut = false;
    const offShelf = await request.put(`${apiBase}/api/menu/dishes/${availableDishId}/on-shelf`, { headers: auth(merchantToken) });
    expect((await offShelf.json()).code).toBe(0);
    currentOnShelf = 0;
    filteredRequest = filteredMenuResponse(dinerPage);
    await dinerPage.reload();
    filteredMenu = await (await filteredRequest).json();
    expect(filteredMenu.data.items.some(item => Number(item.dishId) === availableDishId)).toBe(false);
    await expect(availableCard).toHaveCount(0);

    const backOnShelf = await request.put(`${apiBase}/api/menu/dishes/${availableDishId}/on-shelf`, { headers: auth(merchantToken) });
    expect((await backOnShelf.json()).code).toBe(0);
    currentOnShelf = 1;
    filteredRequest = filteredMenuResponse(dinerPage);
    await dinerPage.reload();
    filteredMenu = await (await filteredRequest).json();
    expect(filteredMenu.data.items.some(item => Number(item.dishId) === availableDishId)).toBe(true);
    await availableCard.locator('.qa button[aria-label^="添加"]').click();
    await expect(dinerPage.locator("#cart-items")).toContainText("麻婆豆腐");
  } finally {
    await merchantContext?.close().catch(() => {});
    await dinerContext?.close().catch(() => {});
    if (merchantToken && originalInventory) {
      if (currentOnShelf !== originalOnShelf) {
        await request.put(`${apiBase}/api/menu/dishes/${availableDishId}/on-shelf`, { headers: auth(merchantToken) }).catch(() => {});
      }
      await request.put(`${apiBase}/api/menu/inventory/${availableDishId}/quantity`, {
        headers: auth(merchantToken), data: { stockLeft: Number(originalInventory.stockLeft), reason: "过敏原筛选烟测恢复原库存" }
      }).catch(() => {});
      await request.put(`${apiBase}/api/menu/inventory/${availableDishId}/sold-out`, {
        headers: auth(merchantToken), data: { soldOut: Boolean(originalInventory.soldOut), reason: "过敏原筛选烟测恢复售卖状态" }
      }).catch(() => {});
    }
    if (merchant && diner) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${merchant.userId},${diner.userId});
        DELETE FROM canteen_user.\`user\` WHERE id IN (${merchant.userId},${diner.userId});`);
    }
  }
});
