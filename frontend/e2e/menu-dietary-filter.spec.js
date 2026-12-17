import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("请通过 MYSQL_PASSWORD 环境变量提供本地数据库密码。");
  return execFileSync("docker", ["exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"], {
    encoding: "utf8", input: `SET time_zone = '+08:00';\n${sql}`, env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Menu-${String(Date.now()).slice(-10)}`;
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

function menuResponse(page, { dietaryTags, excludedAllergens, maxSpiceLevel = null }) {
  return page.waitForResponse(response => {
    if (!response.url().includes("/api/menu/daily?")) return false;
    const query = new URL(response.url()).searchParams;
    return query.get("dietaryTags") === dietaryTags
      && query.get("excludedAllergens") === excludedAllergens
      && query.get("maxSpiceLevel") === maxSpiceLevel
      && query.get("includeUnknownAllergens") === "false";
  });
}

test("顾客菜单组合筛选素食、辣度和过敏原", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const run = Date.now();
  const dishes = [
    { key: "target", name: `组合筛选烟测素食微辣菜 ${run}`, dietaryTags: "vegetarian", allergens: "", spiceLevel: 2 },
    { key: "spicy", name: `组合筛选烟测素食重辣菜 ${run}`, dietaryTags: "vegetarian", allergens: "", spiceLevel: 3 },
    { key: "meat", name: `组合筛选烟测肉菜 ${run}`, dietaryTags: "", allergens: "", spiceLevel: 0 },
    { key: "peanut", name: `组合筛选烟测花生素食菜 ${run}`, dietaryTags: "vegetarian", allergens: "花生", spiceLevel: 0 }
  ];
  let merchant;
  let diner;
  let merchantContext;
  let dinerContext;
  let dailyMenuId;
  let createdDailyMenu = false;
  let originalMenuHours;
  let originalWindowHours;
  let merchantHeaders;

  try {
    merchant = await register(request, "组合筛选烟测商家");
    diner = await register(request, "组合筛选烟测顾客");
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);
    const loginResponse = await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchant.phone, password: merchant.password, loginType: "password" }
    });
    const loginResult = await loginResponse.json();
    expect(loginResult.code).toBe(0);
    merchantHeaders = { Authorization: `Bearer ${loginResult.data.accessToken}` };

    const windowHours = await (await request.get(
      `${apiBase}/api/menu/merchants/1/window-hours`, { headers: merchantHeaders }
    )).json();
    expect(windowHours.code).toBe(0);
    originalWindowHours = windowHours.data;
    const opened = await (await request.put(`${apiBase}/api/menu/merchants/1/window-hours`, {
      headers: merchantHeaders,
      data: {
        weeklyPeriods: Array.from({ length: 7 }, (_, index) => ({
          dayOfWeek: index + 1, openTime: "00:00", closeTime: "23:59"
        })),
        paused: false,
        resumeAt: null,
        pauseReason: null
      }
    })).json();
    expect(opened.code).toBe(0);

    const existingMenu = mysql(`SELECT CONCAT(id,'|',TIME_FORMAT(sell_start,'%H:%i:%s'),'|',TIME_FORMAT(sell_end,'%H:%i:%s'))
      FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE()`);
    if (existingMenu) {
      const [id, sellStart, sellEnd] = existingMenu.split("|");
      dailyMenuId = Number(id);
      originalMenuHours = `${sellStart}|${sellEnd}`;
    } else {
      dailyMenuId = Number(mysql(`INSERT INTO canteen_menu.daily_menu
        (merchant_id,biz_date,sell_start,sell_end) VALUES (1,CURDATE(),'00:00:00','23:59:59');
        SELECT LAST_INSERT_ID();`));
      createdDailyMenu = true;
    }
    mysql(`UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59' WHERE id=${dailyMenuId}`);

    merchantContext = await browser.newContext();
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();

    for (const dish of dishes) {
      await merchantPage.locator('button[onclick="showDishForm()"]')
        .click();
      await merchantPage.locator("#df-name").fill(dish.name);
      await merchantPage.locator("#df-price").fill("1780");
      await merchantPage.locator("#df-merchant").selectOption("1");
      await merchantPage.locator("#df-ingredients").fill("烟测食材说明");
      await merchantPage.locator("#df-dietary-tags").fill(dish.dietaryTags);
      await merchantPage.locator("#df-allergens").fill(dish.allergens);
      await merchantPage.locator("#df-allergen-info-provided").check();
      await merchantPage.locator("#df-spice-level").selectOption(String(dish.spiceLevel));

      const createResponse = merchantPage.waitForResponse(response =>
        response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
      );
      await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
        .click();
      const created = await (await createResponse).json();
      expect(created.code).toBe(0);
      dish.id = Number(created.data.id);

      const linkCount = Number(mysql(`INSERT INTO canteen_menu.daily_menu_item
        (daily_menu_id,dish_id,stock_init,stock_left,availability_from,availability_until)
        VALUES (${dailyMenuId},${dish.id},8,8,'00:00:00','23:59:59'); SELECT ROW_COUNT();`).split("\n").at(-1));
      expect(linkCount).toBe(1);

      const persisted = await (await request.get(`${apiBase}/api/menu/dishes/${dish.id}`)).json();
      expect(persisted.code).toBe(0);
      expect(persisted.data).toMatchObject({
        name: dish.name,
        dietaryTags: dish.dietaryTags,
        allergens: dish.allergens,
        spiceLevel: dish.spiceLevel
      });
    }

    const target = dishes.find(dish => dish.key === "target");
    const targetCard = merchantPage.locator("#dish-admin-list .oc").filter({ hasText: target.name });
    await expect(targetCard).toContainText("辣度：中辣");
    await targetCard.getByRole("button", { name: "编辑" }).click();
    await expect(merchantPage.locator("#df-spice-level")).toHaveValue("2");
    await merchantPage.locator("#df-spice-level").selectOption("1");
    const updateResponse = merchantPage.waitForResponse(response =>
      response.url().endsWith(`/api/menu/dishes/${target.id}`) && response.request().method() === "PUT"
    );
    await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
      .click();
    const updated = await (await updateResponse).json();
    expect(updated.code).toBe(0);
    target.spiceLevel = 1;
    const updatedDish = await (await request.get(`${apiBase}/api/menu/dishes/${target.id}`)).json();
    expect(updatedDish.data.spiceLevel).toBe(1);
    await expect(targetCard).toContainText("辣度：微辣");

    dinerContext = await browser.newContext();
    const dinerPage = await dinerContext.newPage();
    await dinerPage.addInitScript(() => {
      localStorage.setItem("canteen-demo-mode", "off");
      localStorage.removeItem("canteen-diner-preferences-v1");
    });
    await dinerPage.goto("/user.html");
    await login(dinerPage, diner);
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: target.name })).toBeVisible();

    const vegetarianResponse = menuResponse(dinerPage, { dietaryTags: "vegetarian", excludedAllergens: null });
    await dinerPage.locator('[data-dietary-filter="vegetarian"]').check();
    const vegetarianMenu = await (await vegetarianResponse).json();
    expect(vegetarianMenu.code).toBe(0);

    await dinerPage.locator("#spice-level-max").selectOption("1");
    const combinedResponse = menuResponse(dinerPage, {
      dietaryTags: "vegetarian", excludedAllergens: "花生", maxSpiceLevel: "1"
    });
    await dinerPage.locator('[data-allergen-filter="花生"]').check();
    const combinedMenu = await (await combinedResponse).json();
    expect(combinedMenu.code).toBe(0);
    const combinedIds = combinedMenu.data.items.map(item => Number(item.dishId));
    expect(combinedIds).toContain(target.id);
    expect(combinedIds).not.toContain(dishes.find(dish => dish.key === "peanut").id);

    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: target.name })).toBeVisible();
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: dishes.find(dish => dish.key === "spicy").name })).toHaveCount(0);
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: dishes.find(dish => dish.key === "meat").name })).toHaveCount(0);
    await expect(dinerPage.locator("#dish-grid .dc").filter({ hasText: dishes.find(dish => dish.key === "peanut").name })).toHaveCount(0);

    const noMatchResponse = menuResponse(dinerPage, {
      dietaryTags: "vegetarian", excludedAllergens: "花生", maxSpiceLevel: "0"
    });
    await dinerPage.locator("#spice-level-max").selectOption("0");
    const noMatchMenu = await (await noMatchResponse).json();
    expect(noMatchMenu.code).toBe(0);
    expect(noMatchMenu.data.items).toHaveLength(0);
    await expect(dinerPage.locator("#dish-grid .em")).toContainText("没有符合“辣度不超过 0 不辣”及其他筛选条件的菜品");
  } finally {
    await merchantContext?.close().catch(() => {});
    await dinerContext?.close().catch(() => {});
    const dishIds = dishes.map(dish => dish.id).filter(id => Number.isInteger(id) && id > 0);
    if (dishIds.length) {
      const ids = dishIds.join(",");
      mysql(`DELETE FROM canteen_menu.daily_menu_item WHERE dish_id IN (${ids}); DELETE FROM canteen_menu.dish WHERE id IN (${ids});`);
    }
    if (dailyMenuId && createdDailyMenu) {
      mysql(`DELETE FROM canteen_menu.daily_menu WHERE id=${dailyMenuId}`);
    } else if (dailyMenuId && originalMenuHours) {
      const [sellStart, sellEnd] = originalMenuHours.split("|");
      mysql(`UPDATE canteen_menu.daily_menu SET sell_start='${sellStart}', sell_end='${sellEnd}' WHERE id=${dailyMenuId}`);
    }
    if (originalWindowHours && merchantHeaders) {
      await request.put(`${apiBase}/api/menu/merchants/1/window-hours`, {
        headers: merchantHeaders,
        data: {
          weeklyPeriods: originalWindowHours.weeklyPeriods || [],
          paused: originalWindowHours.paused === true || originalWindowHours.status === "PAUSED",
          resumeAt: originalWindowHours.resumeAt || null,
          pauseReason: originalWindowHours.pauseReason || null
        }
      }).catch(() => {});
    }
    const userIds = [merchant?.userId, diner?.userId].filter(Boolean).join(",");
    if (userIds) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
        DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});`);
    }
  }
});
