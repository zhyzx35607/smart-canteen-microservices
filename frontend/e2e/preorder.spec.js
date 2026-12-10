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

test("学生查看取餐码和出餐进度，商家确认订单领取", async ({ page, request, browser }) => {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Pre-${String(Date.now()).slice(-12)}`;
  let userId;
  let accessToken;
  let orderId;
  let reviewItemId;
  let merchantContext;
  let reviewerContext;
  let reviewerId;

  try {
    const registered = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone, password, nickname: "Preorder E2E" }
    });
    const registration = await registered.json();
    expect(registration.code).toBe(0);
    userId = Number(registration.data.userId);
    accessToken = registration.data.accessToken;

    await page.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await page.goto("/user.html");
    await page.locator("#btn-login-out").click();
    await page.locator("#l-phone").fill(phone);
    await page.locator("#l-pass").fill(password);
    await page.locator("#login-form button").click();
    await expect(page.locator("#login-modal")).toHaveClass(/hidden/);

    const menuResponse = await request.get(`${apiBase}/api/menu/daily?merchantId=1`);
    const menu = await menuResponse.json();
    expect(menu.code).toBe(0);
    let dish;
    for (const candidate of menu.data.items.filter(item => Number(item.stockLeft) > 0)) {
      const summary = await (await request.get(`${apiBase}/api/order/reviews/dishes/${candidate.dishId}`)).json();
      if (summary.code === 0 && Number(summary.data.reviewCount) === 0) {
        dish = candidate;
        break;
      }
    }
    expect(dish, "seeded C01 menu should contain an in-stock meal without reviews").toBeTruthy();
    const allowedQuantity = Math.min(100, Number(dish.stockLeft));

    const windowsResponse = await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`);
    const windows = await windowsResponse.json();
    expect(windows.code).toBe(0);
    const slot = windows.data.slots.find(item => Number(item.remaining) > 0);
    expect(slot, "seeded C01 menu should contain an available pickup window").toBeTruthy();

    await page.locator("#dish-search").fill(dish.dishName);
    const card = page.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(card).toBeVisible();
    const add = card.getByRole("button", { name: `添加${dish.dishName}` });
    for (let quantity = 0; quantity < allowedQuantity; quantity += 1) await add.click();
    await expect(card.locator(".qa span")).toHaveText(String(allowedQuantity));
    await expect(add).toBeDisabled();
    await expect(page.locator("#cart-count")).toHaveText(String(allowedQuantity));

    const dishNote = "少辣，不加葱";
    const cartItem = page.locator("#cart-items .ci").filter({ hasText: dish.dishName });
    const noteField = cartItem.locator(".cart-note");
    await expect(noteField).toBeVisible();
    await noteField.fill("少辣");
    await noteField.fill(dishNote);
    await expect(noteField).toHaveValue(dishNote);

    await expect(page.locator("#pickup-window")).toBeEnabled();
    await page.locator("#pickup-window").selectOption(slot.value);
    const orderResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/order/orders") && response.request().method() === "POST"
    );
    await page.locator("#checkout").click();
    const placed = await (await orderResponse).json();
    expect(placed.code).toBe(0);
    orderId = Number(placed.data.id);
    expect(placed.data).toMatchObject({
      pickupWindow: slot.value,
      items: [expect.objectContaining({ dishId: Number(dish.dishId), quantity: allowedQuantity, note: dishNote })]
    });

    const confirmation = page.locator("#order-confirmation");
    await expect(confirmation).toContainText(`订单 #${orderId}`);
    await expect(confirmation).toContainText(slot.value.replace("-", "–"));
    const reserved = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=1`)).json();
    expect(reserved.data.slots.find(item => item.value === slot.value).remaining).toBe(slot.remaining - 1);

    const detail = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json();
    expect(detail.data.status).toBe("CREATED");

    await page.locator("#order-confirmation").getByRole("button", { name: "确认支付并开始备餐" }).click();
    await expect.poll(async () => (await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json()).data.status).toBe("PAID");
    const studentOrder = page.locator("#order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(studentOrder).toContainText("已支付");
    await expect(studentOrder.locator(".order-progress")).toContainText("已支付");
    const customerOrderItem = studentOrder.locator(".order-item-detail").filter({ hasText: dish.dishName });
    await expect(customerOrderItem.locator(".order-item-note")).toHaveText(`口味备注：${dishNote}`);

    mysql("UPDATE canteen_user.`user` SET role='merchant', merchant_id=1 WHERE id=" + userId + ";");
    merchantContext = await browser.newContext({ baseURL: "http://127.0.0.1:5174" });
    const merchantPage = await merchantContext.newPage();
    await merchantPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await merchantPage.goto("/merchant.html");
    await merchantPage.locator("#btn-login-out").click();
    await merchantPage.locator("#l-phone").fill(phone);
    await merchantPage.locator("#l-pass").fill(password);
    await merchantPage.locator("#login-form button").click();

    const queueOrder = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(queueOrder).toContainText("已支付");
    await expect(queueOrder.locator(".order-item-note")).toHaveText(`口味备注：${dishNote}`);
    await queueOrder.getByRole("button", { name: "开始制作" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "制作中" }).click();
    await page.locator("#tab-orders").getByRole("button", { name: "刷新订单" }).click();
    await expect(studentOrder).toContainText("制作中");
    await expect(studentOrder.locator(".order-progress")).toContainText("制作中");
    const preparingOrder = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(preparingOrder).toContainText("制作中");
    await preparingOrder.getByRole("button", { name: "做好了，通知取餐" }).click();
    await merchantPage.locator("#msf button").filter({ hasText: "待取餐" }).click();
    const readyOrder = merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(readyOrder).toContainText("待取餐");
    const pickupCode = (await readyOrder.locator(".pc").textContent()).trim();
    expect(pickupCode).toBeTruthy();
    await page.locator("#tab-orders").getByRole("button", { name: "刷新订单" }).click();
    await expect(studentOrder).toContainText("可取餐");
    await expect(studentOrder.locator(".order-progress")).toContainText("可取餐");
    await expect(studentOrder.locator(".pickup-code-card .pc")).toHaveText(pickupCode);
    await expect(studentOrder.locator(".pickup-code-card")).toContainText("请前往窗口取餐");

    const screen = await merchantContext.newPage();
    await screen.goto("/screen.html?counter=C01");
    await expect(screen.locator("#pickup-code-list")).toContainText(pickupCode);
    await expect(screen.locator("body")).not.toContainText(`订单 #${orderId}`);
    await expect(screen.locator("body")).not.toContainText(phone);
    await expect(screen.locator("body")).not.toContainText(dish.dishName);

    await merchantPage.locator("#call-next").click();
    await expect(screen.locator("#current-pickup-code")).toHaveText(pickupCode);

    await merchantPage.locator("#pickup-code").fill(pickupCode);
    await merchantPage.locator("#pickup-form button").click();
    await expect(screen.locator("#current-pickup-code")).toHaveText("暂无叫号");
    await expect(screen.locator("#pickup-code-list")).not.toContainText(pickupCode);
    await merchantPage.locator("#msf button").filter({ hasText: "已取餐" }).click();
    await expect(merchantPage.locator("#merchant-order-list .oc").filter({ hasText: `#${orderId}` })).toContainText("已取餐");
    const completed = await (await request.get(`${apiBase}/api/order/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json();
    expect(completed.data.status).toBe("COMPLETED");
    reviewItemId = Number(completed.data.items.find(item => Number(item.dishId) === Number(dish.dishId))?.id);
    expect(reviewItemId).toBeGreaterThan(0);
    await page.locator("#osf button").filter({ hasText: "已领取" }).click();
    await page.locator("#tab-orders").getByRole("button", { name: "刷新订单" }).click();
    const completedStudentOrder = page.locator("#order-list .oc").filter({ hasText: `#${orderId}` });
    await expect(completedStudentOrder).toContainText("已领取");
    await expect(completedStudentOrder.locator(".order-progress")).toContainText("已领取");
    await expect(completedStudentOrder.locator(".pickup-code-card .pc")).toHaveText(pickupCode);

    await expect(completedStudentOrder).toContainText("评价菜品");
    const orderItem = completedStudentOrder.locator(".order-item-detail").filter({ hasText: dish.dishName });
    await orderItem.getByRole("button", { name: "评价菜品" }).click();
    const orderEditor = orderItem.locator("[data-review-editor]");
    await expect(orderEditor).toBeVisible();
    await orderEditor.locator("[data-review-rating]").selectOption("4");
    await orderEditor.locator("[data-review-content]").fill("口味清爽，分量合适");
    await orderEditor.getByRole("button", { name: "保存评价" }).click();
    await expect(orderItem).toContainText("我的评价 · 4 分");
    await expect(orderItem).toContainText("修改评价");
    await expect(orderItem).toContainText("删除评价");

    const reviewUrl = `${apiBase}/api/order/reviews/dishes/${dish.dishId}`;
    const firstSummary = await (await request.get(reviewUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json();
    expect(firstSummary.code).toBe(0);
    expect(firstSummary.data.reviewCount).toBe(1);
    expect(Number(firstSummary.data.averageRating)).toBe(4);

    const reviewerPhone = `136${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
    const reviewerPassword = `Review-${String(Date.now()).slice(-12)}`;
    const reviewerResponse = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone: reviewerPhone, password: reviewerPassword, nickname: "评价查看顾客" }
    });
    const reviewer = await reviewerResponse.json();
    expect(reviewer.code).toBe(0);
    reviewerId = Number(reviewer.data.userId);

    reviewerContext = await browser.newContext({ baseURL: "http://127.0.0.1:5174" });
    const reviewerPage = await reviewerContext.newPage();
    await reviewerPage.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await reviewerPage.goto("/user.html");
    await reviewerPage.locator("#btn-login-out").click();
    await reviewerPage.locator("#l-phone").fill(reviewerPhone);
    await reviewerPage.locator("#l-pass").fill(reviewerPassword);
    await reviewerPage.locator("#login-form button").click();
    await expect(reviewerPage.locator("#login-modal")).toHaveClass(/hidden/);

    await reviewerPage.locator("#dish-search").fill(dish.dishName);
    const reviewerDishCard = reviewerPage.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(reviewerDishCard.locator(".dish-review-menu-summary")).toHaveText("★ 4.0 · 1 条评价");
    await reviewerDishCard.getByRole("button", { name: "营养与食材详情" }).click();
    const reviewDetail = reviewerPage.locator("#dish-review-content");
    await expect(reviewDetail.locator(".dish-review-summary")).toContainText("★ 4.0");
    await expect(reviewDetail.locator(".dish-review-summary")).toContainText("1 条评价");
    await expect(reviewDetail.locator(".dish-review-card p")).toContainText("口味清爽，分量合适");
    await expect(reviewDetail.locator(".dish-review-own-list")).toHaveCount(0);
    await expect(reviewDetail.getByRole("button", { name: "编辑" })).toHaveCount(0);
    await expect(reviewDetail.getByRole("button", { name: "删除" })).toHaveCount(0);

    await orderItem.getByRole("button", { name: "修改评价" }).click();
    await expect(orderEditor).toBeVisible();
    await expect(orderEditor.locator("[data-review-rating]")).toHaveValue("4");
    await orderEditor.locator("[data-review-rating]").selectOption("2");
    await orderEditor.locator("[data-review-content]").fill("修改后口感偏咸");
    await orderEditor.getByRole("button", { name: "保存评价" }).click();
    await expect(orderItem).toContainText("我的评价 · 2 分");
    await expect(orderItem).toContainText("修改后口感偏咸");

    await reviewerPage.reload();
    await expect(reviewerPage.locator("#login-modal")).toHaveClass(/hidden/);
    await reviewerPage.locator("#dish-search").fill(dish.dishName);
    const updatedDishCard = reviewerPage.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(updatedDishCard.locator(".dish-review-menu-summary")).toHaveText("★ 2.0 · 1 条评价");
    await updatedDishCard.getByRole("button", { name: "营养与食材详情" }).click();
    const updatedReviewDetail = reviewerPage.locator("#dish-review-content");
    await expect(updatedReviewDetail.locator(".dish-review-summary")).toContainText("★ 2.0");
    await expect(updatedReviewDetail.locator(".dish-review-card p")).toContainText("修改后口感偏咸");
    await expect(updatedReviewDetail.locator(".dish-review-own-list")).toHaveCount(0);

    await orderItem.getByRole("button", { name: "删除评价" }).click();
    await expect(orderItem.getByRole("button", { name: "评价菜品" })).toBeVisible();
    const deletedSummary = await (await request.get(reviewUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })).json();
    expect(deletedSummary.code).toBe(0);
    expect(deletedSummary.data.reviewCount).toBe(0);
    expect(Number(deletedSummary.data.averageRating)).toBe(0);

    await reviewerPage.reload();
    await expect(reviewerPage.locator("#login-modal")).toHaveClass(/hidden/);
    await reviewerPage.locator("#dish-search").fill(dish.dishName);
    const unratedDishCard = reviewerPage.locator("#dish-grid .dc").filter({ hasText: dish.dishName });
    await expect(unratedDishCard.locator(".dish-review-menu-summary")).toHaveText("暂无评价");
    await unratedDishCard.getByRole("button", { name: "营养与食材详情" }).click();
    const emptyReviewDetail = reviewerPage.locator("#dish-review-content");
    await expect(emptyReviewDetail.locator(".dish-review-empty")).toContainText("暂无评价");
    await expect(emptyReviewDetail.locator(".dish-review-summary")).toContainText("0 条评价");
    await expect(emptyReviewDetail.locator(".dish-review-own-list")).toHaveCount(0);
  } finally {
    if (merchantContext) await merchantContext.close();
    if (reviewerContext) await reviewerContext.close();
    if (reviewItemId && accessToken) {
      await request.delete(`${apiBase}/api/order/reviews/orders/${orderId}/items/${reviewItemId}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
    }
    if (orderId && accessToken) {
      await request.put(`${apiBase}/api/order/orders/${orderId}/cancel`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
    }
    if (userId || reviewerId) {
      const userIds = [userId, reviewerId].filter(Boolean).join(",");
      mysql("DELETE FROM canteen_user.refresh_token WHERE user_id IN (" + userIds + ");"
        + " DELETE FROM canteen_user.`user` WHERE id IN (" + userIds + ");");
    }
  }
});

test("pickup board separates counters and removes a cancelled order", async ({ page, request }) => {
  const customerPhone = `138${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const merchantPhone = `137${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Board-${String(Date.now()).slice(-12)}`;
  let customerId;
  let merchantUserId;
  let customerToken;
  let merchantToken;
  const liveOrders = [];

  try {
    const registeredCustomer = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone: customerPhone, password, nickname: "取餐屏验收顾客" }
    });
    const customer = await registeredCustomer.json();
    expect(customer.code).toBe(0);
    customerId = Number(customer.data.userId);
    customerToken = customer.data.accessToken;

    const registeredMerchant = await request.post(`${apiBase}/api/user/auth/register`, {
      data: { phone: merchantPhone, password, nickname: "取餐屏验收商家" }
    });
    const merchantAccount = await registeredMerchant.json();
    expect(merchantAccount.code).toBe(0);
    merchantUserId = Number(merchantAccount.data.userId);
    mysql(`UPDATE canteen_user.\`user\` SET role='merchant', merchant_id=2 WHERE id=${merchantUserId};`);
    const merchantLogin = await request.post(`${apiBase}/api/user/auth/login`, {
      data: { phone: merchantPhone, password, loginType: "password" }
    });
    const merchant = await merchantLogin.json();
    expect(merchant.code).toBe(0);
    merchantToken = merchant.data.accessToken;

    const menu = await (await request.get(`${apiBase}/api/menu/daily?merchantId=2`)).json();
    const dish = menu.data.items.find(item => Number(item.stockLeft) >= 3);
    expect(dish, "seeded C02 menu should contain enough stock for this check").toBeTruthy();
    const windows = await (await request.get(`${apiBase}/api/order/orders/pickup-windows?merchantId=2`)).json();
    const slots = windows.data.slots.filter(slot => Number(slot.remaining) > 0);
    expect(slots.length).toBeGreaterThanOrEqual(2);

    const board = await page.context().newPage();
    await board.addInitScript(() => localStorage.setItem("canteen-demo-mode", "off"));
    await board.goto("/screen.html?counter=C02");

    async function createOrder(pickupWindow) {
      const response = await request.post(`${apiBase}/api/order/orders`, {
        headers: {
          Authorization: `Bearer ${customerToken}`,
          "Idempotency-Key": `pickup-board-${Date.now()}-${liveOrders.length}`
        },
        data: { merchantId: 2, pickupWindow, items: [{ dishId: Number(dish.dishId), quantity: 1 }] }
      });
      const result = await response.json();
      expect(result.code).toBe(0);
      liveOrders.push({ id: Number(result.data.id), pickupCode: result.data.pickupCode });
      return liveOrders.at(-1);
    }

    async function markReady(order) {
      expect((await (await request.put(`${apiBase}/api/order/orders/${order.id}/pay`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      })).json()).code).toBe(0);
      expect((await (await request.put(`${apiBase}/api/order/orders/${order.id}/start`, {
        headers: { Authorization: `Bearer ${merchantToken}` }
      })).json()).code).toBe(0);
      expect((await (await request.put(`${apiBase}/api/order/orders/${order.id}/ready`, {
        headers: { Authorization: `Bearer ${merchantToken}` }
      })).json()).code).toBe(0);
    }

    const first = await createOrder(slots[0].value);
    await markReady(first);
    const second = await createOrder(slots[1].value);
    await markReady(second);
    await expect(board.locator("#pickup-code-list")).toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).toContainText(second.pickupCode);

    await board.locator("#pickup-window-filter").selectOption(slots[0].value);
    await expect(board.locator("#pickup-code-list")).toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).not.toContainText(second.pickupCode);

    await board.locator('[data-counter="C01"]').click();
    await expect(board.locator("#pickup-code-list")).not.toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).not.toContainText(second.pickupCode);
    await board.locator('[data-counter="C02"]').click();

    const canceled = await createOrder(slots[0].value);
    const cancellation = await request.put(`${apiBase}/api/order/orders/${canceled.id}/cancel`, {
      headers: { Authorization: `Bearer ${customerToken}` }
    });
    expect((await cancellation.json()).data.status).toBe("CANCELLED");
    const publicBoard = await (await request.get(`${apiBase}/api/order/orders/pickup-board?counterId=C02`)).json();
    expect(publicBoard.data.map(entry => entry.pickupCode)).not.toContain(canceled.pickupCode);
    await board.locator("#pickup-window-filter").selectOption("");
    await expect(board.locator("#pickup-code-list")).not.toContainText(canceled.pickupCode);
    await expect(board.locator("body")).not.toContainText(customerPhone);
    await expect(board.locator("body")).not.toContainText(dish.dishName);

    for (const order of [first, second]) {
      const verification = await request.post(`${apiBase}/api/pickup/pickups/verify`, {
        headers: { Authorization: `Bearer ${merchantToken}` },
        data: { pickupCode: order.pickupCode, counterId: "C02" }
      });
      expect((await verification.json()).code).toBe(0);
    }
    await expect(board.locator("#pickup-code-list")).not.toContainText(first.pickupCode);
    await expect(board.locator("#pickup-code-list")).not.toContainText(second.pickupCode);
    await board.close();
  } finally {
    if (customerId) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id=${customerId}; DELETE FROM canteen_user.\`user\` WHERE id=${customerId};`);
    }
    if (merchantUserId) {
      mysql(`DELETE FROM canteen_user.refresh_token WHERE user_id=${merchantUserId}; DELETE FROM canteen_user.\`user\` WHERE id=${merchantUserId};`);
    }
  }
});
