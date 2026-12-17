import { demoMode, setDemoMode } from "./runtime.js";
import { filterOrderHistory } from "../order-history-filters/index.js";
const STATE_KEY = "canteen-demo-v2";
const MODE_KEY = "canteen-demo-mode";
const windows = ["C01", "C02", "C03"];
const pickupSlots = [
  ["11:30", "12:00"], ["12:00", "12:30"], ["12:30", "13:00"]
];
const pickupCapacity = 12;
const demoWeeklyPeriods = Array.from({ length: 7 }, (_, index) => ({
  dayOfWeek: index + 1, openTime: "00:00", closeTime: "23:59"
}));
const defaultWindowHours = () => Object.fromEntries([1, 2, 3].map(merchantId => [merchantId, {
  weeklyPeriods: demoWeeklyPeriods.map(period => ({ ...period })), paused: false, resumeAt: null, pauseReason: null
}]));

const seedDishes = [
  { id: 1, merchantId: 1, name: "晨星椒香鸡饭", priceCents: 1580, stock: 32, prepSeconds: 65, ingredients: "鸡肉,花生,米饭", allergens: "花生", allergenInfoProvided: true, dietaryTags: "", caloriesKcal: 680, proteinGrams: 28, carbsGrams: 72, fatGrams: 26, fiberGrams: 4, sodiumMg: 870, sugarGrams: 5 },
  { id: 2, merchantId: 1, name: "彗星菌菇饭", priceCents: 1280, stock: 24, prepSeconds: 48, ingredients: "菌菇,豆腐,米饭", allergens: "大豆", allergenInfoProvided: true, dietaryTags: "素食,纯素", caloriesKcal: 480, proteinGrams: 18, carbsGrams: 78, fatGrams: 8, fiberGrams: 10, sodiumMg: 650, sugarGrams: 4 },
  { id: 3, merchantId: 2, name: "月湾豉汁蒸鱼", priceCents: 1680, stock: 24, prepSeconds: 72, ingredients: "鱼,豆豉,米饭", allergens: "", allergenInfoProvided: false, dietaryTags: "", caloriesKcal: 520, proteinGrams: 34, carbsGrams: 54, fatGrams: 16, fiberGrams: 3, sodiumMg: 790, sugarGrams: 3 },
  { id: 4, merchantId: 2, name: "云港南瓜盅", priceCents: 880, stock: 16, prepSeconds: 42, ingredients: "南瓜,香菇,米饭", allergens: "", allergenInfoProvided: true, dietaryTags: "素食,纯素", caloriesKcal: 360, proteinGrams: 9, carbsGrams: 68, fatGrams: 6, fiberGrams: 8, sodiumMg: 430, sugarGrams: 9 },
  { id: 5, merchantId: 3, name: "星河番茄牛肉面", priceCents: 1680, stock: 32, prepSeconds: 55, ingredients: "牛肉,小麦面,番茄", allergens: "麸质", allergenInfoProvided: true, dietaryTags: "", caloriesKcal: 610, proteinGrams: 32, carbsGrams: 76, fatGrams: 18, fiberGrams: 6, sodiumMg: 980, sugarGrams: 7 },
  { id: 6, merchantId: 3, name: "极光青菜素面", priceCents: 1180, stock: 20, prepSeconds: 40, ingredients: "青菜,小麦面", allergens: "麸质", allergenInfoProvided: true, dietaryTags: "素食,纯素", caloriesKcal: 420, proteinGrams: 13, carbsGrams: 72, fatGrams: 7, fiberGrams: 9, sodiumMg: 560, sugarGrams: 4 }
];

function allergenInfoProvided(dish) {
  if (dish.allergenInfoProvided === true || dish.allergenInfoProvided === 1 || dish.allergenInfoProvided === "true") return true;
  return String(dish.allergens || "").trim().length > 0;
}

export function createDemo(now = Date.now()) {
  const dishes = seedDishes.map(dish => ({ ...dish, threshold: 5, onShelf: 1, soldOut: false, availabilityFrom: null, availabilityUntil: null }));
  return {
    dishes, orders: [], favorites: {}, inventoryHistory: {}, pickupCapacities: {}, nextOrderId: 1, nextDishId: dishes.length + 1, requests: {},
    windowHours: defaultWindowHours(),
    profile: { id: 1, nickname: "星云访客", role: "user" },
    rush: false, lastTick: now
  };
}

const success = data => ({ code: 0, data });
const failure = (message, code = 40000) => ({ code, message });
const page = records => success({ records, total: records.length });

function orderView(order) {
  const timestamp = order.placedAt || (order.createdAt != null ? Number(order.createdAt) : NaN);
  const placedAt = typeof timestamp === "string" ? timestamp
    : Number.isFinite(timestamp) ? localDateTime(new Date(timestamp)) : null;
  const status = {
    PLACED: "CREATED", ACCEPTED: "PAID", WAITING_PICKUP: "READY_FOR_PICKUP",
    PICKED_UP: "COMPLETED", CANCELED: "CANCELLED"
  }[String(order.status || "").toUpperCase()] || order.status;
  return { ...order, status, placedAt };
}

function canViewOrder(order, merchant, merchantId) {
  return merchant
    ? !merchantId || order.merchantId === merchantId
    : order.userId === 1;
}

function inAvailabilityWindow(dish, now) {
  const from = String(dish.availabilityFrom || "").slice(0, 5);
  const until = String(dish.availabilityUntil || "").slice(0, 5);
  if (!from && !until) return true;
  const current = new Date(now).toTimeString().slice(0, 5);
  if (from && until && from > until) return current >= from || current <= until;
  return (!from || current >= from) && (!until || current <= until);
}

function inventoryView(dish, now) {
  return {
    dishId: dish.id, merchantId: dish.merchantId, dishName: dish.name,
    priceCents: dish.priceCents, stockLeft: dish.stock, threshold: dish.threshold,
    replenishmentSuggested: dish.stock <= dish.threshold, soldOut: dish.soldOut === true,
    availabilityFrom: dish.availabilityFrom, availabilityUntil: dish.availabilityUntil,
    available: dish.onShelf === 1 && dish.stock > 0 && dish.soldOut !== true && inAvailabilityWindow(dish, now)
  };
}

function currentDishAvailability(dish, now) {
  if (!dish) return { available: false, reason: "菜品已下架" };
  if (dish.onShelf !== 1) return { available: false, reason: "菜品已停售" };
  if (dish.soldOut || Number(dish.stock) <= 0) return { available: false, reason: "库存不足" };
  if (!inAvailabilityWindow(dish, now)) return { available: false, reason: "当前不在销售时段" };
  return { available: true, reason: "" };
}

function favoriteView(state, favorite, now) {
  const dish = state.dishes.find(entry => entry.id === Number(favorite.dishId));
  const availability = currentDishAvailability(dish, now);
  return {
    dishId: Number(favorite.dishId), merchantId: Number(dish?.merchantId ?? favorite.merchantId),
    dishName: dish?.name || favorite.dishName || "已下架菜品",
    currentPriceCents: dish?.priceCents ?? null, stockLeft: Number(dish?.stock ?? 0),
    available: availability.available, reason: availability.reason
  };
}

function recordInventoryChange(state, dish, action, reason, now, stockBefore) {
  const key = String(dish.id);
  const records = state.inventoryHistory[key] || (state.inventoryHistory[key] = []);
  records.unshift({
    operator: "演示店员", operatorId: 1, action, reason: String(reason || ""),
    timestamp: new Date(now).toISOString(), createdAt: new Date(now).toISOString(),
    stockBefore, stockAfter: dish.stock, stockLeft: dish.stock
  });
}

function availablePickupSlots(state, merchantId, now) {
  const date = new Date(now).toISOString().slice(0, 10);
  return pickupSlots.map(([start, end]) => {
    const value = `${start}-${end}`;
    const capacity = Number(state.pickupCapacities[`${merchantId}:${value}`] ?? pickupCapacity);
    const booked = state.orders.filter(order => order.merchantId === merchantId
      && order.pickupWindow === value
      && new Date(order.createdAt).toISOString().slice(0, 10) === date
      && !["CANCELLED", "TIMEOUT_CLOSED"].includes(order.status)).length;
    return { start, end, label: `${start}–${end}`, value, remaining: Math.max(0, capacity - booked), capacity };
  });
}

function merchantWindowHours(state, merchantId, now) {
  const config = state.windowHours?.[String(merchantId)] || { weeklyPeriods: [], paused: false };
  const weeklyPeriods = Array.isArray(config.weeklyPeriods) ? config.weeklyPeriods : [];
  const current = new Date(now);
  const dayOfWeek = current.getDay() || 7;
  const todayPeriods = weeklyPeriods
    .filter(period => Number(period.dayOfWeek) === dayOfWeek)
    .sort((left, right) => String(left.openTime).localeCompare(String(right.openTime)))
    .map(period => ({ startTime: period.openTime, endTime: period.closeTime }));
  const time = current.toTimeString().slice(0, 5);
  const scheduledOpen = todayPeriods.some(period => time >= String(period.startTime).slice(0, 5)
    && time < String(period.endTime).slice(0, 5));
  const resumeDate = config.resumeAt ? new Date(config.resumeAt) : null;
  const paused = config.paused === true && (!resumeDate || current < resumeDate);
  let nextOpenAt = null;
  if (paused || !scheduledOpen) {
    const earliest = paused && resumeDate ? resumeDate : current;
    for (let offset = 0; offset <= 7 && !nextOpenAt; offset++) {
      const date = new Date(earliest);
      date.setDate(date.getDate() + offset);
      const targetDay = date.getDay() || 7;
      const after = offset === 0 ? earliest.toTimeString().slice(0, 5) : "00:00";
      const nextPeriod = weeklyPeriods
        .filter(period => Number(period.dayOfWeek) === targetDay)
        .sort((left, right) => String(left.openTime).localeCompare(String(right.openTime)))
        .find(period => after < String(period.closeTime).slice(0, 5));
      if (!nextPeriod) continue;
      const openTime = after >= String(nextPeriod.openTime).slice(0, 5) ? after : String(nextPeriod.openTime).slice(0, 5);
      date.setHours(Number(openTime.slice(0, 2)), Number(openTime.slice(3, 5)), 0, 0);
      nextOpenAt = localDateTime(date);
    }
  }
  return {
    status: paused ? "PAUSED" : scheduledOpen ? "OPEN" : "CLOSED",
    acceptingOrders: !paused && scheduledOpen,
    todayPeriods,
    nextOpenAt,
    resumeAt: paused ? config.resumeAt || null : null,
    pauseReason: paused ? config.pauseReason || null : null,
    weeklyPeriods
  };
}

function localDateTime(date) {
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function saveWindowHours(state, merchantId, data, now) {
  if (!windows[merchantId - 1]) return failure("窗口不存在", 404);
  if (!Array.isArray(data.weeklyPeriods)) return failure("营业时段格式无效");
  const periods = [...data.weeklyPeriods].sort((left, right) =>
    Number(left.dayOfWeek) - Number(right.dayOfWeek) || String(left.openTime).localeCompare(String(right.openTime)));
  for (const period of periods) {
    if (!Number.isInteger(Number(period.dayOfWeek)) || Number(period.dayOfWeek) < 1 || Number(period.dayOfWeek) > 7
      || !/^\d{2}:\d{2}$/.test(String(period.openTime)) || !/^\d{2}:\d{2}$/.test(String(period.closeTime))
      || Number(period.openTime.slice(0, 2)) > 23 || Number(period.openTime.slice(3, 5)) > 59
      || Number(period.closeTime.slice(0, 2)) > 23 || Number(period.closeTime.slice(3, 5)) > 59
      || period.closeTime <= period.openTime) return failure("营业时段必须是同一天内的有效起止时间");
  }
  for (let index = 1; index < periods.length; index++) {
    if (Number(periods[index - 1].dayOfWeek) === Number(periods[index].dayOfWeek)
      && periods[index].openTime < periods[index - 1].closeTime) return failure("同一星期的营业时段不能重叠");
  }
  const paused = data.paused === true;
  if (paused) {
    const resumeAt = data.resumeAt ? new Date(data.resumeAt) : null;
    if (!resumeAt || Number.isNaN(resumeAt.getTime()) || resumeAt <= new Date(now)) return failure("临时暂停需要填写未来的预计恢复时间");
    if (typeof data.pauseReason !== "string" || !data.pauseReason.trim()) return failure("临时暂停需要填写说明");
    if (data.pauseReason.length > 200) return failure("暂停说明不能超过 200 个字");
  }
  state.windowHours ||= {};
  state.windowHours[String(merchantId)] = {
    weeklyPeriods: periods.map(period => ({
      dayOfWeek: Number(period.dayOfWeek), openTime: period.openTime, closeTime: period.closeTime
    })),
    paused,
    resumeAt: paused ? data.resumeAt : null,
    pauseReason: paused ? data.pauseReason.trim() : null
  };
  return success(merchantWindowHours(state, merchantId, now));
}

function windowAcceptingOrders(state, merchantId, now) {
  return merchantWindowHours(state, merchantId, now).acceptingOrders;
}

export function estimateQueue(state, counterId, now) {
  let backlog = 0;
  return state.orders
    .filter(order => order.counterId === counterId && ["PAID", "PREPARING"].includes(order.status))
    .sort((a, b) => a.id - b.id)
    .map((order, index) => {
      backlog += order.status === "PREPARING"
        ? Math.max(0, order.prepSeconds - Math.floor((now - order.startedAt) / 1000))
        : order.prepSeconds;
      return { orderId: order.id, position: index + 1, etaSeconds: backlog, estimatedReadyAt: new Date(now + backlog * 1000).toISOString() };
    });
}

function queueSnapshot(state, counterId) {
  const entries = state.orders.filter(order => order.counterId === counterId && order.pickupCode);
  const toEntry = ({ id, pickupCode }) => ({ orderId: id, pickupCode });
  const called = entries.filter(order => order.calledAt).sort((a, b) => a.calledAt - b.calledAt);
  const current = called.findLast(order => order.status === "READY_FOR_PICKUP");
  return {
    waitingList: entries.filter(order => order.status === "READY_FOR_PICKUP" && !order.calledAt).map(toEntry),
    currentCalling: current ? toEntry(current) : null,
    historyList: called.filter(order => order.status === "COMPLETED").slice(-20).map(toEntry)
  };
}

function place(state, data, key, now, simulated = false) {
  if (!key) return failure("缺少幂等令牌");
  const fingerprint = JSON.stringify(data);
  if (Object.hasOwn(state.requests, key)) {
    const previous = state.requests[key];
    return previous.fingerprint === fingerprint
      ? success(state.orders.find(order => order.id === previous.id))
      : failure("此幂等令牌已用于其他订单", 409);
  }
  const counterId = windows[data.merchantId - 1];
  if (!counterId || !Array.isArray(data.items) || !data.items.length) return failure("请选择菜品");
  if (!windowAcceptingOrders(state, data.merchantId, now)) return failure("窗口当前未营业或临时暂停接单", 409);
  const slots = availablePickupSlots(state, data.merchantId, now);
  const defaultSlot = simulated ? slots.find(slot => slot.remaining > 0) : null;
  const pickupWindow = data.pickupWindow || (defaultSlot ? `${defaultSlot.start}-${defaultSlot.end}` : "");
  const selectedSlot = slots.find(slot => `${slot.start}-${slot.end}` === pickupWindow);
  if (!selectedSlot || selectedSlot.remaining <= 0) return failure("所选取餐时段已约满，请重新选择", 409);
  const quantities = new Map();
  for (const { dishId, quantity } of data.items) {
    if (!Number.isSafeInteger(quantity) || quantity < 1) return failure("菜品数量无效");
    quantities.set(dishId, (quantities.get(dishId) ?? 0) + quantity);
  }
  const selection = [...quantities].map(([dishId, quantity]) =>
    [state.dishes.find(dish => dish.id === dishId && dish.merchantId === data.merchantId && dish.onShelf), quantity]);
  if (selection.some(([dish, quantity]) => !dish || dish.stock < quantity || dish.soldOut || !inAvailabilityWindow(dish, now))) return failure("菜品已售罄、暂不可售或库存不足", 409);
  for (const [dish, quantity] of selection) dish.stock -= quantity;
  const id = state.nextOrderId++;
  const order = {
    id, counterId, merchantId: data.merchantId, userId: simulated ? 2 : 1,
    status: "CREATED", createdAt: now, placedAt: localDateTime(new Date(now)), pickupWindow,
    pickupCode: `${counterId.slice(1)}-${String(id).padStart(3, "0")}`,
    totalCents: selection.reduce((total, [dish, quantity]) => total + dish.priceCents * quantity, 0),
    prepSeconds: Math.max(...selection.map(([dish]) => dish.prepSeconds)),
    items: selection.map(([dish, quantity]) => ({
      dishId: dish.id, dishNameSnapshot: dish.name, unitPrice: dish.priceCents, quantity
    }))
  };
  state.orders.push(order);
  Object.defineProperty(state.requests, key, { value: { id: order.id, fingerprint }, enumerable: true });
  return success(order);
}

function transition(state, order, action, now, reason = "") {
  if (!order) return failure("订单不存在", 404);
  if (action === "pay" && order.paidAt != null) return success(order);
  if (order.status === "CREATED" && action === "pay") {
    order.paidAt = now;
    order.status = "PAID";
  } else if (["CREATED", "PAID"].includes(order.status) && action === "cancel") {
    order.status = "CANCELLED";
    if (reason) order.cancelReason = reason;
    for (const item of order.items) state.dishes.find(dish => dish.id === item.dishId).stock += item.quantity;
  } else if (order.status === "PAID" && ["accept", "start"].includes(action)) {
    order.startedAt = now;
    order.status = "PREPARING";
  } else if (order.status === "PREPARING" && action === "ready") {
    order.status = "READY_FOR_PICKUP";
    order.readyAt = now;
  } else {
    return failure("该状态下无法执行此操作", 409);
  }
  return success(order);
}

function callNext(state, counterId, now) {
  const current = state.orders.find(order =>
    order.counterId === counterId && order.status === "READY_FOR_PICKUP" && order.calledAt && !order.verifiedAt);
  if (current) return success(current);
  const next = state.orders.find(order =>
    order.counterId === counterId && order.status === "READY_FOR_PICKUP" && !order.calledAt);
  if (!next) return failure("等待队列为空", 40003);
  next.calledAt = now;
  return success(next);
}

export function demoRequest(state, path, { method = "GET", body, headers = {} } = {}, now = Date.now(), merchant = false) {
  const url = new URL(path, "https://demo.invalid");
  const [service, resource, id, action, subaction] = url.pathname.slice(5).split("/");
  const params = url.searchParams;
  const data = typeof body === "string" ? JSON.parse(body) : body || {};
  const merchantId = Number(params.get("merchantId"));
  const order = state.orders.find(entry => entry.id === Number(id));
  if (service === "user" && resource === "users" && id === "me") {
    if (method === "PUT") Object.assign(state.profile, data);
    return success(state.profile);
  }
  if (service === "user" && resource === "favorites") {
    state.favorites ||= {};
    const owner = String(state.profile?.id ?? 1);
    const saved = state.favorites[owner] || (state.favorites[owner] = []);
    if (method === "GET" && !id) return success(saved.map(favorite => favoriteView(state, favorite, now)));
    const dish = state.dishes.find(entry => entry.id === Number(id));
    if (!dish) return failure("菜品不存在", 404);
    if (method === "PUT") {
      if (data.merchantId && Number(data.merchantId) !== Number(dish.merchantId)) return failure("窗口与菜品不匹配");
      if (!saved.some(favorite => Number(favorite.dishId) === Number(id))) {
        saved.push({ dishId: Number(id), merchantId: dish.merchantId, dishName: dish.name });
      }
      return success(favoriteView(state, saved.find(favorite => Number(favorite.dishId) === Number(id)), now));
    }
    if (method === "DELETE") {
      state.favorites[owner] = saved.filter(favorite => Number(favorite.dishId) !== Number(id));
      return success(true);
    }
    return failure("常点菜操作不可用", 404);
  }
  if (service === "order" && resource === "orders") {
    if (id === "pickup-code") {
      const pickupCode = decodeURIComponent(action || "");
      const matchedOrder = state.orders.find(entry => entry.pickupCode === pickupCode);
      if (!matchedOrder || ["CANCELLED", "TIMEOUT_CLOSED"].includes(matchedOrder.status)) {
        return failure("未找到可领取的订单", 404);
      }
      if (!merchantId || merchantId !== matchedOrder.merchantId) return failure("该取餐码不属于当前窗口", 403);
      if (method === "GET" && !subaction) return success(matchedOrder);
      if (method === "PUT" && subaction === "pickup") {
        if (!merchant) return failure("请使用商家页面确认领取", 403);
        if (matchedOrder.status !== "READY_FOR_PICKUP") return failure("订单当前不可领取", 409);
        matchedOrder.verifiedAt = now;
        matchedOrder.status = "COMPLETED";
        return success(matchedOrder);
      }
      return failure("取餐码操作不可用", 404);
    }
    if (method === "GET" && id === "pickup-board") {
      const counterId = params.get("counterId");
      const pickupWindow = params.get("pickupWindow");
      if (!windows.includes(counterId)) return failure("窗口不存在", 404);
      return success(state.orders
        .filter(entry => entry.counterId === counterId && entry.status === "READY_FOR_PICKUP"
          && (!pickupWindow || entry.pickupWindow === pickupWindow))
        .map(({ counterId: entryCounter, pickupWindow: entryWindow, pickupCode, readyAt }) => ({
          counterId: entryCounter, pickupWindow: entryWindow, pickupCode,
          readyAt: readyAt ? new Date(readyAt).toISOString() : null
        })));
    }
    if (method === "POST") return place(state, data, new Headers(headers).get("Idempotency-Key"), now);
    if (method === "GET" && action === "again") {
      if (!order) return failure("订单不存在", 404);
      return success({
        sourceOrderId: order.id, merchantId: order.merchantId,
        items: order.items.map(item => {
          const dish = state.dishes.find(entry => entry.id === Number(item.dishId));
          const availability = currentDishAvailability(dish, now);
          const originalPriceCents = Number(item.unitPrice);
          const currentPriceCents = dish?.priceCents ?? null;
          return {
            dishId: Number(item.dishId), dishName: dish?.name || item.dishNameSnapshot || "已下架菜品",
            originalQuantity: Number(item.quantity), originalPriceCents,
            currentPriceCents,
            priceChanged: currentPriceCents != null && originalPriceCents !== currentPriceCents,
            stockLeft: Number(dish?.stock ?? 0), available: availability.available, reason: availability.reason
          };
        })
      });
    }
    if (method === "PUT" && id === "pickup-windows") {
      if (!windows[merchantId - 1]) return failure("窗口不存在", 404);
      const slot = availablePickupSlots(state, merchantId, now).find(entry => entry.value === data.pickupWindow);
      if (!slot || !Number.isSafeInteger(data.capacity) || data.capacity < 1 || data.capacity > 500) return failure("取餐时段或容量无效");
      const booked = slot.capacity - slot.remaining;
      if (data.capacity < booked) return failure("新容量不能低于已预约数量", 409);
      state.pickupCapacities[`${merchantId}:${data.pickupWindow}`] = data.capacity;
      return success({ date: new Date(now).toISOString().slice(0, 10), slots: availablePickupSlots(state, merchantId, now) });
    }
    if (method === "PUT" && action === "substitute") {
      if (!order || !["PAID", "PREPARING"].includes(order.status)) return failure("订单已不能更换菜品", 409);
      const item = order.items.find(entry => entry.dishId === Number(data.dishId));
      const original = state.dishes.find(entry => entry.id === Number(data.dishId));
      const replacement = state.dishes.find(entry => entry.id === Number(data.substituteDishId)
        && entry.merchantId === order.merchantId && entry.onShelf === 1);
      if (!item || !original || !replacement) return failure("替代菜品不可用", 404);
      if (replacement.stock < item.quantity || replacement.soldOut || !inAvailabilityWindow(replacement, now)) return failure("替代菜品库存不足", 409);
      replacement.stock -= item.quantity;
      original.stock += item.quantity;
      item.dishId = replacement.id;
      item.dishNameSnapshot = replacement.name;
      item.ingredientsSnapshot = replacement.ingredients;
      item.allergensSnapshot = replacement.allergens;
      item.dietaryTagsSnapshot = replacement.dietaryTags;
      item.allergenInfoProvidedSnapshot = replacement.allergenInfoProvided;
      return success(order);
    }
    if (method === "PUT") return transition(state, order, action, now, params.get("reason") || "");
    if (method === "GET" && id === "pickup-windows") {
      if (!windows[merchantId - 1]) return failure("窗口不存在", 404);
      return success({ date: new Date(now).toISOString().slice(0, 10), slots: availablePickupSlots(state, merchantId, now) });
    }
    if (id) return order && canViewOrder(order, merchant, merchantId)
      ? success(orderView(order)) : failure("订单不存在", 404);
    const filtered = filterOrderHistory(state.orders
      .filter(entry => canViewOrder(entry, merchant, merchantId))
      .reverse()
      .map(orderView), {
      status: params.get("status") || "ALL",
      startDate: params.get("startDate") || "",
      endDate: params.get("endDate") || ""
    });
    const pageNumber = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(params.get("size") || "20", 10) || 20));
    const offset = (pageNumber - 1) * pageSize;
    return success({ total: filtered.length, records: filtered.slice(offset, offset + pageSize) });
  }
  if (service === "pickup" && resource === "queues") {
    if (!windows.includes(id)) return failure("窗口不存在", 404);
    if (action === "call" && method === "POST") return callNext(state, id, now);
    if (action === "eta") return success(estimateQueue(state, id, now));
    return success(queueSnapshot(state, id));
  }
  if (service === "pickup" && resource === "pickups" && id === "verify") {
    const entry = state.orders.find(candidate =>
      candidate.pickupCode === data.pickupCode && candidate.counterId === data.counterId);
    if (entry?.status !== "READY_FOR_PICKUP") return failure("取餐码无效或已核销");
    entry.verifiedAt = now;
    entry.status = "COMPLETED";
    return success(entry);
  }
  if (service === "menu") {
    if (resource === "merchants" && action === "window-hours") {
      if (!windows[Number(id) - 1]) return failure("窗口不存在", 404);
      if (method === "GET") return success(merchantWindowHours(state, Number(id), now));
      if (method === "PUT") return saveWindowHours(state, Number(id), data, now);
      return failure("窗口营业时间操作不可用", 404);
    }
    const dish = state.dishes.find(entry => entry.id === Number(id));
    if (resource === "inventory") {
      if (!id && method === "GET") {
        const lowStock = params.get("lowStock") === "true";
        const records = state.dishes.filter(entry => (!merchantId || entry.merchantId === merchantId)
          && (!lowStock || entry.stock <= entry.threshold)).map(entry => inventoryView(entry, now));
        return success(records);
      }
      if (!dish) return failure("菜品不存在", 404);
      if (action === "history" && method === "GET") {
        return success({ currentStock: dish.stock, records: state.inventoryHistory[String(dish.id)] || [] });
      }
      if (method === "GET" && !action) return success(inventoryView(dish, now));
      const stockBefore = dish.stock;
      const reason = data.reason;
      if (typeof reason !== "string" || !reason.trim()) return failure("请填写调整原因");
      if (action === "quantity" && method === "PUT") {
        if (!Number.isSafeInteger(data.stockLeft) || data.stockLeft < 0 || data.stockLeft > 100000) return failure("库存无效");
        dish.stock = data.stockLeft;
        if (dish.stock > 0) dish.soldOut = false;
      } else if (action === "restock" && method === "POST") {
        if (!Number.isSafeInteger(data.quantity) || data.quantity < 1 || dish.stock + data.quantity > 100000) return failure("补货数量无效");
        dish.stock += data.quantity;
        dish.soldOut = false;
      } else if (action === "sold-out" && method === "PUT") {
        if (typeof data.soldOut !== "boolean") return failure("售罄状态无效");
        dish.soldOut = data.soldOut;
        if (data.soldOut) dish.stock = 0;
      } else if (action === "availability" && method === "PUT") {
        if (!data.availableFrom || !data.availableUntil || data.availableFrom >= data.availableUntil) return failure("供应时段无效");
        dish.availabilityFrom = data.availableFrom;
        dish.availabilityUntil = data.availableUntil;
      } else {
        return failure("库存操作无效", 404);
      }
      recordInventoryChange(state, dish, action, reason.trim(), now, stockBefore);
      return success(inventoryView(dish, now));
    }
    if (resource === "dishes") {
      if (action === "stock") {
        if (!dish) return failure("菜品不存在", 404);
        if (method === "PUT") {
          const stockLeft = params.has("stockLeft") ? Number(params.get("stockLeft")) : NaN;
          if (!Number.isSafeInteger(stockLeft) || stockLeft < 0 || stockLeft > 100000) return failure("库存无效");
          dish.stock = stockLeft;
        }
        return success({
          dishId: dish.id, stockLeft: dish.stock, threshold: dish.threshold,
          replenishmentSuggested: dish.stock <= dish.threshold
        });
      }
      if (method === "POST") {
        const entry = { onShelf: 1, prepSeconds: 50, stock: 0, ...data, id: state.nextDishId++ };
        entry.allergenInfoProvided = allergenInfoProvided(entry);
        state.dishes.push(entry);
        return success(entry);
      }
      if (method === "PUT" && dish) {
        if (action === "on-shelf") dish.onShelf = 1 - dish.onShelf;
        else {
          Object.assign(dish, data);
          dish.allergenInfoProvided = allergenInfoProvided(dish);
        }
        return success(dish);
      }
      if (id) return dish ? success(dish) : failure("菜品不存在", 404);
      return page(state.dishes.filter(entry => (!merchantId || entry.merchantId === merchantId)
        && (!params.has("onShelf") || entry.onShelf === Number(params.get("onShelf")))));
    }
    if (resource === "daily") {
      if (method === "POST") {
        for (const item of data.items) {
          const entry = state.dishes.find(candidate => candidate.id === item.dishId && candidate.merchantId === data.merchantId);
          if (entry) entry.stock = item.stockInit;
        }
        return success(data);
      }
      return success({
        bizDate: new Date(now).toLocaleDateString("sv-SE"),
        items: state.dishes.filter(entry => entry.merchantId === merchantId && entry.onShelf)
          .map(({ id: dishId, name: dishName, stock: stockLeft, soldOut, availabilityFrom, availabilityUntil, priceCents, ingredients, allergens, allergenInfoProvided: declaredAllergenInfo, dietaryTags, spiceLevel,
            caloriesKcal, proteinGrams, carbsGrams, fatGrams, fiberGrams, sodiumMg, sugarGrams }) => ({
            dishId, dishName, stockLeft, soldOut, availabilityFrom, availabilityUntil,
            available: stockLeft > 0 && soldOut !== true && inAvailabilityWindow({ availabilityFrom, availabilityUntil }, now),
            priceCents, ingredients, allergens, allergenInfoProvided: allergenInfoProvided({ allergens, allergenInfoProvided: declaredAllergenInfo }), dietaryTags, spiceLevel,
            caloriesKcal, proteinGrams, carbsGrams, fatGrams, fiberGrams, sodiumMg, sugarGrams
          }))
      });
    }
  }
  return failure("演示接口不可用", 404);
}

export function advanceRush(state, now, random = Math.random) {
  if (!state.rush || now - state.lastTick < 3000) return false;
  state.lastTick = now;
  for (const [index, counter] of windows.entries()) {
    const dishes = state.dishes.filter(dish => dish.merchantId === index + 1 && dish.onShelf && dish.stock > 0);
    const pending = state.orders.filter(order => order.counterId === counter && order.userId === 2);
    const created = dishes[Math.floor(random() * dishes.length)];
    if (created && pending.filter(order => ["PAID", "PREPARING"].includes(order.status)).length < 5) {
      const result = place(state, { merchantId: index + 1, items: [{ dishId: created.id, quantity: 1 }] }, `rush-${state.nextOrderId}`, now, true);
      if (!result.code) {
        result.data.prepSeconds = 9;
        transition(state, result.data, "pay", now);
      }
    }
    for (const order of pending) {
      if (order.status === "PAID" && now - order.paidAt >= 4000) transition(state, order, "accept", now);
      if (order.status === "PREPARING" && now - order.startedAt >= 9000) transition(state, order, "ready", now);
      if (order.status === "READY_FOR_PICKUP" && order.calledAt && now - order.calledAt >= 9000) {
        order.verifiedAt = now;
        order.status = "COMPLETED";
      }
    }
    if (!pending.some(order => order.status === "READY_FOR_PICKUP" && order.calledAt && !order.verifiedAt)
      && pending.some(order => order.status === "READY_FOR_PICKUP" && !order.calledAt)) callNext(state, counter, now);
  }
  return true;
}

const listeners = new Set();

function announce() {
  for (const listener of listeners) listener();
}

function read() {
  const state = JSON.parse(localStorage.getItem(STATE_KEY) || "null") ?? createDemo();
  state.inventoryHistory ||= {};
  state.pickupCapacities ||= {};
  state.windowHours ||= defaultWindowHours();
  for (const dish of state.dishes) {
    dish.soldOut ??= false;
    dish.availabilityFrom ??= null;
    dish.availabilityUntil ??= null;
  }
  for (const order of state.orders) {
    order.pickupCode ||= `${order.counterId.slice(1)}-${String(order.id).padStart(3, "0")}`;
  }
  return state;
}

const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("canteen-demo");
channel?.addEventListener("message", announce);

function mutate(callback) {
  const transaction = () => {
    const state = read();
    const result = callback(state);
    if (result === false) return result;
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
    announce();
    channel?.postMessage({ type: "state-updated" });
    return result;
  };
  return navigator.locks ? navigator.locks.request(STATE_KEY, transaction) : Promise.resolve(transaction());
}

export function listenDemo(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function localApi(url, options) {
  const merchant = location.pathname.endsWith("/merchant.html");
  if (localStorage.getItem(STATE_KEY) === null) localStorage.setItem(STATE_KEY, JSON.stringify(createDemo()));
  const method = options?.method ?? "GET";
  if (method === "GET") {
    const state = read();
    return Promise.resolve(demoRequest(state, url, options, Date.now(), merchant));
  }
  return mutate(state => demoRequest(state, url, options, Date.now(), merchant));
}

export function initDemoControls() {
  const mode = document.querySelector("#demo-mode");
  const rush = document.querySelector("#demo-rush");
  if (!mode || !rush) return;
  mode.textContent = demoMode() ? "退出离线演示" : "开启离线演示";
  mode.addEventListener("click", () => {
    setDemoMode(!demoMode());
    location.reload();
  });
  rush.hidden = !demoMode();
  window.addEventListener("storage", event => {
    if (event.key === MODE_KEY) location.reload();
    if (!channel && event.key === STATE_KEY && demoMode()) announce();
  });
  if (!demoMode()) return;
  const syncStatus = () => {
    const on = read().rush;
    rush.textContent = on ? "暂停高峰模拟" : "开始高峰模拟";
    rush.setAttribute("aria-pressed", String(on));
  };
  syncStatus();
  listenDemo(syncStatus);
  listenDemo(() => window.onDemoUpdate?.());
  rush.addEventListener("click", () => mutate(state => {
    state.rush = !state.rush;
    state.lastTick = Date.now() - 3000;
    advanceRush(state, Date.now());
  }));
  setInterval(() => {
    if (read().rush) mutate(state => advanceRush(state, Date.now()));
  }, 3000);
}
