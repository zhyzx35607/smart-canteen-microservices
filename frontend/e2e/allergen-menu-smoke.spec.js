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

function dailyMenuResponse(page, allergen) {
  return page.waitForResponse(response => {
    if (!response.url().includes("/api/menu/daily?")) return false;
    const query = new URL(response.url()).searchParams;
    return allergen === null
      ? !query.has("excludedAllergens") && !query.has("dietaryTags")
      : query.get("excludedAllergens") === allergen;
  });
}

test("商家保存过敏原后，学生可筛选并恢复默认菜单", async ({ browser, request }) => {
  test.setTimeout(90_000);
  const run = Date.now();
  const dishes = [
    { name: `短烟测花生菜 ${run}`, ingredients: "鸡肉、花生、米饭（菜单短烟测）", allergens: "花生", commonAllergen: "花生" },
    { name: `短烟测芝麻菜 ${run}`, ingredients: "牛肉、芝麻、米饭（菜单短烟测）", allergens: "芝麻", customAllergen: "芝麻" }
  ];
  let merchant;
  let student;
  let merchantHeaders;
  let merchantContext;
  let studentContext;
  let dailyMenuId;
  let originalMenuHours;
  let originalWindowHours;
  let createdDailyMenu = false;

  try {
    merchant = await register(request, "过敏原短烟测商家");
    student = await register(request, "过敏原短烟测学生");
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
    expect(dailyMenuId).toBeGreaterThan(0);
    mysql(`UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59' WHERE id=${dailyMenuId}`);

    merchantContext = await browser.newContext();
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await login(merchantPage, merchant);
    await merchantPage.locator('[data-tab="dishes-admin"]').click();

    for (const dish of dishes) {
      await merchantPage.locator('button[onclick="showDishForm()"]').click();
      await merchantPage.locator("#df-name").fill(dish.name);
      await merchantPage.locator("#df-price").fill("1780");
      await merchantPage.locator("#df-merchant").selectOption("1");
      await merchantPage.locator("#df-ingredients").fill(dish.ingredients);
      await merchantPage.locator("#df-dietary-tags").fill("");
      if (dish.commonAllergen) await merchantPage.locator(`[data-common-allergen="${dish.commonAllergen}"]`).check();
      if (dish.customAllergen) await merchantPage.locator("#df-allergens").fill(dish.customAllergen);
      await merchantPage.locator("#df-allergen-info-provided").setChecked(true);

      const createResponse = merchantPage.waitForResponse(response =>
        response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
      );
      await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
        .click();
      const created = await (await createResponse).json();
      expect(created.code).toBe(0);
      dish.id = Number(created.data.id);

      expect(mysql(`INSERT INTO canteen_menu.daily_menu_item
        (daily_menu_id,dish_id,stock_init,stock_left,availability_from,availability_until)
        VALUES (${dailyMenuId},${dish.id},8,8,'00:00:00','23:59:59'); SELECT ROW_COUNT();`).split("\n").at(-1)).toBe("1");

      const persisted = await (await request.get(`${apiBase}/api/menu/dishes/${dish.id}`)).json();
      expect(persisted.code).toBe(0);
      expect(persisted.data).toMatchObject({
        name: dish.name, ingredients: dish.ingredients, allergens: dish.allergens, allergenInfoProvided: true
      });
    }

    studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();
    await studentPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    const baselineResponsePromise = dailyMenuResponse(studentPage, null);
    await studentPage.goto("/user.html");
    const baseline = await (await baselineResponsePromise).json();
    expect(baseline.code).toBe(0);
    const baselineIds = baseline.data.items.map(item => Number(item.dishId)).sort((a, b) => a - b);
    for (const dish of dishes) expect(baselineIds).toContain(dish.id);
    const cardFor = dish => studentPage.locator("#dish-grid .dc").filter({ hasText: dish.name });
    await expect(cardFor(dishes[0])).toBeVisible();
    await expect(cardFor(dishes[0])).toContainText("含花生");
    await expect(cardFor(dishes[1])).toBeVisible();
    await expect(cardFor(dishes[1])).toContainText("含芝麻");
    await login(studentPage, student);

    const filteredResponsePromise = dailyMenuResponse(studentPage, "花生");
    await studentPage.locator('[data-allergen-filter="花生"]').check();
    const filtered = await (await filteredResponsePromise).json();
    expect(filtered.code).toBe(0);
    const filteredIds = filtered.data.items.map(item => Number(item.dishId));
    expect(filteredIds).not.toContain(dishes[0].id);
    expect(filteredIds).toContain(dishes[1].id);
    await expect(cardFor(dishes[0])).toHaveCount(0);
    await expect(cardFor(dishes[1])).toBeVisible();
    await expect(cardFor(dishes[1])).toContainText("含芝麻");

    const restoredResponsePromise = dailyMenuResponse(studentPage, null);
    await studentPage.locator('[data-allergen-filter="花生"]').uncheck();
    const restored = await (await restoredResponsePromise).json();
    expect(restored.code).toBe(0);
    expect(restored.data.items.map(item => Number(item.dishId)).sort((a, b) => a - b)).toEqual(baselineIds);
    for (const dish of dishes) {
      await expect(cardFor(dish)).toBeVisible();
      await expect(cardFor(dish)).toContainText(`含${dish.allergens}`);
    }
    console.log("真实菜单烟测通过：维护保存持久化、花生筛选正确、清除筛选恢复默认菜单及过敏原展示正常。");
  } finally {
    await merchantContext?.close().catch(() => {});
    await studentContext?.close().catch(() => {});
    if (originalWindowHours && merchantHeaders) {
      await request.put(`${apiBase}/api/menu/merchants/1/window-hours`, {
        headers: merchantHeaders,
        data: {
          weeklyPeriods: originalWindowHours.weeklyPeriods || [],
          paused: originalWindowHours.paused === true || originalWindowHours.status === "PAUSED",
          resumeAt: originalWindowHours.resumeAt || null,
          pauseReason: originalWindowHours.pauseReason || null
        }
      }).catch(error => console.error(`恢复原营业时段失败：${error.message}`));
    }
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
    if (merchant || student) {
      const userIds = [merchant?.userId, student?.userId].filter(Boolean).join(",");
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
        DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});`);
    }
  }
});
