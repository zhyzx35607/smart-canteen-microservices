import { beforeEach, describe, expect, it } from "vitest";
import {
  advanceRush, createDemo, demoRequest, estimateQueue
} from "../common/demo.js";
import { demoMode } from "../common/runtime.js";
import { etaDeadline, formatEta, formatQueueEta } from "../common/queue.js";

const orderBody = { merchantId: 1, pickupWindow: "11:30-12:00", items: [{ dishId: 1, quantity: 2 }] };
const post = (path, body, key = "request-1") =>
  demoRequest(state, path, {
    method: "POST", headers: { "Idempotency-Key": key }, body
  }, 1000);
const localTime = (hour, minute = 0) => new Date(2026, 11, 7, hour, minute).getTime();
const mondayHours = [
  { dayOfWeek: 1, openTime: "11:30", closeTime: "13:00" },
  { dayOfWeek: 1, openTime: "17:00", closeTime: "20:00" }
];
let state;
const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key)
};

beforeEach(() => { state = createDemo(1000); storage.clear(); });

describe("menu inventory", () => {
  it("shows published dishes and current stock", () => {
    const result = demoRequest(state, "/api/menu/daily?merchantId=1");
    expect(result.data.items.map(dish => dish.stockLeft)).toEqual([32, 24]);
  });

  it("filters menu by merchant", () => {
    expect(demoRequest(state, "/api/menu/daily?merchantId=2").data.items)
      .toHaveLength(2);
  });

  it("shows lunch pickup availability for each merchant", () => {
    const slots = demoRequest(state, "/api/order/orders/pickup-windows?merchantId=1").data.slots;
    expect(slots).toHaveLength(3);
    expect(slots[0]).toMatchObject({ start: "11:30", end: "12:00", remaining: 12, capacity: 12 });
  });

  it("lists only requested merchant dishes", () => {
    expect(demoRequest(state, "/api/menu/dishes?merchantId=3").data.records)
      .toHaveLength(2);
  });

  it("filters listed dishes by shelf status", () => {
    state.dishes[0].onShelf = 0;
    expect(demoRequest(state, "/api/menu/dishes?onShelf=1").data.records)
      .toHaveLength(5);
  });

  it("updates the number of dishes in a published daily menu", () => {
    demoRequest(state, "/api/menu/daily", {
      method: "POST",
      body: { merchantId: 1, items: [{ dishId: 1, stockInit: 9 }] }
    });
    expect(state.dishes[0].stock).toBe(9);
  });

  it("creates a dish for merchant maintenance", () => {
    const created = demoRequest(state, "/api/menu/dishes", {
      method: "POST", body: {
        name: "花生鸡肉饭", merchantId: 1, priceCents: 1000,
        ingredients: "鸡肉,花生,米饭", allergens: "花生", dietaryTags: "",
        caloriesKcal: 620, proteinGrams: 25, carbsGrams: 68, fatGrams: 21,
        fiberGrams: 5, sodiumMg: 760, sugarGrams: 4
      }
    });
    expect(created.data.id).toBe(7);
    const daily = demoRequest(state, "/api/menu/daily?merchantId=1").data.items;
    expect(daily.find(dish => dish.dishId === created.data.id)).toMatchObject({
      allergens: "花生", ingredients: "鸡肉,花生,米饭", caloriesKcal: 620, proteinGrams: 25
    });
  });

  it("preserves nullable spice levels through dish maintenance and daily menu responses", () => {
    const created = demoRequest(state, "/api/menu/dishes", {
      method: "POST", body: {
        name: "微辣菌菇饭", merchantId: 1, priceCents: 1000,
        spiceLevel: 0
      }
    }).data;

    expect(demoRequest(state, `/api/menu/dishes/${created.id}`).data.spiceLevel).toBe(0);
    expect(demoRequest(state, "/api/menu/daily?merchantId=1").data.items
      .find(dish => dish.dishId === created.id).spiceLevel).toBe(0);

    demoRequest(state, `/api/menu/dishes/${created.id}`, {
      method: "PUT", body: { spiceLevel: 3 }
    });
    expect(demoRequest(state, "/api/menu/daily?merchantId=1").data.items
      .find(dish => dish.dishId === created.id).spiceLevel).toBe(3);

    demoRequest(state, `/api/menu/dishes/${created.id}`, {
      method: "PUT", body: { spiceLevel: null }
    });
    expect(demoRequest(state, `/api/menu/dishes/${created.id}`).data.spiceLevel).toBeNull();
    expect(demoRequest(state, "/api/menu/daily?merchantId=1").data.items
      .find(dish => dish.dishId === created.id).spiceLevel).toBeNull();
  });

  it("includes peanut allergy and nutrition in seeded menu data", () => {
    expect(demoRequest(state, "/api/menu/daily?merchantId=1").data.items[0]).toMatchObject({
      allergens: "花生", caloriesKcal: 680, proteinGrams: 28
    });
  });

  it("preserves declared allergens, a reviewed empty list, and unknown information in daily menus", () => {
    const peanut = demoRequest(state, "/api/menu/daily?merchantId=1").data.items[0];
    const secondMerchant = demoRequest(state, "/api/menu/daily?merchantId=2").data.items;
    expect(peanut).toMatchObject({ allergens: "花生", allergenInfoProvided: true });
    expect(secondMerchant.find(dish => dish.dishId === 3))
      .toMatchObject({ allergens: "", allergenInfoProvided: false });
    expect(secondMerchant.find(dish => dish.dishId === 4))
      .toMatchObject({ allergens: "", allergenInfoProvided: true });
  });

  it("treats a legacy empty allergen list without a declaration flag as unknown", () => {
    delete state.dishes.find(dish => dish.id === 4).allergenInfoProvided;
    const dish = demoRequest(state, "/api/menu/daily?merchantId=2").data.items.find(item => item.dishId === 4);
    expect(dish).toMatchObject({ allergens: "", allergenInfoProvided: false });
  });

  it("keeps an explicitly reviewed empty list when saving a dish in demo mode", () => {
    const created = demoRequest(state, "/api/menu/dishes", {
      method: "POST", body: {
        merchantId: 1, name: "清蒸南瓜", priceCents: 800,
        allergens: "", allergenInfoProvided: true
      }
    }).data;
    const dish = demoRequest(state, "/api/menu/daily?merchantId=1").data.items
      .find(item => item.dishId === created.id);
    expect(dish).toMatchObject({ allergens: "", allergenInfoProvided: true });
  });

  it("changes shelf availability", () => {
    demoRequest(state, "/api/menu/dishes/1/on-shelf", { method: "PUT" });
    expect(state.dishes[0].onShelf).toBe(0);
  });

  it("reports threshold-triggered replenishment", () => {
    state.dishes[0].stock = 3;
    expect(demoRequest(state, "/api/menu/dishes/1/stock").data.replenishmentSuggested).toBe(true);
  });

  it("updates estimated saleable stock", () => {
    const result = demoRequest(state, "/api/menu/dishes/1/stock?stockLeft=7", {
      method: "PUT"
    });
    expect(result.data.stockLeft).toBe(7);
  });

  it("shows audited sold-out changes in the customer menu and blocks new orders", () => {
    const changed = demoRequest(state, "/api/menu/inventory/1/sold-out", {
      method: "PUT", body: { soldOut: true, reason: "午餐售罄" }
    }, 1000, true);
    expect(changed.data).toMatchObject({ stockLeft: 0, soldOut: true, available: false });
    expect(demoRequest(state, "/api/menu/daily?merchantId=1").data.items[0])
      .toMatchObject({ dishId: 1, stockLeft: 0, soldOut: true, available: false });
    expect(post("/api/order/orders", orderBody).code).toBe(409);
    expect(demoRequest(state, "/api/menu/inventory/1/history").data)
      .toMatchObject({ currentStock: 0, records: [expect.objectContaining({ operator: "演示店员", reason: "午餐售罄", stockAfter: 0 })] });
  });

  it("rejects negative stock updates", () => {
    expect(demoRequest(state, "/api/menu/dishes/1/stock?stockLeft=-2", {
      method: "PUT"
    }).code).not.toBe(0);
  });
});

describe("window hours in demo mode", () => {
  const saveHours = (body, now) => demoRequest(state, "/api/menu/merchants/1/window-hours", {
    method: "PUT", body
  }, now);

  it("shows today's lunch and dinner periods and the next opening", () => {
    saveHours({ weeklyPeriods: mondayHours }, localTime(12));

    const open = demoRequest(state, "/api/menu/merchants/1/window-hours", {}, localTime(12)).data;
    const betweenMeals = demoRequest(state, "/api/menu/merchants/1/window-hours", {}, localTime(13)).data;

    expect(open).toMatchObject({ status: "OPEN", acceptingOrders: true, todayPeriods: [
      { startTime: "11:30", endTime: "13:00" }, { startTime: "17:00", endTime: "20:00" }
    ] });
    expect(betweenMeals.status).toBe("CLOSED");
    expect(new Date(betweenMeals.nextOpenAt).getHours()).toBe(17);
  });

  it("blocks new orders during a pause while an existing order keeps processing", () => {
    const now = localTime(12);
    saveHours({ weeklyPeriods: mondayHours }, now);
    const existing = demoRequest(state, "/api/order/orders", {
      method: "POST", headers: { "Idempotency-Key": "before-pause" }, body: {
        merchantId: 1, pickupWindow: "11:30-12:00", items: [{ dishId: 1, quantity: 1 }]
      }
    }, now).data;
    saveHours({ weeklyPeriods: mondayHours, paused: true, resumeAt: "2026-12-07T12:30:00", pauseReason: "设备临时维护" }, now);

    const status = demoRequest(state, "/api/menu/merchants/1/window-hours", {}, now).data;
    const rejected = demoRequest(state, "/api/order/orders", {
      method: "POST", headers: { "Idempotency-Key": "during-pause" }, body: {
        merchantId: 1, pickupWindow: "11:30-12:00", items: [{ dishId: 1, quantity: 1 }]
      }
    }, now);
    demoRequest(state, `/api/order/orders/${existing.id}/pay`, { method: "PUT" }, now);
    demoRequest(state, `/api/order/orders/${existing.id}/accept`, { method: "PUT" }, now);

    expect(status).toMatchObject({ status: "PAUSED", acceptingOrders: false, pauseReason: "设备临时维护" });
    expect(new Date(status.nextOpenAt).getHours()).toBe(12);
    expect(new Date(status.nextOpenAt).getMinutes()).toBe(30);
    expect(rejected.code).toBe(409);
    expect(state.dishes[0].stock).toBe(31);
    expect(state.orders[0].status).toBe("PREPARING");

    expect(saveHours({ weeklyPeriods: mondayHours }, now).data)
      .toMatchObject({ status: "OPEN", acceptingOrders: true });
    expect(state.orders[0].status).toBe("PREPARING");
  });
});

describe("idempotent checkout and inventory", () => {
  it("requires an idempotency key", () => {
    expect(demoRequest(state, "/api/order/orders", { method: "POST", body: orderBody }).code).not.toBe(0);
  });

  it("creates an unpaid order with an idempotency key", () => {
    expect(post("/api/order/orders", orderBody).data).toMatchObject({ status: "CREATED", pickupWindow: "11:30-12:00" });
  });

  it("previews current reorder prices and keeps favorites separate by account", () => {
    const placed = post("/api/order/orders", orderBody).data;
    state.dishes[0].priceCents = 1790;
    state.dishes[0].stock = 1;
    const preview = demoRequest(state, `/api/order/orders/${placed.id}/again`);
    expect(preview.data).toMatchObject({ sourceOrderId: placed.id, merchantId: 1,
      items: [expect.objectContaining({ dishId: 1, originalQuantity: 2, originalPriceCents: 1580,
        currentPriceCents: 1790, priceChanged: true, stockLeft: 1, available: true })] });
    demoRequest(state, "/api/user/favorites/1", { method: "PUT", body: { merchantId: 1 } });
    expect(demoRequest(state, "/api/user/favorites").data[0]).toMatchObject({ dishId: 1, currentPriceCents: 1790, stockLeft: 1 });
    state.profile.id = 2;
    expect(demoRequest(state, "/api/user/favorites").data).toEqual([]);
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0].status).toBe("CREATED");
  });

  it("rejects a full or invalid pickup window before reserving food", () => {
    expect(post("/api/order/orders", { ...orderBody, pickupWindow: "10:00-10:30" }).code).toBe(409);
    expect(state.dishes[0].stock).toBe(32);
  });

  it("returns the existing order for the same request key", () => {
    const first = post("/api/order/orders", orderBody).data;
    const second = post("/api/order/orders", orderBody).data;
    expect(second.id).toBe(first.id);
    expect(state.orders).toHaveLength(1);
  });

  it("rejects reuse of a request key with different items", () => {
    post("/api/order/orders", orderBody);
    expect(post("/api/order/orders", { merchantId: 1, items: [{ dishId: 2, quantity: 1 }] }).code).toBe(409);
  });

  it("checks stock before accepting the order", () => {
    expect(post("/api/order/orders", {
      merchantId: 1, items: [{ dishId: 1, quantity: 100 }]
    }).code).toBe(409);
    expect(state.orders).toHaveLength(0);
  });

  it("validates a positive whole quantity", () => {
    expect(post("/api/order/orders", {
      merchantId: 1, items: [{ dishId: 1, quantity: 1.5 }]
    }).code).not.toBe(0);
  });

  it("reserves available stock when order is created", () => {
    post("/api/order/orders", orderBody);
    expect(state.dishes[0].stock).toBe(30);
  });

  it("updates pickup capacity and substitutes stock on a live merchant order", () => {
    const order = post("/api/order/orders", orderBody).data;
    demoRequest(state, `/api/order/orders/${order.id}/pay`, { method: "PUT" });
    demoRequest(state, `/api/order/orders/${order.id}/accept`, { method: "PUT" });
    const capacity = demoRequest(state, "/api/order/orders/pickup-windows?merchantId=1", {
      method: "PUT", body: { pickupWindow: "11:30-12:00", capacity: 13 }
    }, 1000);
    expect(capacity.data.slots[0]).toMatchObject({ capacity: 13, remaining: 12 });
    const changed = demoRequest(state, `/api/order/orders/${order.id}/substitute`, {
      method: "PUT", body: { dishId: 1, substituteDishId: 2 }
    }, 1000);
    expect(changed.data.items[0]).toMatchObject({ dishId: 2, dishNameSnapshot: "彗星菌菇饭" });
    expect(state.dishes.slice(0, 2).map(dish => dish.stock)).toEqual([32, 22]);
  });

  it("restores inventory on cancellation", () => {
    const order = post("/api/order/orders", orderBody).data;
    demoRequest(state, `/api/order/orders/${order.id}/cancel`, { method: "PUT" });
    expect(state.dishes[0].stock).toBe(32);
  });

  it("prevents cancelling an order twice", () => {
    const order = post("/api/order/orders", orderBody).data;
    demoRequest(state, `/api/order/orders/${order.id}/cancel`, { method: "PUT" });
    expect(demoRequest(state, `/api/order/orders/${order.id}/cancel`, { method: "PUT" }).code).toBe(409);
    expect(state.dishes[0].stock).toBe(32);
  });

  it("rejects an order for another merchant's dish", () => {
    expect(post("/api/order/orders", {
      merchantId: 1, items: [{ dishId: 3, quantity: 1 }]
    }).code).not.toBe(0);
  });

  it("isolates customer orders from the merchant order view", () => {
    post("/api/order/orders", orderBody);
    expect(demoRequest(state, "/api/order/orders?page=1", {}, 1000, true).data.records).toHaveLength(1);
  });

  it("updates the demo customer's profile", () => {
    demoRequest(state, "/api/user/users/me", { method: "PUT", body: { nickname: "访客甲" } });
    expect(demoRequest(state, "/api/user/users/me").data.nickname).toBe("访客甲");
  });
});

describe("order state machine and pickup queue", () => {
  function readyOrder(now = 1000, body = orderBody) {
    const result = demoRequest(state, "/api/order/orders", {
      method: "POST", headers: { "Idempotency-Key": `key-${now}` }, body
    }, now);
    const id = result.data.id;
    demoRequest(state, `/api/order/orders/${id}/pay`, { method: "PUT" }, now + 1);
    demoRequest(state, `/api/order/orders/${id}/accept`, { method: "PUT" }, now + 2);
    demoRequest(state, `/api/order/orders/${id}/ready`, { method: "PUT" }, now + 4);
    return state.orders.find(order => order.id === id);
  }

  it("rejects paying a cancelled order", () => {
    const order = post("/api/order/orders", orderBody).data;
    demoRequest(state, `/api/order/orders/${order.id}/cancel`, { method: "PUT" });
    expect(demoRequest(state, `/api/order/orders/${order.id}/pay`, { method: "PUT" }).code).toBe(409);
  });

  it("makes payment idempotent", () => {
    const order = post("/api/order/orders", orderBody).data;
    demoRequest(state, `/api/order/orders/${order.id}/pay`, { method: "PUT" }, 123);
    demoRequest(state, `/api/order/orders/${order.id}/pay`, { method: "PUT" }, 456);
    expect(order.paidAt).toBe(123);
  });

  it("accepts a paid order and starts preparation in one step", () => {
    const order = post("/api/order/orders", orderBody).data;
    demoRequest(state, `/api/order/orders/${order.id}/pay`, { method: "PUT" });
    demoRequest(state, `/api/order/orders/${order.id}/accept`, { method: "PUT" });
    expect(order.status).toBe("PREPARING");
  });

  it("rejects completion before preparation", () => {
    const order = post("/api/order/orders", orderBody).data;
    expect(demoRequest(state, `/api/order/orders/${order.id}/ready`, { method: "PUT" }).code).toBe(409);
  });

  it("assigns a pickup code when the order is placed", () => {
    const order = post("/api/order/orders", orderBody).data;
    expect(order.pickupCode).toBe("01-001");
  });

  it("lists ready orders in the waiting queue", () => {
    const order = readyOrder();
    expect(demoRequest(state, "/api/pickup/queues/C01").data.waitingList[0].orderId).toBe(order.id);
  });

  it("calls the next ready order in queue", () => {
    readyOrder();
    expect(demoRequest(state, "/api/pickup/queues/C01/call", { method: "POST" }).data.pickupCode).toBe("01-001");
  });

  it("repeats the current call until it is verified", () => {
    readyOrder();
    const first = demoRequest(state, "/api/pickup/queues/C01/call", { method: "POST" }).data;
    const second = demoRequest(state, "/api/pickup/queues/C01/call", { method: "POST" }).data;
    expect(second.pickupCode).toBe(first.pickupCode);
  });

  it("returns an empty-queue error when there are no ready orders", () => {
    expect(demoRequest(state, "/api/pickup/queues/C01/call", { method: "POST" }).code).toBe(40003);
  });

  it("moves a verified pickup to completion", () => {
    const order = readyOrder();
    const result = demoRequest(state, "/api/pickup/pickups/verify", {
      method: "POST", body: { pickupCode: order.pickupCode, counterId: "C01" }
    });
    expect(result.data.status).toBe("COMPLETED");
  });

  it("shows only ready pickup codes for the selected counter and removes completed orders", () => {
    const order = readyOrder();
    const otherCounter = readyOrder(2000, {
      merchantId: 2, pickupWindow: "12:00-12:30", items: [{ dishId: 3, quantity: 1 }]
    });
    const cancelled = post("/api/order/orders", orderBody, "cancelled-board-order").data;
    demoRequest(state, `/api/order/orders/${cancelled.id}/cancel`, { method: "PUT" });

    const board = demoRequest(state, "/api/order/orders/pickup-board?counterId=C01");
    expect(board.data).toEqual([{
      counterId: "C01", pickupWindow: "11:30-12:00", pickupCode: order.pickupCode,
      readyAt: new Date(1004).toISOString()
    }]);
    expect(demoRequest(state, "/api/order/orders/pickup-board?counterId=C02").data[0].pickupCode)
      .toBe(otherCounter.pickupCode);

    demoRequest(state, "/api/pickup/pickups/verify", {
      method: "POST", body: { pickupCode: order.pickupCode, counterId: "C01" }
    });
    expect(demoRequest(state, "/api/order/orders/pickup-board?counterId=C01").data).toEqual([]);
  });

  it("rejects repeated pickup verification", () => {
    const order = readyOrder();
    const request = { method: "POST", body: { pickupCode: order.pickupCode, counterId: "C01" } };
    demoRequest(state, "/api/pickup/pickups/verify", request);
    expect(demoRequest(state, "/api/pickup/pickups/verify", request).code).not.toBe(0);
  });

  it("filters order listing by merchant", () => {
    readyOrder();
    expect(demoRequest(state, "/api/order/orders?merchantId=2", {}, 1000, true).data.records).toHaveLength(0);
  });

  it("calculates positions and estimated wait per order", () => {
    const first = post("/api/order/orders", orderBody, "eta-1").data;
    const second = post("/api/order/orders", orderBody, "eta-2").data;
    for (const order of [first, second]) demoRequest(state, `/api/order/orders/${order.id}/pay`, { method: "PUT" });
    const result = estimateQueue(state, "C01", 2000);
    expect(result.map(row => row.position)).toEqual([1, 2]);
    expect(result[1].etaSeconds).toBeGreaterThan(result[0].etaSeconds);
  });

  it("does not include completed orders in queue ETA", () => {
    const order = readyOrder();
    order.status = "COMPLETED";
    expect(estimateQueue(state, "C01", 1000)).toEqual([]);
  });
});

describe("rush simulation, presentation helpers and mode", () => {
  it("does nothing when rush mode is disabled", () => {
    expect(advanceRush(state, 5000)).toBe(false);
    expect(state.orders).toHaveLength(0);
  });

  it("waits for the next simulation tick", () => {
    state.rush = true;
    expect(advanceRush(state, 2000)).toBe(false);
  });

  it("produces paid simulated customers during the rush", () => {
    state.rush = true;
    expect(advanceRush(state, 4000, () => 0)).toBe(true);
    expect(state.orders[0].status).toBe("PAID");
  });

  it("moves simulated orders through the preparation lifecycle", () => {
    state.rush = true;
    advanceRush(state, 4000, () => 0);
    advanceRush(state, 8000, () => 0);
    advanceRush(state, 12000, () => 0);
    expect(state.orders[0].status).toBe("PREPARING");
  });

  it("returns a distinct deterministic initial state", () => {
    expect(createDemo(1000).orders).toEqual([]);
    expect(createDemo(1000).nextOrderId).toBe(1);
  });

  it("uses an ETA timestamp when it is available", () => {
    expect(etaDeadline({ estimatedReadyAt: "1970-01-01T00:00:12Z", etaSeconds: 50 }, 1000)).toBe(12000);
  });

  it("uses remaining ETA seconds when no timestamp exists", () => {
    expect(etaDeadline({ etaSeconds: 10 }, 1000)).toBe(11000);
  });

  it("formats a countdown with minutes and seconds", () => {
    expect(formatEta(125000, 0)).toBe("2 分 5 秒");
  });

  it("clamps an expired countdown to zero", () => {
    expect(formatEta(500, 1000)).toBe("即将出餐");
  });

  it("formats the queue ETA as its last position estimate", () => {
    expect(formatQueueEta([{ etaSeconds: 10 }, { etaSeconds: 55 }], 0)).toBe("55 秒");
  });

  it("shows an empty estimate when no orders are queued", () => {
    expect(formatQueueEta([], 0)).toBe("—");
  });

  it("starts in standard network mode by default", () => {
    expect(demoMode()).toBe(false);
  });

  it("enables local demonstration mode explicitly", () => {
    localStorage.setItem("canteen-demo-mode", "on");
    expect(demoMode()).toBe(true);
  });
});
