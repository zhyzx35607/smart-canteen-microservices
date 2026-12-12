import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const mysqlContainer = process.env.MYSQL_CONTAINER || "canteen-mysql";
const merchantId = 1;

function mysql(sql) {
  const password = process.env.MYSQL_PASSWORD;
  if (!password) throw new Error("多人拼单冒烟测试需要 MYSQL_PASSWORD。");
  return execFileSync("docker", [
    "exec", "-i", "-e", "MYSQL_PWD", mysqlContainer, "mysql", "-uroot", "-N", "-B"
  ], {
    encoding: "utf8",
    input: sql,
    env: { ...process.env, MYSQL_PWD: password }
  }).trim();
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

async function register(request, nickname) {
  const phone = `139${String(Math.floor(Math.random() * 100_000_000)).padStart(8, "0")}`;
  const password = `Group-${String(Date.now()).slice(-10)}`;
  const response = await request.post(`${apiBase}/api/user/auth/register`, {
    data: { phone, password, nickname }
  });
  const result = await response.json();
  expect(result.code).toBe(0);
  return {
    phone,
    userId: Number(result.data.userId),
    accessToken: result.data.accessToken
  };
}

test("真实服务完成多人拼单创建、加入、改菜品、查看明细与提交", async ({ request }) => {
  test.setTimeout(120_000);

  const reasonTag = `group-cart-smoke-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let creator;
  let guest;
  let cartCode;
  let submittedOrderId;

  try {
    creator = await register(request, "拼单冒烟发起人");
    guest = await register(request, "拼单冒烟参与者");

    const menuResult = await (await request.get(
      `${apiBase}/api/menu/daily?merchantId=${merchantId}`
    )).json();
    expect(menuResult.code).toBe(0);
    const availableDishes = menuResult.data.items.filter(item =>
      item.available === true && item.soldOut !== true && Number(item.stockLeft) >= 2
    );
    expect(availableDishes.length, "今日菜单需要至少两道当前可售且库存充足的菜品").toBeGreaterThanOrEqual(2);
    const [creatorDish, guestDish] = availableDishes.slice(0, 2);

    const windowsResult = await (await request.get(
      `${apiBase}/api/order/orders/pickup-windows?merchantId=${merchantId}`
    )).json();
    expect(windowsResult.code).toBe(0);
    const pickupSlot = windowsResult.data.slots.find(slot => Number(slot.remaining) > 0);
    expect(pickupSlot, "今日需要至少一个仍有容量的取餐时段").toBeTruthy();

    const createResult = await (await request.post(`${apiBase}/api/order/group-carts`, {
      headers: auth(creator.accessToken),
      data: { merchantId }
    })).json();
    expect(createResult.code).toBe(0);
    cartCode = createResult.data.code;
    expect(createResult.data).toMatchObject({
      creatorUserId: creator.userId,
      status: "OPEN",
      totalCents: 0
    });

    const cartPath = `${apiBase}/api/order/group-carts/${cartCode}`;
    const joinResult = await (await request.post(`${cartPath}/join`, {
      headers: auth(guest.accessToken)
    })).json();
    expect(joinResult.code).toBe(0);
    expect(joinResult.data.members.map(member => Number(member.userId))).toEqual([
      creator.userId,
      guest.userId
    ]);

    const creatorAddResult = await (await request.post(`${cartPath}/items`, {
      headers: auth(creator.accessToken),
      data: { dishId: creatorDish.dishId, quantity: 2, note: "发起人备注" }
    })).json();
    expect(creatorAddResult.code).toBe(0);

    const guestAddResult = await (await request.post(`${cartPath}/items`, {
      headers: auth(guest.accessToken),
      data: { dishId: guestDish.dishId, quantity: 1, note: "参与者备注" }
    })).json();
    expect(guestAddResult.code).toBe(0);
    const guestMember = guestAddResult.data.members.find(member => Number(member.userId) === guest.userId);
    expect(guestMember?.items).toHaveLength(1);
    const guestItemId = Number(guestMember.items[0].id);

    const guestUpdateResult = await (await request.put(`${cartPath}/items/${guestItemId}`, {
      headers: auth(guest.accessToken),
      data: { dishId: guestDish.dishId, quantity: 2, note: "加量备注" }
    })).json();
    expect(guestUpdateResult.code).toBe(0);

    const updatedCart = guestUpdateResult.data;
    const creatorMember = updatedCart.members.find(member => Number(member.userId) === creator.userId);
    const updatedGuest = updatedCart.members.find(member => Number(member.userId) === guest.userId);
    expect(creatorMember?.subtotalCents).toBe(creatorMember?.items[0]?.lineTotalCents);
    expect(updatedGuest?.items[0]).toMatchObject({
      dishId: guestDish.dishId,
      quantity: 2,
      note: "加量备注"
    });
    expect(updatedGuest?.subtotalCents).toBe(updatedGuest?.items[0]?.lineTotalCents);
    expect(updatedCart.totalCents).toBe(creatorMember.subtotalCents + updatedGuest.subtotalCents);

    const memberItemsResult = await (await request.get(
      `${cartPath}/members/${guest.userId}/items`,
      { headers: auth(creator.accessToken) }
    )).json();
    expect(memberItemsResult.code).toBe(0);
    expect(memberItemsResult.data).toHaveLength(1);
    expect(memberItemsResult.data[0]).toMatchObject({
      id: guestItemId,
      dishId: guestDish.dishId,
      quantity: 2,
      note: "加量备注",
      lineTotalCents: updatedGuest.items[0].lineTotalCents
    });

    const submitResult = await (await request.post(`${cartPath}/submit`, {
      headers: auth(creator.accessToken),
      data: { pickupWindow: pickupSlot.value }
    })).json();
    expect(submitResult.code).toBe(0);
    submittedOrderId = Number(submitResult.data.id);
    expect(submitResult.data).toMatchObject({
      status: "CREATED",
      totalCents: updatedCart.totalCents
    });
    expect(submitResult.data.items.map(item => ({
      dishId: Number(item.dishId),
      quantity: Number(item.quantity)
    }))).toEqual([
      { dishId: Number(creatorDish.dishId), quantity: 2 },
      { dishId: Number(guestDish.dishId), quantity: 2 }
    ]);

    const submittedCart = await (await request.get(cartPath, {
      headers: auth(creator.accessToken)
    })).json();
    expect(submittedCart.code).toBe(0);
    expect(submittedCart.data).toMatchObject({
      status: "SUBMITTED",
      submittedOrderId
    });

    const rejectedUpdate = await (await request.put(`${cartPath}/items/${guestItemId}`, {
      headers: auth(guest.accessToken),
      data: { dishId: guestDish.dishId, quantity: 1, note: "提交后不应修改" }
    })).json();
    expect(rejectedUpdate.code).not.toBe(0);
  } finally {
    if (submittedOrderId && creator?.accessToken) {
      await request.put(`${apiBase}/api/order/orders/${submittedOrderId}/cancel`, {
        headers: auth(creator.accessToken),
        params: { reason: reasonTag }
      }).catch(() => {});
    }

    const sqlCartCode = cartCode ? `'${cartCode.replace(/'/g, "''")}'` : "''";
    const orderIds = submittedOrderId || 0;
    const userIds = [creator?.userId, guest?.userId].filter(Boolean).join(", ") || "0";
    mysql(`
      DELETE FROM canteen_order.group_cart_item
      WHERE cart_id IN (SELECT id FROM canteen_order.group_cart WHERE code=${sqlCartCode});
      DELETE FROM canteen_order.group_cart_member
      WHERE cart_id IN (SELECT id FROM canteen_order.group_cart WHERE code=${sqlCartCode});
      DELETE FROM canteen_order.group_cart WHERE code=${sqlCartCode};
      DELETE FROM canteen_order.order_item WHERE order_id IN (${orderIds});
      DELETE FROM canteen_menu.stock_reservation WHERE order_id IN (${orderIds});
      DELETE FROM canteen_order.orders WHERE id IN (${orderIds});
      DELETE FROM canteen_user.refresh_token WHERE user_id IN (${userIds});
      DELETE FROM canteen_user.\`user\` WHERE id IN (${userIds});
    `);
  }
});
