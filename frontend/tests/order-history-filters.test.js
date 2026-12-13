import { describe, expect, it } from "vitest";
import { createDemo, demoRequest } from "../common/demo.js";
import { filterOrderHistory } from "../order-history-filters/index.js";

const localDateTime = timestamp => {
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

describe("订单历史筛选", () => {
  it("保留现有订单状态分组及兼容状态别名", () => {
    const orders = [
      { id: 1, status: "PLACED" },
      { id: 2, status: "ACCEPTED" },
      { id: 3, status: "PREPARING" },
      { id: 4, status: "WAITING_PICKUP" },
      { id: 5, status: "PICKED_UP" },
      { id: 6, status: "CANCELED" },
      { id: 7, status: "TIMEOUT_CLOSED" }
    ];

    expect(filterOrderHistory(orders, { status: "ACTIVE" }).map(order => order.id)).toEqual([1, 2, 3, 4]);
    expect(filterOrderHistory(orders, { status: "PAID" }).map(order => order.id)).toEqual([2]);
    expect(filterOrderHistory(orders, { status: "READY_FOR_PICKUP" }).map(order => order.id)).toEqual([4]);
    expect(filterOrderHistory(orders, { status: "COMPLETED" }).map(order => order.id)).toEqual([5]);
    expect(filterOrderHistory(orders, { status: "CANCELLED" }).map(order => order.id)).toEqual([6]);
    expect(filterOrderHistory(orders, { status: "CLOSED" }).map(order => order.id)).toEqual([6, 7]);
  });

  it("按 placedAt 日期过滤且包含起止日期", () => {
    const orders = [
      { id: 1, placedAt: "2026-12-09T23:59:59", createdAt: "2026-12-10T10:00:00" },
      { id: 2, placedAt: "2026-12-10T00:00:00", createdAt: "2026-12-09T10:00:00" },
      { id: 3, placedAt: "2026-12-11T23:59:59" },
      { id: 4, placedAt: "2026-12-12T00:00:00" },
      { id: 5, createdAt: "2026-12-10T12:00:00" }
    ];

    expect(filterOrderHistory(orders, { startDate: "2026-12-10", endDate: "2026-12-11" }).map(order => order.id))
      .toEqual([2, 3]);
  });

  it("无筛选条件返回所有订单，非法日期边界不返回结果", () => {
    const orders = [{ id: 1, status: "CREATED" }, { id: 2, status: "COMPLETED" }];

    expect(filterOrderHistory(orders).map(order => order.id)).toEqual([1, 2]);
    expect(filterOrderHistory(orders, { startDate: "2026-02-30" })).toEqual([]);
    expect(filterOrderHistory(null)).toEqual([]);
  });
});

describe("演示模式订单历史筛选", () => {
  function addOrders(state) {
    state.orders = [
      { id: 1, userId: 1, merchantId: 1, status: "PLACED", createdAt: new Date(2026, 11, 9, 10).getTime(), items: [{ dishId: 1 }] },
      { id: 2, userId: 1, merchantId: 1, status: "ACCEPTED", createdAt: new Date(2026, 11, 10, 10).getTime(), items: [{ dishId: 2 }] },
      { id: 3, userId: 1, merchantId: 1, status: "CANCELED", createdAt: new Date(2026, 11, 10, 11).getTime(), items: [{ dishId: 3 }] },
      { id: 4, userId: 2, merchantId: 1, status: "COMPLETED", createdAt: new Date(2026, 11, 10, 12).getTime(), items: [{ dishId: 4 }] },
      { id: 5, userId: 1, merchantId: 2, status: "PREPARING", createdAt: new Date(2026, 11, 10, 13).getTime(), items: [{ dishId: 5 }] }
    ];
  }

  it("按身份、日期和状态筛选后分页并返回筛选总数", () => {
    const state = createDemo();
    addOrders(state);
    const query = "?page=1&size=1&status=ACTIVE&startDate=2026-12-09&endDate=2026-12-10";

    const firstPage = demoRequest(state, `/api/order/orders${query}`);
    const secondPage = demoRequest(state, `/api/order/orders${query.replace("page=1", "page=2")}`);
    const thirdPage = demoRequest(state, `/api/order/orders${query.replace("page=1", "page=3")}`);

    expect(firstPage.data).toMatchObject({ total: 3, records: [{ id: 5, status: "PREPARING" }] });
    expect(secondPage.data).toMatchObject({ total: 3, records: [{ id: 2, status: "PAID" }] });
    expect(thirdPage.data).toMatchObject({ total: 3, records: [{ id: 1, status: "CREATED" }] });
    expect(thirdPage.data.records[0].placedAt).toBe(localDateTime(state.orders[0].createdAt));
  });

  it("保留顾客和商家列表身份入口及商家范围", () => {
    const state = createDemo();
    addOrders(state);

    expect(demoRequest(state, "/api/order/orders").data.records.map(order => order.id)).toEqual([5, 3, 2, 1]);
    expect(demoRequest(state, "/api/order/orders?merchantId=1", {}, Date.now(), true).data.records.map(order => order.id))
      .toEqual([4, 3, 2, 1]);
    expect(demoRequest(state, "/api/order/orders?merchantId=2", {}, Date.now(), true).data.records.map(order => order.id))
      .toEqual([5]);
  });

  it("为本人和商家提供详情并拒绝无权访问的订单", () => {
    const state = createDemo();
    addOrders(state);

    const ownOrder = demoRequest(state, "/api/order/orders/1");
    expect(ownOrder.data).toMatchObject({
      id: 1, status: "CREATED", placedAt: localDateTime(state.orders[0].createdAt), items: [{ dishId: 1 }]
    });
    expect(demoRequest(state, "/api/order/orders/4").code).toBe(404);
    expect(demoRequest(state, "/api/order/orders/4?merchantId=1", {}, Date.now(), true).code).toBe(0);
    expect(demoRequest(state, "/api/order/orders/5?merchantId=1", {}, Date.now(), true).code).toBe(404);
  });
});
