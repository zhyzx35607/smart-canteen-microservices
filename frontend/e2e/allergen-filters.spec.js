import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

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
  const response = await request.post(`${apiBase}/api/user/auth/register`, {
    data: { phone, password, nickname }
  });
  const result = await response.json();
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

function menuResponse(page) {
  return page.waitForResponse(response => {
    if (!response.url().includes("/api/menu/daily?")) return false;
    const query = new URL(response.url()).searchParams;
    return query.get("excludedAllergens") === "花生"
      && query.get("includeUnknownAllergens") === "false";
  });
}

test("商家录入菜品后，学生可按过敏原筛选、查看配料并加购", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const dishName = `过敏原烟测菜品 ${Date.now()}`;
  const ingredients = "鸡肉、花生、辣椒、酱油（过敏原筛选烟测）";
  let merchant;
  let diner;
  let merchantContext;
  let dinerContext;
  let dishId;
  let dailyMenuId;
  let originalMenuHours;

  try {
    merchant = await register(request, "过敏原烟测商家");
    diner = await register(request, "过敏原烟测学生");
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);

    originalMenuHours = mysql(`SELECT CONCAT(TIME_FORMAT(sell_start,'%H:%i:%s'),'|',TIME_FORMAT(sell_end,'%H:%i:%s'))
      FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE()`);
    expect(originalMenuHours).toMatch(/^\d{2}:\d{2}:\d{2}\|\d{2}:\d{2}:\d{2}$/);
    dailyMenuId = Number(mysql(`SELECT id FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE()`));
    expect(dailyMenuId).toBeGreaterThan(0);
    mysql(`UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59' WHERE id=${dailyMenuId}`);

    merchantContext = await browser.newContext();
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();
    await merchantPage.locator('button[onclick="showDishForm()"]').click();
    await merchantPage.locator("#df-name").fill(dishName);
    await merchantPage.locator("#df-price").fill("1780");
    await merchantPage.locator("#df-merchant").selectOption("1");
    await merchantPage.locator("#df-ingredients").fill(ingredients);
    await merchantPage.locator('[data-common-allergen="花生"]').check();
    await merchantPage.locator("#df-allergen-info-provided").setChecked(true);

    const createResponse = merchantPage.waitForResponse(response =>
      response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
    );
    await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
      .click();
    const created = await (await createResponse).json();
    expect(created.code).toBe(0);
    dishId = Number(created.data.id);

    const linkCount = Number(mysql(`INSERT INTO canteen_menu.daily_menu_item
      (daily_menu_id,dish_id,stock_init,stock_left,availability_from,availability_until)
      VALUES (${dailyMenuId},${dishId},8,8,'00:00:00','23:59:59'); SELECT ROW_COUNT();`).split("\n").at(-1));
    expect(linkCount).toBe(1);

    const persisted = await (await request.get(`${apiBase}/api/menu/dishes/${dishId}`)).json();
    expect(persisted.code).toBe(0);
    expect(persisted.data).toMatchObject({ name: dishName, ingredients, allergens: "花生", allergenInfoProvided: true });

    dinerContext = await browser.newContext();
    const dinerPage = await dinerContext.newPage();
    await dinerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);

    const dishCard = dinerPage.locator("#dish-grid .dc").filter({ hasText: dishName });
    await expect(dishCard).toBeVisible();
    await dishCard.getByRole("button", { name: "营养与食材详情" }).click();
    const details = dinerPage.locator("#dish-detail-content");
    await expect(details).toContainText("商户声明含有：花生");
    await expect(details).toContainText(ingredients);
    await details.getByRole("button", { name: "完成" }).click();
    await dishCard.locator('.qa button[aria-label^="添加"]').click();
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);

    const filteredResponse = menuResponse(dinerPage);
    await dinerPage.locator('[data-allergen-filter="花生"]').check();
    const filtered = await (await filteredResponse).json();
    expect(filtered.code).toBe(0);
    expect(filtered.data.items.some(item => Number(item.dishId) === dishId)).toBe(false);
    await expect(dishCard).toHaveCount(0);
    await expect(dinerPage.locator("#cart-items")).toContainText(dishName);
  } finally {
    await merchantContext?.close().catch(() => {});
    await dinerContext?.close().catch(() => {});
    if (dishId) mysql(`DELETE FROM canteen_menu.daily_menu_item WHERE dish_id=${dishId}; DELETE FROM canteen_menu.dish WHERE id=${dishId};`);
    if (dailyMenuId && originalMenuHours) {
      const [sellStart, sellEnd] = originalMenuHours.split("|");
      mysql(`UPDATE canteen_menu.daily_menu SET sell_start='${sellStart}', sell_end='${sellEnd}' WHERE id=${dailyMenuId}`);
    }
    if (merchant || diner) {
      const userIds = [merchant?.userId, diner?.userId].filter(Boolean).join(",");
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
        DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});`);
    }
  }
});
