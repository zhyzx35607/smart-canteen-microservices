# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: allergen-filters.spec.js >> 商家维护多种过敏原后，学生可分别按过敏原筛选、查看成分并从结果加购
- Location: e2e/allergen-filters.spec.js:43:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: locator('#dish-grid .dc').filter({ hasText: '过敏原烟测花生菜 1796838357210' })
Expected: visible
Timeout: 8000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" locator('#dish-grid .dc').filter({ hasText: '过敏原烟测花生菜 1796838357210' }) with timeout 8000ms
  - waiting for locator('#dish-grid .dc').filter({ hasText: '过敏原烟测花生菜 1796838357210' })

```

```yaml
- text: 🍜
- heading "智慧食堂" [level=1]
- text: 用户点餐
- link "首页":
  - /url: index.html
- button "开启离线演示"
- text: 👤 过敏原烟测学生
- button "退出"
- text: 🍜 今日菜单 📋 我的订单 👤 个人中心
- heading "🍜 今日菜单" [level=2]
- combobox:
  - option "川味窗口 (C01)" [selected]
  - option "粤式窗口 (C02)"
  - option "面食窗口 (C03)"
- searchbox "搜索菜品"
- checkbox "仅显示有库存"
- text: 仅显示有库存
- region "窗口营业状态":
  - strong: 未营业
  - text: 当前不在营业时段
  - group:
    - text: 今日营业时段与恢复时间
    - strong: 未营业
    - text: 当前不在营业时段 今日时段：今日暂无营业时段
- strong: 避开过敏原
- checkbox "花生"
- text: 花生
- checkbox "牛奶"
- text: 牛奶
- checkbox "鸡蛋"
- text: 鸡蛋
- checkbox "麸质"
- text: 麸质
- checkbox "大豆"
- text: 大豆
- checkbox "甲壳类"
- text: 甲壳类 其他过敏原
- textbox "自定义过敏原忌口":
  - /placeholder: 按商户标注填写，多个用逗号分隔
- checkbox "也显示过敏原信息未提供的菜品"
- text: 也显示过敏原信息未提供的菜品
- paragraph: 可填写商户自定义的过敏原标签；多个标签用逗号分隔，并与商户标注保持一致。
- strong: 饮食偏好
- checkbox "素食"
- text: 素食
- checkbox "纯素"
- text: 纯素
- checkbox "无麸质"
- text: 无麸质
- checkbox "无乳制品"
- text: 无乳制品 热量不超过
- spinbutton "热量上限（千卡）"
- text: 蛋白质至少
- spinbutton "蛋白质下限（克）"
- paragraph: 选择避开过敏原后，仅显示当前可售且未命中所选过敏原的菜品；过敏原信息未提供的菜品默认隐藏，勾选后会显示，但这不表示菜品安全。
- paragraph: 饮食与过敏原信息由商户提供；未列出的过敏原不代表菜品不含，也不能保证避免交叉接触。如有严重过敏，请先向工作人员确认。
- paragraph: 川味窗口今日菜单尚未发布
- paragraph: 每道菜最多可预订 100 份，实际数量受当前库存限制。
- heading "🛒 购物车 0" [level=3]
- text: 购物车空空如也，快选几道美食吧~
- strong: 预约取餐时段
- paragraph: "商户不存在: 该窗口今日尚未发布菜单"
- combobox "选择取餐时段" [disabled]:
  - option "暂无可预约时段" [selected]
- text: 合计 ¥0.00
- status: 窗口当前未营业，暂不能提交订单。
- button "📦 立即下单" [disabled]
```

# Test source

```ts
  14  | 
  15  | async function register(request, nickname) {
  16  |   const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  17  |   const password = `Allergen-${String(Date.now()).slice(-10)}`;
  18  |   const response = await request.post(`${apiBase}/api/user/auth/register`, {
  19  |     data: { phone, password, nickname }
  20  |   });
  21  |   const result = await response.json();
  22  |   expect(result.code).toBe(0);
  23  |   return { phone, password, userId: Number(result.data.userId) };
  24  | }
  25  | 
  26  | async function login(page, account) {
  27  |   await page.locator("#btn-login-out").click();
  28  |   await page.locator("#l-phone").fill(account.phone);
  29  |   await page.locator("#l-pass").fill(account.password);
  30  |   await page.locator("#login-form button").click();
  31  |   await expect(page.locator("#login-modal")).toHaveClass(/hidden/);
  32  | }
  33  | 
  34  | function menuResponse(page, allergen) {
  35  |   return page.waitForResponse(response => {
  36  |     if (!response.url().includes("/api/menu/daily?")) return false;
  37  |     const query = new URL(response.url()).searchParams;
  38  |     return query.get("excludedAllergens") === allergen
  39  |       && query.get("includeUnknownAllergens") === "false";
  40  |   });
  41  | }
  42  | 
  43  | test("商家维护多种过敏原后，学生可分别按过敏原筛选、查看成分并从结果加购", async ({ browser, request }) => {
  44  |   test.setTimeout(120_000);
  45  |   const run = Date.now();
  46  |   const dishes = [
  47  |     { label: "花生菜", name: `过敏原烟测花生菜 ${run}`, ingredients: "鸡肉、花生、辣椒、酱油（过敏原筛选烟测）", allergens: "花生", commonAllergen: "花生" },
  48  |     { label: "芝麻菜", name: `过敏原烟测芝麻菜 ${run}`, ingredients: "牛肉、芝麻、米饭（过敏原筛选烟测）", allergens: "芝麻", customAllergen: "芝麻" },
  49  |     { label: "安全菜", name: `过敏原烟测安全菜 ${run}`, ingredients: "米饭、鸡肉、西兰花（过敏原筛选烟测）", allergens: "" }
  50  |   ];
  51  |   let merchant;
  52  |   let diner;
  53  |   let merchantContext;
  54  |   let dinerContext;
  55  |   let dailyMenuId;
  56  |   let originalMenuHours;
  57  | 
  58  |   try {
  59  |     merchant = await register(request, "过敏原烟测商家");
  60  |     diner = await register(request, "过敏原烟测学生");
  61  |     mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=1 WHERE id=${merchant.userId}`);
  62  | 
  63  |     originalMenuHours = mysql(`SELECT CONCAT(TIME_FORMAT(sell_start,'%H:%i:%s'),'|',TIME_FORMAT(sell_end,'%H:%i:%s'))
  64  |       FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE()`);
  65  |     expect(originalMenuHours).toMatch(/^\d{2}:\d{2}:\d{2}\|\d{2}:\d{2}:\d{2}$/);
  66  |     dailyMenuId = Number(mysql(`SELECT id FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE()`));
  67  |     expect(dailyMenuId).toBeGreaterThan(0);
  68  |     mysql(`UPDATE canteen_menu.daily_menu SET sell_start='00:00:00', sell_end='23:59:59' WHERE id=${dailyMenuId}`);
  69  | 
  70  |     merchantContext = await browser.newContext();
  71  |     const merchantPage = await merchantContext.newPage();
  72  |     await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
  73  |     await merchantPage.goto("/merchant.html");
  74  |     await login(merchantPage, merchant);
  75  |     await merchantPage.locator('[data-tab="dishes-admin"]').click();
  76  | 
  77  |     for (const dish of dishes) {
  78  |       await merchantPage.locator('button[onclick="showDishForm()"]')
  79  |         .click();
  80  |       await merchantPage.locator("#df-name").fill(dish.name);
  81  |       await merchantPage.locator("#df-price").fill("1780");
  82  |       await merchantPage.locator("#df-merchant").selectOption("1");
  83  |       await merchantPage.locator("#df-ingredients").fill(dish.ingredients);
  84  |       if (dish.commonAllergen) await merchantPage.locator(`[data-common-allergen="${dish.commonAllergen}"]`).check();
  85  |       if (dish.customAllergen) await merchantPage.locator("#df-allergens").fill(dish.customAllergen);
  86  |       await merchantPage.locator("#df-allergen-info-provided").setChecked(true);
  87  | 
  88  |       const createResponse = merchantPage.waitForResponse(response =>
  89  |         response.url().endsWith("/api/menu/dishes") && response.request().method() === "POST"
  90  |       );
  91  |       await merchantPage.locator('#dish-form-modal button[onclick="saveDish()"]')
  92  |         .click();
  93  |       const created = await (await createResponse).json();
  94  |       expect(created.code).toBe(0);
  95  |       dish.id = Number(created.data.id);
  96  | 
  97  |       const linkCount = Number(mysql(`INSERT INTO canteen_menu.daily_menu_item
  98  |         (daily_menu_id,dish_id,stock_init,stock_left,availability_from,availability_until)
  99  |         VALUES (${dailyMenuId},${dish.id},8,8,'00:00:00','23:59:59'); SELECT ROW_COUNT();`).split("\n").at(-1));
  100 |       expect(linkCount).toBe(1);
  101 | 
  102 |       const persisted = await (await request.get(`${apiBase}/api/menu/dishes/${dish.id}`)).json();
  103 |       expect(persisted.code).toBe(0);
  104 |       expect(persisted.data).toMatchObject({ name: dish.name, ingredients: dish.ingredients, allergens: dish.allergens, allergenInfoProvided: true });
  105 |     }
  106 | 
  107 |     dinerContext = await browser.newContext();
  108 |     const dinerPage = await dinerContext.newPage();
  109 |     await dinerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
  110 |     await dinerPage.goto("/user.html");
  111 |     await login(dinerPage, diner);
  112 | 
  113 |     const cardFor = dish => dinerPage.locator("#dish-grid .dc").filter({ hasText: dish.name });
> 114 |     for (const dish of dishes) await expect(cardFor(dish)).toBeVisible();
      |                                                            ^ Error: expect(locator).toBeVisible() failed
  115 |     await cardFor(dishes[0]).getByRole("button", { name: "营养与食材详情" }).click();
  116 |     const details = dinerPage.locator("#dish-detail-content");
  117 |     await expect(details).toContainText("商户声明含有：花生");
  118 |     await expect(details).toContainText(dishes[0].ingredients);
  119 |     await details.getByRole("button", { name: "完成" }).click();
  120 | 
  121 |     const peanutFilteredResponse = menuResponse(dinerPage, "花生");
  122 |     await dinerPage.locator('[data-allergen-filter="花生"]').check();
  123 |     const peanutFiltered = await (await peanutFilteredResponse).json();
  124 |     expect(peanutFiltered.code).toBe(0);
  125 |     const peanutResultIds = peanutFiltered.data.items.map(item => Number(item.dishId));
  126 |     expect(peanutResultIds).not.toContain(dishes[0].id);
  127 |     expect(peanutResultIds).toContain(dishes[1].id);
  128 |     expect(peanutResultIds).toContain(dishes[2].id);
  129 |     await expect(cardFor(dishes[0])).toHaveCount(0);
  130 |     await expect(cardFor(dishes[1])).toBeVisible();
  131 |     const safeCard = cardFor(dishes[2]);
  132 |     await expect(safeCard).toBeVisible();
  133 |     await safeCard.locator('.qa button[aria-label^="添加"]').click();
  134 |     await expect(dinerPage.locator("#cart-items")).toContainText(dishes[2].name);
  135 | 
  136 |     const sesameFilteredResponse = menuResponse(dinerPage, "芝麻");
  137 |     await dinerPage.locator('[data-allergen-filter="花生"]').uncheck();
  138 |     await dinerPage.locator('[data-allergen-filter="芝麻"]').check();
  139 |     const sesameFiltered = await (await sesameFilteredResponse).json();
  140 |     expect(sesameFiltered.code).toBe(0);
  141 |     const sesameResultIds = sesameFiltered.data.items.map(item => Number(item.dishId));
  142 |     expect(sesameResultIds).toContain(dishes[0].id);
  143 |     expect(sesameResultIds).not.toContain(dishes[1].id);
  144 |     expect(sesameResultIds).toContain(dishes[2].id);
  145 |     await expect(cardFor(dishes[0])).toBeVisible();
  146 |     await expect(cardFor(dishes[1])).toHaveCount(0);
  147 |     await expect(dinerPage.locator("#cart-items")).toContainText(dishes[2].name);
  148 |   } finally {
  149 |     await merchantContext?.close().catch(() => {});
  150 |     await dinerContext?.close().catch(() => {});
  151 |     const dishIds = dishes.map(dish => dish.id).filter(id => Number.isInteger(id) && id > 0);
  152 |     if (dishIds.length) {
  153 |       const ids = dishIds.join(",");
  154 |       mysql(`DELETE FROM canteen_menu.daily_menu_item WHERE dish_id IN (${ids}); DELETE FROM canteen_menu.dish WHERE id IN (${ids});`);
  155 |     }
  156 |     if (dailyMenuId && originalMenuHours) {
  157 |       const [sellStart, sellEnd] = originalMenuHours.split("|");
  158 |       mysql(`UPDATE canteen_menu.daily_menu SET sell_start='${sellStart}', sell_end='${sellEnd}' WHERE id=${dailyMenuId}`);
  159 |     }
  160 |     if (merchant || diner) {
  161 |       const userIds = [merchant?.userId, diner?.userId].filter(Boolean).join(",");
  162 |       mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
  163 |         DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});`);
  164 |     }
  165 |   }
  166 | });
  167 | 
```