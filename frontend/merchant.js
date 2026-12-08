import { api, escapeHtml, initAuth, MERCHANTS, roleLabel, session, statusLabel, toast, updateUserBar } from "./common/api.js";
import { demoMode } from "./common/runtime.js";
import { initDemoControls } from "./common/demo.js";
import { subscribeQueues } from "./common/realtime.js";

// ===== 页面状态 =====
var CT = "merchant";
var MC = localStorage.getItem("_counter") || "C01"; // 当前窗口
let MF = "PAID";
let ordersVersion = 0;
let menuVersion = 0;
let pickupWindowsVersion = 0;
let inventoryVersion = 0;
let windowHoursVersion = 0;
let windowHoursConfig = { weeklyPeriods: [], paused: false, resumeAt: null, pauseReason: null };
let windowHoursSaving = false;
let merchantOrders = [];
let substitutionOrderId = null;
let substitutionItems = [];
let substitutionDishes = [];
const counters = Object.values(MERCHANTS).map(merchant => merchant.counter);
var DA_DISHES = []; // 菜品管理列表
var MA_DISHES = []; // 菜单发布菜品列表
var INVENTORY = [];

function splitValues(value) {
  return String(value || "").split(/[,，;；|]/).map(entry => entry.trim()).filter(Boolean);
}

function setDishAllergens(value) {
  const allergens = splitValues(value);
  const common = new Set(allergens.map(allergen => allergen.toLocaleLowerCase()));
  document.querySelectorAll("[data-common-allergen]").forEach(input => {
    input.checked = common.has(input.dataset.commonAllergen.toLocaleLowerCase());
  });
  const commonLabels = new Set([...document.querySelectorAll("[data-common-allergen]")]
    .map(input => input.dataset.commonAllergen.toLocaleLowerCase()));
  document.getElementById("df-allergens").value = allergens
    .filter(allergen => !commonLabels.has(allergen.toLocaleLowerCase())).join(", ");
}

function readDishAllergens() {
  const values = [
    ...[...document.querySelectorAll("[data-common-allergen]:checked")].map(input => input.dataset.commonAllergen),
    ...splitValues(document.getElementById("df-allergens").value)
  ];
  const seen = new Set();
  return values.filter(value => {
    const key = value.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(",");
}

function allergenInfoProvided(dish) {
  if (dish.allergenInfoProvided === true || dish.allergenInfoProvided === 1 || dish.allergenInfoProvided === "true") return true;
  if (dish.allergenInfoProvided === false || dish.allergenInfoProvided === 0 || dish.allergenInfoProvided === "false") return false;
  return splitValues(dish.allergens).length > 0;
}

function allergenDeclarationLabel(dish) {
  if (!allergenInfoProvided(dish)) return "过敏原信息未提供";
  const allergens = splitValues(dish.allergens);
  return allergens.length ? `已声明：${allergens.map(escapeHtml).join("、")}` : "已核对 · 未发现需声明的过敏原";
}

function readNutritionValue(id) {
  const value = document.getElementById(id).value;
  return value === "" ? null : Number(value);
}

// 初始化窗口选择器
document.getElementById("counter-select").value = MC;

// ===== 窗口切换 =====
function onCounterChange() {
  MC = document.getElementById("counter-select").value;
  localStorage.setItem("_counter", MC);
  updateCounterLabel();
  if (CT === "merchant") loadMerchantOrders();
  if (CT === "inventory") loadInventory();
  if (CT === "window-hours") loadWindowHoursSettings();
}

function syncMerchantScope() {
  const merchantId = !demoMode() && session.user?.role === "merchant"
    ? Number(session.user.merchantId) : null;
  const ownedCounter = merchantId ? MERCHANTS[merchantId]?.counter : null;
  if (ownedCounter) MC = ownedCounter;
  const select = document.getElementById("counter-select");
  select.value = MC;
  select.disabled = Boolean(ownedCounter);
  localStorage.setItem("_counter", MC);
  updateCounterLabel();
  if (CT === "window-hours") loadWindowHoursSettings();
}

function updateCounterLabel() {
  var labels = { C01: "C01 川味窗口", C02: "C02 粤式窗口", C03: "C03 面食窗口" };
  var el = document.getElementById("current-counter-label");
  if (el) el.textContent = labels[MC] || MC;
  const boardLink = document.getElementById("pickup-board-link");
  if (boardLink) boardLink.href = `screen.html?counter=${encodeURIComponent(MC)}`;
}

// ===== Tab 切换 =====
function switchTab(t) {
  CT = t;
  document.querySelectorAll(".tbi").forEach(function (e) { e.classList.toggle("ac", e.dataset.tab === t); });
  ["merchant", "inventory", "dishes-admin", "menu-admin", "window-hours", "profile"].forEach(function (id) {
    document.getElementById("tab-" + id).classList.toggle("hidden", id !== t);
  });
  if (t === "merchant") loadMerchantOrders();
  if (t === "inventory") loadInventory();
  if (t === "dishes-admin") loadDishesAdmin();
  if (t === "menu-admin") loadMenuDishSelect();
  if (t === "window-hours") loadWindowHoursSettings();
  if (t === "profile") renderProfile();
}

// ===== 登录成功回调 =====
function onLoginSuccess() {
  syncMerchantScope();
  updateCounterLabel();
  if (CT === "merchant") loadMerchantOrders();
  if (CT === "inventory") loadInventory();
  if (CT === "dishes-admin") loadDishesAdmin();
  if (CT === "menu-admin") loadMenuDishSelect();
  if (CT === "window-hours") loadWindowHoursSettings();
  if (CT === "profile") renderProfile();
}

// ===== 商家 - 订单管理 =====
async function loadMerchantOrders() {
  const request = ++ordersVersion;
  if (!session.user && !demoMode()) {
    document.getElementById("merchant-order-list").innerHTML = '<p class="em">请先登录</p>';
    return;
  }
  const merchantId = Object.keys(MERCHANTS).find(id => MERCHANTS[id].counter === MC);
  const result = await api(`/api/order/orders?page=1&size=100&merchantId=${merchantId}`);
  if (request !== ordersVersion || (!session.user && !demoMode()) || CT !== "merchant") return;
  if (result.code !== 0) {
    document.getElementById("merchant-order-list").textContent = result.message;
    return;
  }
  merchantOrders = result.data.records || [];
  renderQueueSummary(merchantOrders);
  const acceptedStatuses = MF === "CLOSED" ? ["CANCELLED", "TIMEOUT_CLOSED"] : [MF];
  renderMerchantOrders(merchantOrders.filter(order => order.counterId === MC && acceptedStatuses.includes(order.status)));
  await loadPickupWindowCapacity(merchantId);
}

function currentMerchantId() {
  if (!demoMode() && session.user?.role === "merchant" && session.user.merchantId) {
    return String(session.user.merchantId);
  }
  return Object.keys(MERCHANTS).find(id => MERCHANTS[id].counter === MC);
}

const WINDOW_HOURS_DAYS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];

function windowHoursMerchantId() {
  if (demoMode()) return currentMerchantId();
  return session.user?.role === "merchant" && session.user.merchantId
    ? String(session.user.merchantId) : null;
}

function windowTimeValue(value) {
  return String(value || "").slice(0, 5);
}

function renderWindowPeriod(day, period = {}) {
  const label = WINDOW_HOURS_DAYS[day - 1];
  const openTime = windowTimeValue(period.openTime ?? period.startTime);
  const closeTime = windowTimeValue(period.closeTime ?? period.endTime);
  return `<div class="wh-period" data-day="${day}">
    <input type="time" value="${escapeHtml(openTime)}" aria-label="${label}开始时间">
    <span>至</span>
    <input type="time" value="${escapeHtml(closeTime)}" aria-label="${label}结束时间">
    <button class="wh-remove" type="button" onclick="removeWindowPeriod(this)" aria-label="删除${label}营业时段">删除</button>
  </div>`;
}

function renderWindowWeek(periods = []) {
  const grouped = Array.from({ length: 7 }, () => []);
  (Array.isArray(periods) ? periods : []).forEach(period => {
    const day = Number(period.dayOfWeek ?? period.day);
    if (day >= 1 && day <= 7) grouped[day - 1].push(period);
  });
  document.getElementById("window-hours-weekly").innerHTML = grouped.map((dayPeriods, index) => {
    const day = index + 1;
    const rows = dayPeriods.length ? dayPeriods.map(period => renderWindowPeriod(day, period)).join("") : renderWindowPeriod(day);
    return `<section class="wh-day" data-day="${day}">
      <div class="wh-day-head"><strong>${WINDOW_HOURS_DAYS[index]}</strong>
        <button class="bt bt-o bt-sm wh-add" type="button" onclick="addWindowPeriod(${day})">+ 添加时段</button>
      </div>
      <div class="wh-periods">${rows}</div>
    </section>`;
  }).join("");
}

function renderWindowHoursSummary(config = {}) {
  const summary = document.getElementById("window-hours-summary");
  const paused = config.paused === true || config.status === "PAUSED";
  const details = [];
  if (paused) {
    details.push("临时暂停接单");
    if (config.resumeAt) details.push(`预计恢复：${String(config.resumeAt).replace("T", " ").slice(0, 16)}`);
    if (config.pauseReason) details.push(`说明：${config.pauseReason}`);
  } else if (config.status === "OPEN") {
    details.push(config.acceptingOrders === false ? "当前营业时段暂不接单" : "当前营业中，正在接单");
  } else if (config.status === "CLOSED") {
    details.push("当前未营业");
  } else {
    details.push("当前未暂停接单，学生端会按当日时段显示营业状态。");
  }
  if (config.nextOpenAt) details.push(`下一次营业：${String(config.nextOpenAt).replace("T", " ").slice(0, 16)}`);
  summary.textContent = details.join(" · ");
  document.getElementById("window-hours-pause-button").classList.toggle("hidden", paused);
  document.getElementById("window-hours-resume-button").classList.toggle("hidden", !paused);
  document.getElementById("window-hours-resume-at").value = config.resumeAt
    ? String(config.resumeAt).slice(0, 16) : "";
  document.getElementById("window-hours-pause-reason").value = config.pauseReason || "";
}

async function loadWindowHoursSettings() {
  const request = ++windowHoursVersion;
  const notice = document.getElementById("window-hours-notice");
  const merchantId = windowHoursMerchantId();
  if (!merchantId) {
    notice.textContent = session.user
      ? "当前账号不是商家账号，请使用商家账号登录后管理营业时间。"
      : "请先使用商家账号登录后管理营业时间。";
    document.getElementById("window-hours-summary").textContent = "";
    document.getElementById("window-hours-weekly").replaceChildren();
    return;
  }
  notice.textContent = "正在读取窗口设置…";
  const result = await api(`/api/menu/merchants/${encodeURIComponent(merchantId)}/window-hours`);
  if (request !== windowHoursVersion || CT !== "window-hours") return;
  if (result?.code !== 0 || !result.data) {
    notice.textContent = `营业时间加载失败：${result?.message || "请稍后刷新重试"}`;
    return;
  }
  windowHoursConfig = { weeklyPeriods: [], paused: false, ...result.data };
  const merchantName = MERCHANTS[merchantId]?.name || `窗口 #${merchantId}`;
  notice.textContent = `已加载${merchantName}设置。修改时段后请保存；临时暂停会立即影响新订单。`;
  renderWindowWeek(windowHoursConfig.weeklyPeriods);
  renderWindowHoursSummary(windowHoursConfig);
}

function addWindowPeriod(day) {
  const periods = document.querySelector(`.wh-day[data-day="${day}"] .wh-periods`);
  if (periods) periods.insertAdjacentHTML("beforeend", renderWindowPeriod(day));
}

function removeWindowPeriod(button) {
  const row = button.closest(".wh-period");
  if (!row) return;
  const day = Number(row.dataset.day);
  const periods = row.parentElement;
  row.remove();
  if (!periods.children.length) periods.insertAdjacentHTML("beforeend", renderWindowPeriod(day));
}

function readWindowPeriods() {
  const periods = [];
  for (const row of document.querySelectorAll("#window-hours-weekly .wh-period")) {
    const [openInput, closeInput] = row.querySelectorAll('input[type="time"]');
    const openTime = openInput.value;
    const closeTime = closeInput.value;
    if (!openTime && !closeTime) continue;
    const dayOfWeek = Number(row.dataset.day);
    if (!openTime || !closeTime) {
      toast(`${WINDOW_HOURS_DAYS[dayOfWeek - 1]}请同时填写开始和结束时间`, "er");
      return null;
    }
    if (openTime >= closeTime) {
      toast(`${WINDOW_HOURS_DAYS[dayOfWeek - 1]}的结束时间必须晚于开始时间`, "er");
      return null;
    }
    periods.push({ dayOfWeek, openTime, closeTime });
  }
  periods.sort((left, right) => left.dayOfWeek - right.dayOfWeek || left.openTime.localeCompare(right.openTime));
  for (let index = 1; index < periods.length; index++) {
    const previous = periods[index - 1];
    const current = periods[index];
    if (previous.dayOfWeek === current.dayOfWeek && current.openTime < previous.closeTime) {
      toast(`${WINDOW_HOURS_DAYS[current.dayOfWeek - 1]}的营业时段不能重叠`, "er");
      return null;
    }
  }
  return periods;
}

async function putWindowHours(payload, successMessage) {
  const merchantId = windowHoursMerchantId();
  if (!merchantId) {
    toast("请使用商家账号登录后再操作", "er");
    return false;
  }
  if (windowHoursSaving) return false;
  windowHoursSaving = true;
  document.querySelectorAll("#tab-window-hours button").forEach(button => { button.disabled = true; });
  const result = await api(`/api/menu/merchants/${encodeURIComponent(merchantId)}/window-hours`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
  windowHoursSaving = false;
  document.querySelectorAll("#tab-window-hours button").forEach(button => { button.disabled = false; });
  if (result?.code !== 0) {
    toast(result?.message || "保存失败，请稍后重试", "er");
    return false;
  }
  windowHoursConfig = { ...payload, ...(result.data && typeof result.data === "object" ? result.data : {}) };
  renderWindowWeek(windowHoursConfig.weeklyPeriods || []);
  renderWindowHoursSummary(windowHoursConfig);
  document.getElementById("window-hours-notice").textContent = successMessage;
  toast(successMessage, "ok");
  return true;
}

async function saveWindowHours() {
  const weeklyPeriods = readWindowPeriods();
  if (!weeklyPeriods) return;
  const paused = windowHoursConfig.paused === true || windowHoursConfig.status === "PAUSED";
  const resumeAt = paused ? document.getElementById("window-hours-resume-at").value || windowHoursConfig.resumeAt || null : null;
  const pauseReason = paused ? document.getElementById("window-hours-pause-reason").value.trim() || windowHoursConfig.pauseReason || null : null;
  await putWindowHours({ weeklyPeriods, paused, resumeAt, pauseReason }, "每周营业时段已保存");
}

async function setWindowPaused(paused) {
  const weeklyPeriods = readWindowPeriods();
  if (!weeklyPeriods) return;
  let resumeAt = null;
  let pauseReason = null;
  if (paused) {
    resumeAt = document.getElementById("window-hours-resume-at").value;
    pauseReason = document.getElementById("window-hours-pause-reason").value.trim();
    if (!resumeAt || new Date(resumeAt).getTime() <= Date.now()) {
      toast("请填写未来的预计恢复时间", "er");
      return;
    }
    if (!pauseReason) {
      toast("请填写临时暂停说明", "er");
      return;
    }
  }
  await putWindowHours({ weeklyPeriods, paused, resumeAt, pauseReason }, paused ? "窗口已暂停接单" : "窗口已恢复接单");
}

async function loadInventory() {
  const request = ++inventoryVersion;
  if (!session.user && !demoMode()) {
    document.getElementById("inventory-list").innerHTML = '<p class="em">请先登录</p>';
    return;
  }
  const merchantId = currentMerchantId();
  const lowStock = document.getElementById("inventory-low-stock").checked;
  const result = await api(`/api/menu/inventory?merchantId=${merchantId}&lowStock=${lowStock}`);
  if (request !== inventoryVersion || CT !== "inventory") return;
  if (result.code !== 0) {
    document.getElementById("inventory-list").innerHTML = `<div class="em"><p>库存加载失败：${escapeHtml(result.message || "未知错误")}</p></div>`;
    return;
  }
  INVENTORY = Array.isArray(result.data) ? result.data : result.data?.records || result.data?.items || [];
  const labels = { C01: "C01 川味窗口", C02: "C02 粤式窗口", C03: "C03 面食窗口" };
  document.getElementById("inventory-counter-label").textContent = labels[MC] || MC;
  renderInventory();
}

function timeInputValue(value) {
  return String(value || "").slice(0, 5);
}

function renderInventory() {
  const container = document.getElementById("inventory-list");
  if (!INVENTORY.length) {
    container.innerHTML = '<div class="em"><div class="ic">🥡</div><p>今日菜单暂无库存记录</p></div>';
    return;
  }
  container.innerHTML = INVENTORY.map(item => {
    const id = Number(item.dishId);
    const stock = Math.max(0, Number(item.stockLeft) || 0);
    const soldOut = item.soldOut === true || stock === 0;
    const available = item.available !== false && stock > 0;
    const status = available ? "正在售卖" : soldOut ? "已售罄" : "暂未开放";
    const statusClass = available ? "" : "sold-out";
    const history = item.history || [];
    const historyRows = history.length ? history.map(entry => `<tr>
      <td>${escapeHtml(entry.timestamp || entry.createdAt || "")}</td>
      <td>${escapeHtml(entry.operator || (entry.operatorId ? `操作人 #${entry.operatorId}` : "未知操作人"))}</td>
      <td>${escapeHtml(entry.action || entry.type || "库存调整")}</td>
      <td>${escapeHtml(entry.reason || "未填写")}</td>
      <td>${Number(entry.stockBefore ?? 0)} → ${Number(entry.stockAfter ?? entry.currentStock ?? 0)}</td>
    </tr>`).join("") : '<tr><td colspan="5">暂无调整记录</td></tr>';
    return `<article class="oc inventory-card" data-inventory-dish="${id}">
      <div class="oh"><strong>${escapeHtml(item.dishName || item.name || `菜品 #${id}`)}</strong><strong>剩余 ${stock} 份</strong></div>
      <p class="od"><span class="inventory-status ${statusClass}">${status}</span> · 预警阈值 ${Number(item.threshold ?? 5)}${item.replenishmentSuggested ? " · 建议补货" : ""}</p>
      <p class="od">供应时段：${escapeHtml(timeInputValue(item.availabilityFrom) || "随时")}${item.availabilityUntil ? `–${escapeHtml(timeInputValue(item.availabilityUntil))}` : ""}</p>
      <div class="inventory-controls">
        <form onsubmit="saveInventoryQuantity(event,${id})">
          <label for="inventory-stock-${id}">设置剩余库存</label>
          <input id="inventory-stock-${id}" name="stockLeft" value="${stock}" type="number" min="0" max="100000" step="1" required>
          <input class="inventory-reason" name="reason" maxlength="200" placeholder="调整原因" required>
          <button class="bt bt-i bt-sm" type="submit">保存数量</button>
        </form>
        <form onsubmit="restockInventory(event,${id})">
          <label for="inventory-restock-${id}">补货数量</label>
          <input id="inventory-restock-${id}" name="quantity" value="10" type="number" min="1" max="100000" step="1" required>
          <input class="inventory-reason" name="reason" maxlength="200" placeholder="补货原因" required>
          <button class="bt bt-s bt-sm" type="submit">确认补货</button>
        </form>
        <form onsubmit="saveAvailability(event,${id})">
          <label>供应时段</label>
          <input aria-label="开始供应时间" name="availableFrom" type="time" value="${escapeHtml(timeInputValue(item.availabilityFrom))}" required>
          <span>至</span>
          <input aria-label="停止供应时间" name="availableUntil" type="time" value="${escapeHtml(timeInputValue(item.availabilityUntil))}" required>
          <input class="inventory-reason" name="reason" maxlength="200" placeholder="时段调整原因" required>
          <button class="bt bt-i bt-sm" type="submit">保存时段</button>
        </form>
      </div>
      <div class="ab" style="margin-top:10px">
        <button class="bt ${soldOut ? "bt-s" : "bt-w"} bt-sm" type="button" onclick="setSoldOut(${id},${!soldOut})">${soldOut ? "恢复售卖" : "标记售罄"}</button>
        <button class="bt bt-o bt-sm" type="button" onclick="toggleInventoryHistory(${id})">查看调整记录</button>
      </div>
      ${item.historyOpen ? `<div class="inventory-history"><strong>当前库存 ${stock} 份</strong><table><thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>原因</th><th>库存变化</th></tr></thead><tbody>${historyRows}</tbody></table></div>` : ""}
    </article>`;
  }).join("");
}

async function submitInventoryChange(id, endpoint, method, body, button) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const result = await api(`/api/menu/inventory/${id}/${endpoint}`, { method, body: JSON.stringify(body) });
    if (result.code !== 0) { toast(result.message || "库存更新失败", "er"); return; }
    toast("库存信息已更新");
    await loadInventory();
  } finally {
    if (button) button.disabled = false;
  }
}

function saveInventoryQuantity(event, id) {
  event.preventDefault();
  const form = event.currentTarget;
  const stockLeft = form.elements.stockLeft.valueAsNumber;
  const reason = form.elements.reason.value.trim();
  if (!Number.isSafeInteger(stockLeft) || stockLeft < 0 || !reason) return;
  return submitInventoryChange(id, "quantity", "PUT", { stockLeft, reason }, form.querySelector("button"));
}

function restockInventory(event, id) {
  event.preventDefault();
  const form = event.currentTarget;
  const quantity = form.elements.quantity.valueAsNumber;
  const reason = form.elements.reason.value.trim();
  if (!Number.isSafeInteger(quantity) || quantity < 1 || !reason) return;
  return submitInventoryChange(id, "restock", "POST", { quantity, reason }, form.querySelector("button"));
}

function saveAvailability(event, id) {
  event.preventDefault();
  const form = event.currentTarget;
  const availableFrom = form.elements.availableFrom.value;
  const availableUntil = form.elements.availableUntil.value;
  const reason = form.elements.reason.value.trim();
  if (!availableFrom || !availableUntil || availableFrom >= availableUntil || !reason) {
    toast("请填写有效供应时段和调整原因", "er");
    return;
  }
  return submitInventoryChange(id, "availability", "PUT", { availableFrom, availableUntil, reason }, form.querySelector("button"));
}

async function setSoldOut(id, soldOut) {
  const reason = window.prompt(soldOut ? "标记售罄原因" : "恢复售卖原因");
  if (!reason?.trim()) return;
  return submitInventoryChange(id, "sold-out", "PUT", { soldOut, reason: reason.trim() });
}

async function toggleInventoryHistory(id) {
  const item = INVENTORY.find(entry => Number(entry.dishId) === id);
  if (!item) return;
  if (!item.historyOpen && !item.historyLoaded) {
    const result = await api(`/api/menu/inventory/${id}/history`);
    if (result.code !== 0) { toast(result.message || "调整记录加载失败", "er"); return; }
    item.history = result.data?.records || [];
    item.historyLoaded = true;
    item.stockLeft = result.data?.currentStock ?? item.stockLeft;
  }
  item.historyOpen = !item.historyOpen;
  renderInventory();
}

function filterMerchant(status) {
  MF = status;
  const filters = ["PAID", "PREPARING", "READY_FOR_PICKUP", "COMPLETED", "CLOSED"];
  document.querySelectorAll("#msf button").forEach((button, index) => button.classList.toggle("ac", filters[index] === status));
  loadMerchantOrders();
}

function renderOrderItems(o) {
  if (!o.items || o.items.length === 0) return "";
  return '<div class="oitems">' + o.items.map(function (it) {
    return `<span>${escapeHtml(it.dishNameSnapshot)} × ${Number(it.quantity)}</span>`;
  }).join("、") + '</div>';
}

function renderQueueSummary(orders) {
  const counts = {
    PAID: orders.filter(order => order.status === "PAID").length,
    PREPARING: orders.filter(order => order.status === "PREPARING").length,
    READY_FOR_PICKUP: orders.filter(order => order.status === "READY_FOR_PICKUP").length
  };
  document.getElementById("merchant-queue-summary").innerHTML =
    `<span>待制作 ${counts.PAID}</span><span>制作中 ${counts.PREPARING}</span><span>待取餐 ${counts.READY_FOR_PICKUP}</span>`;
}

function renderMerchantOrders(os) {
  var div = document.getElementById("merchant-order-list");
  if (os.length === 0) { div.innerHTML = '<div class="em"><div class="ic">📦</div><p>暂无此类订单</p></div>'; return; }
  div.innerHTML = os.map(function (o) {
    var html = '<div class="oc"><div class="oh"><span><span class="oi">#' + Number(o.id) + '</span> <span class="os s-' + escapeHtml(o.status) + '">' + escapeHtml(statusLabel(o.status)) + '</span></span><span style="font-weight:700;color:var(--p)">¥' + (o.totalCents / 100).toFixed(2) + '</span></div>';
    html += '<div class="od">用户 #' + escapeHtml(o.userId || "?") + " | 窗口 " + escapeHtml(o.counterId || "—");
    if (o.pickupWindow) html += ' | 预约 ' + escapeHtml(o.pickupWindow.replace("-", "–"));
    if (o.pickupCode) html += ' | <span class="pc">' + escapeHtml(o.pickupCode) + '</span>';
    html += '</div>';
    html += renderOrderItems(o);
    if (o.cancelReason) html += `<p class="od">处理说明：${escapeHtml(o.cancelReason)}</p>`;
    html += '<div class="ab">' + merchantActions(o) + '</div></div>';
    return html;
  }).join("");
}

function merchantActions(order) {
  const id = Number(order.id);
  const actions = [];
  if (order.status === "PAID") actions.push(`<button class="bt bt-i bt-sm" onclick="merchantOp(this,${id},'accept')">开始制作</button>`);
  if (order.status === "PREPARING") actions.push(`<button class="bt bt-s bt-sm" onclick="merchantOp(this,${id},'ready')">做好了，通知取餐</button>`);
  if (["PAID", "PREPARING"].includes(order.status)) {
    actions.push(`<button class="bt bt-o bt-sm" onclick="openSubstituteForm(${id})">提供替代菜品</button>`);
    actions.push(`<button class="bt bt-g bt-sm" onclick="cancelUnavailableOrder(this,${id})">缺货取消订单</button>`);
  }
  return actions.join("");
}

async function merchantOp(button, id, action) {
  button.disabled = true;
  try {
    const result = await api(`/api/order/orders/${id}/${action}`, { method: "PUT" });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    toast(action === "ready" && result.data.pickupCode
      ? `订单已备好，取餐码 ${result.data.pickupCode}`
      : statusLabel(result.data.status));
    await loadMerchantOrders();
  } finally {
    button.disabled = false;
  }
}

async function loadPickupWindowCapacity(merchantId) {
  const request = ++pickupWindowsVersion;
  const container = document.getElementById("pickup-window-capacity");
  const result = await api(`/api/order/orders/pickup-windows?merchantId=${merchantId}`);
  if (request !== pickupWindowsVersion || MC !== MERCHANTS[merchantId]?.counter || CT !== "merchant") return;
  if (result.code !== 0) {
    container.innerHTML = `<p class="od">${escapeHtml(result.message || "取餐时段暂不可用")}</p>`;
    return;
  }
  const slots = result.data.slots || [];
  if (slots.length === 0) {
    container.innerHTML = '<p class="od">今日没有可预约的取餐时段</p>';
    return;
  }
  container.innerHTML = slots.map(slot => `
    <article class="pickup-slot">
      <strong>${escapeHtml(slot.label || `${slot.start}–${slot.end}`)}</strong>
      <p>已预约 ${Math.max(0, Number(slot.capacity) - Number(slot.remaining))} · 剩余 ${Number(slot.remaining)}</p>
      <form class="window-capacity-form" data-window="${escapeHtml(slot.value)}">
        <label for="capacity-${escapeHtml(slot.value)}">容量</label>
        <input id="capacity-${escapeHtml(slot.value)}" name="capacity" type="number" min="1" max="500" step="1" value="${Number(slot.capacity)}" required>
        <button class="bt bt-i bt-sm" type="submit">保存</button>
      </form>
    </article>`).join("");
  container.querySelectorAll(".window-capacity-form").forEach(form => {
    form.addEventListener("submit", updatePickupWindowCapacity);
  });
}

async function updatePickupWindowCapacity(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  const capacity = form.elements.capacity.valueAsNumber;
  if (button.disabled || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 500) return;
  const merchantId = Object.keys(MERCHANTS).find(id => MERCHANTS[id].counter === MC);
  button.disabled = true;
  try {
    const result = await api(`/api/order/orders/pickup-windows?merchantId=${merchantId}`, {
      method: "PUT",
      body: JSON.stringify({ pickupWindow: form.dataset.window, capacity })
    });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    toast("取餐时段容量已更新");
    await loadMerchantOrders();
  } finally {
    button.disabled = false;
  }
}

async function openSubstituteForm(orderId) {
  const order = merchantOrders.find(entry => Number(entry.id) === orderId);
  if (!order) { toast("订单已更新，请刷新后重试", "er"); return; }
  const merchantId = order.merchantId || Object.keys(MERCHANTS).find(id => MERCHANTS[id].counter === MC);
  const menu = await api(`/api/menu/daily?merchantId=${merchantId}`);
  if (menu.code !== 0) { toast(menu.message || "无法加载今日菜单", "er"); return; }
  substitutionOrderId = orderId;
  substitutionItems = order.items || [];
  substitutionDishes = (menu.data.items || []).filter(dish => Number(dish.stockLeft) > 0);
  if (substitutionItems.length === 0 || substitutionDishes.length < 2) {
    toast("没有可用的替代菜品", "er");
    return;
  }
  const originalSelect = document.getElementById("substitute-original");
  originalSelect.innerHTML = substitutionItems.map((item, index) =>
    `<option value="${Number(item.dishId)}" ${index === 0 ? "selected" : ""}>${escapeHtml(item.dishNameSnapshot)} × ${Number(item.quantity)}</option>`
  ).join("");
  originalSelect.onchange = renderSubstituteChoices;
  renderSubstituteChoices();
  document.getElementById("substitute-modal").classList.remove("hidden");
}

function renderSubstituteChoices() {
  const originalId = Number(document.getElementById("substitute-original").value);
  const choices = substitutionDishes.filter(dish => Number(dish.dishId) !== originalId);
  document.getElementById("substitute-replacement").innerHTML = choices.map(dish =>
    `<option value="${Number(dish.dishId)}">${escapeHtml(dish.dishName)} · 余 ${Number(dish.stockLeft)}</option>`
  ).join("");
}

function hideSubstituteForm() {
  document.getElementById("substitute-modal").classList.add("hidden");
  substitutionOrderId = null;
}

async function saveSubstitution() {
  const originalDishId = Number(document.getElementById("substitute-original").value);
  const substituteDishId = Number(document.getElementById("substitute-replacement").value);
  const button = document.getElementById("save-substitute");
  if (!substitutionOrderId || !originalDishId || !substituteDishId || button.disabled) return;
  button.disabled = true;
  try {
    const result = await api(`/api/order/orders/${substitutionOrderId}/substitute`, {
      method: "PUT", body: JSON.stringify({ dishId: originalDishId, substituteDishId })
    });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    hideSubstituteForm();
    toast("替代方案已发送给顾客");
    await loadMerchantOrders();
  } finally {
    button.disabled = false;
  }
}

async function cancelUnavailableOrder(button, orderId) {
  if (!window.confirm("确认将此订单标记为缺货并取消？顾客会收到取消状态。")) return;
  const reason = window.prompt("给顾客的说明", "菜品暂时售罄，商家已取消订单");
  if (reason === null || !reason.trim() || button.disabled) return;
  button.disabled = true;
  try {
    const result = await api(`/api/order/orders/${orderId}/cancel?reason=${encodeURIComponent(reason.trim())}`, {
      method: "PUT"
    });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    toast("订单已取消，顾客可在订单记录中查看说明");
    await loadMerchantOrders();
  } finally {
    button.disabled = false;
  }
}

async function callPickup(button) {
  if (!session.user && !demoMode()) { window.showLogin(); return; }
  button.disabled = true;
  const counter = MC;
  try {
    const result = await api(`/api/pickup/queues/${encodeURIComponent(counter)}/call`, { method: "POST" });
    if (result.code !== 0) { toast(result.message || "等待队列为空", "er"); return; }
    toast(`请 ${result.data.pickupCode} 到 ${counter} 窗口取餐`);
    await loadMerchantOrders();
  } finally {
    button.disabled = false;
  }
}

async function verifyPickup(event) {
  event.preventDefault();
  if (!session.user && !demoMode()) { window.showLogin(); return; }
  const input = document.getElementById("pickup-code");
  const button = event.submitter || event.currentTarget.querySelector("button");
  const pickupCode = input.value.trim();
  if (!pickupCode || button.disabled) return;
  button.disabled = true;
  try {
    const result = await api("/api/pickup/pickups/verify", {
      method: "POST", body: JSON.stringify({ pickupCode, counterId: MC })
    });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    input.value = "";
    toast("取餐核销成功");
    await loadMerchantOrders();
  } finally {
    button.disabled = false;
  }
}

// ===== 菜品管理 =====
async function loadDishesAdmin() {
  const request = ++menuVersion;
  if (!session.user && !demoMode()) { toast("请先登录", "er"); window.showLogin(); return; }
  var mid = document.getElementById("da-merchant").value;
  var url = mid ? "/api/menu/dishes?merchantId=" + mid + "&size=50" : "/api/menu/dishes?size=50";
  var d = await api(url);
  if (request !== menuVersion) return;
  if (d.code !== 0) { document.getElementById("dish-admin-list").innerHTML = '<div class="em"><p>加载失败：' + escapeHtml(d.message || "") + '</p></div>'; return; }
  const dishes = d.data.records || d.data || [];
  const stock = await Promise.all(dishes.map(dish => api(`/api/menu/dishes/${Number(dish.id)}/stock`)));
  if (request !== menuVersion || (!session.user && !demoMode())) return;
  DA_DISHES = dishes.map((dish, index) => ({ ...dish, inventory: stock[index]?.data }));
  renderDishesAdmin();
}

function renderDishesAdmin() {
  var div = document.getElementById("dish-admin-list");
  if (DA_DISHES.length === 0) { div.innerHTML = '<div class="em"><div class="ic">🍲</div><p>暂无菜品，请先添加</p></div>'; return; }
  div.innerHTML = DA_DISHES.map(dish => {
    const onShelf = dish.onShelf === 1;
    const id = Number(dish.id);
    const name = escapeHtml(dish.name);
    const merchant = escapeHtml(MERCHANTS[dish.merchantId]?.name);
    const ingredients = splitValues(dish.ingredients);
    const inventory = dish.inventory;
    const nutrition = [
      dish.caloriesKcal == null ? "" : `${dish.caloriesKcal} 千卡`,
      dish.proteinGrams == null ? "" : `蛋白质 ${dish.proteinGrams} 克`,
      dish.carbsGrams == null ? "" : `碳水 ${dish.carbsGrams} 克`,
      dish.fatGrams == null ? "" : `脂肪 ${dish.fatGrams} 克`,
      dish.fiberGrams == null ? "" : `纤维 ${dish.fiberGrams} 克`,
      dish.sodiumMg == null ? "" : `钠 ${dish.sodiumMg} 毫克`,
      dish.sugarGrams == null ? "" : `糖 ${dish.sugarGrams} 克`
    ].filter(Boolean);
    const stock = inventory ? `
      <form class="pickup-form" onsubmit="updateStock(event,${id})">
        <label for="stock-${id}">可售库存</label>
        <input id="stock-${id}" name="stockLeft" value="${Number(inventory.stockLeft)}" type="number" min="0" max="100000" step="1" required>
        <input name="reason" maxlength="200" placeholder="调整原因" required>
        <button class="bt bt-i bt-sm" type="submit">更新库存</button>
        ${inventory.replenishmentSuggested ? '<strong class="stock-warning">建议补货</strong>' : ""}
      </form>` : '<p class="od">当前没有库存数据</p>';
    return `<article class="oc">
      <div class="oh"><strong>${name} <small>${merchant}</small></strong><strong>¥${(dish.priceCents / 100).toFixed(2)}</strong></div>
      <p class="od">${onShelf ? "上架中" : "已下架"} · 库存预警阈值 ${Number(dish.threshold ?? 5)}</p>
      <p class="od">食材与配料：${ingredients.length ? ingredients.map(escapeHtml).join("、") : "未填写"}</p>
      <p class="od">过敏原声明：${allergenDeclarationLabel(dish)}</p>
      <p class="od">饮食标签：${splitValues(dish.dietaryTags).map(escapeHtml).join("、") || "未填写"}</p>
      <p class="od">营养：${nutrition.length ? nutrition.map(escapeHtml).join(" · ") : "未填写"}</p>
      ${stock}
      <div class="ab">
        <button class="bt bt-i bt-sm" onclick="editDish(${id})">编辑</button>
        <button class="bt bt-g bt-sm" onclick="toggleShelf(${id},${onShelf ? 0 : 1})">${onShelf ? "下架" : "上架"}</button>
      </div>
    </article>`;
  }).join("");
}

async function updateStock(event, id) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  const stockLeft = form.elements.stockLeft.valueAsNumber;
  const reason = form.elements.reason.value.trim();
  if (button.disabled || !Number.isSafeInteger(stockLeft) || stockLeft < 0 || !reason) return;
  button.disabled = true;
  try {
    const result = await api(`/api/menu/inventory/${id}/quantity`, {
      method: "PUT", body: JSON.stringify({ stockLeft, reason })
    });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    toast("可售库存已更新");
    await loadDishesAdmin();
  } finally {
    button.disabled = false;
  }
}

function showDishForm() {
  document.getElementById("dish-form-title").textContent = "新增菜品";
  document.getElementById("df-id").value = "";
  document.getElementById("df-name").value = "";
  document.getElementById("df-price").value = "";
  document.getElementById("df-merchant").value = "1";
  document.getElementById("df-threshold").value = "5";
  document.getElementById("df-ingredients").value = "";
  setDishAllergens("");
  document.getElementById("df-allergen-info-provided").checked = false;
  document.getElementById("df-dietary-tags").value = "";
  ["df-calories", "df-protein", "df-carbs", "df-fat", "df-fiber", "df-sodium", "df-sugar"]
    .forEach(id => { document.getElementById(id).value = ""; });
  document.getElementById("dish-form-modal").classList.remove("hidden");
}

function hideDishForm() { document.getElementById("dish-form-modal").classList.add("hidden"); }

function editDish(id) {
  var di = DA_DISHES.find(function (d) { return d.id === id; });
  if (!di) { toast("菜品不存在", "er"); return; }
  document.getElementById("dish-form-title").textContent = "编辑菜品";
  document.getElementById("df-id").value = di.id;
  document.getElementById("df-name").value = di.name;
  document.getElementById("df-price").value = di.priceCents;
  document.getElementById("df-merchant").value = di.merchantId;
  document.getElementById("df-threshold").value = di.threshold || 5;
  document.getElementById("df-ingredients").value = di.ingredients || "";
  setDishAllergens(di.allergens || "");
  document.getElementById("df-allergen-info-provided").checked = allergenInfoProvided(di);
  document.getElementById("df-dietary-tags").value = di.dietaryTags || "";
  document.getElementById("df-calories").value = di.caloriesKcal ?? "";
  document.getElementById("df-protein").value = di.proteinGrams ?? "";
  document.getElementById("df-carbs").value = di.carbsGrams ?? "";
  document.getElementById("df-fat").value = di.fatGrams ?? "";
  document.getElementById("df-fiber").value = di.fiberGrams ?? "";
  document.getElementById("df-sodium").value = di.sodiumMg ?? "";
  document.getElementById("df-sugar").value = di.sugarGrams ?? "";
  document.getElementById("dish-form-modal").classList.remove("hidden");
}

async function saveDish() {
  var id = document.getElementById("df-id").value;
  const allergens = readDishAllergens();
  const hasAllergenDeclaration = document.getElementById("df-allergen-info-provided").checked;
  if (allergens && !hasAllergenDeclaration) {
    toast("填写了过敏原时，请勾选已核对过敏原信息", "er");
    return;
  }
  var body = {
    merchantId: parseInt(document.getElementById("df-merchant").value),
    name: document.getElementById("df-name").value.trim(),
    priceCents: parseInt(document.getElementById("df-price").value),
    threshold: parseInt(document.getElementById("df-threshold").value) || 5,
    ingredients: document.getElementById("df-ingredients").value.trim(),
    allergens,
    allergenInfoProvided: hasAllergenDeclaration,
    dietaryTags: document.getElementById("df-dietary-tags").value.trim(),
    caloriesKcal: readNutritionValue("df-calories"),
    proteinGrams: readNutritionValue("df-protein"),
    carbsGrams: readNutritionValue("df-carbs"),
    fatGrams: readNutritionValue("df-fat"),
    fiberGrams: readNutritionValue("df-fiber"),
    sodiumMg: readNutritionValue("df-sodium"),
    sugarGrams: readNutritionValue("df-sugar")
  };
  if (!body.name || !body.priceCents) { toast("请填写菜品名称和价格", "er"); return; }
  var d;
  if (id) {
    d = await api("/api/menu/dishes/" + id, { method: "PUT", body: JSON.stringify(body) });
  } else {
    d = await api("/api/menu/dishes", { method: "POST", body: JSON.stringify(body) });
  }
  if (d.code !== 0) { toast(d.message, "er"); return; }
  toast(id ? "菜品已更新" : "菜品已创建", "ok");
  hideDishForm();
  loadDishesAdmin();
}

async function toggleShelf(id, onShelf) {
  var d = await api("/api/menu/dishes/" + id + "/on-shelf", { method: "PUT" });
  if (d.code !== 0) { toast(d.message, "er"); return; }
  toast(onShelf ? "菜品已上架" : "菜品已下架", "ok");
  loadDishesAdmin();
}

// ===== 菜单发布 =====
function onPublishMerchantChange() { loadMenuDishSelect(); }

async function loadMenuDishSelect() {
  if (!session.user && !demoMode()) { toast("请先登录", "er"); window.showLogin(); return; }
  document.getElementById("ma-date").value = new Date().toISOString().split("T")[0];
  var d = await api("/api/menu/dishes?onShelf=1&size=100");
  if (d.code !== 0) { document.getElementById("menu-dish-select").innerHTML = '<div class="em"><p>加载失败：' + escapeHtml(d.message || "") + '</p></div>'; return; }
  MA_DISHES = (d.data.records || d.data || []);
  renderMenuDishSelect();
}

function renderMenuDishSelect() {
  var mid = parseInt(document.getElementById("ma-merchant").value);
  var filtered = MA_DISHES.filter(function (di) { return di.merchantId === mid; });
  var div = document.getElementById("menu-dish-select");
  if (filtered.length === 0) { div.innerHTML = '<div class="em"><p>该商户暂无上架菜品，请先在菜品管理中添加并上架</p></div>'; return; }
  div.innerHTML = '<table style="width:100%;border-collapse:collapse"><thead><tr style="text-align:left;border-bottom:2px solid var(--b)"><th style="padding:8px">菜品</th><th style="padding:8px">价格</th><th style="padding:8px">初始库存</th></tr></thead><tbody>' +
    filtered.map(function (di) {
      return '<tr style="border-bottom:1px solid var(--b)"><td style="padding:8px"><strong>' + escapeHtml(di.name) + '</strong></td><td style="padding:8px;color:var(--p);font-weight:600">¥' + (di.priceCents / 100).toFixed(2) + '</td><td style="padding:8px"><input type="number" id="ms-' + Number(di.id) + '" value="50" min="0" style="width:80px;padding:6px;border:2px solid var(--b);border-radius:8px"></td></tr>';
    }).join("") + '</tbody></table>';
}

async function publishDailyMenu() {
  var mid = parseInt(document.getElementById("ma-merchant").value);
  var bizDate = document.getElementById("ma-date").value;
  var mid_filtered = MA_DISHES.filter(function (di) { return di.merchantId === mid; });
  var items = [];
  mid_filtered.forEach(function (di) {
    var el = document.getElementById("ms-" + di.id);
    var stock = parseInt(el ? el.value : 0) || 0;
    if (stock > 0) items.push({ dishId: di.id, stockInit: stock });
  });
  if (items.length === 0) { toast("请至少选择一个菜品并设置库存", "er"); return; }
  var d = await api("/api/menu/daily", {
    method: "POST", body: JSON.stringify({ merchantId: mid, bizDate: bizDate, sellStart: "06:00", sellEnd: "22:00", items: items })
  });
  if (d.code !== 0) { toast(d.message, "er"); return; }
  toast("菜单发布成功！共 " + items.length + " 个菜品", "ok");
}

// ===== 个人中心 =====
function renderProfile() {
  if (!session.user && !demoMode()) return;
  document.getElementById("pf-name").textContent = session.user.nickname || session.user.phone || "未知";
  document.getElementById("pf-phone").textContent = session.user.phone || "";
  document.getElementById("pf-role").textContent = "角色：" + roleLabel(session.user.role);
  document.getElementById("pf-nick").value = session.user.nickname || "";
  document.getElementById("pf-avatar").value = session.user.avatar || "";
  hideProfileEdit();
}

function showProfileEdit() { document.getElementById("profile-edit-form").classList.remove("hidden"); }
function hideProfileEdit() { document.getElementById("profile-edit-form").classList.add("hidden"); }

async function saveProfile() {
  var body = {};
  var nick = document.getElementById("pf-nick").value.trim();
  var avatar = document.getElementById("pf-avatar").value.trim();
  if (nick) body.nickname = nick;
  if (avatar) body.avatar = avatar;
  var d = await api("/api/user/users/me", { method: "PUT", body: JSON.stringify(body) });
  if (d.code !== 0) { toast(d.message, "er"); return; }
  session.user = d.data;
  updateUserBar();
  renderProfile();
  toast("资料已更新", "ok");
}

Object.assign(window, {
  onCounterChange, switchTab, onLoginSuccess, filterMerchant, loadMerchantOrders, merchantOp,
  addWindowPeriod, removeWindowPeriod, saveWindowHours, setWindowPaused,
  openSubstituteForm, hideSubstituteForm, saveSubstitution, cancelUnavailableOrder,
  loadDishesAdmin, showDishForm, hideDishForm, editDish, saveDish, toggleShelf, updateStock,
  loadInventory, saveInventoryQuantity, restockInventory, saveAvailability, setSoldOut, toggleInventoryHistory,
  onPublishMerchantChange, loadMenuDishSelect, publishDailyMenu, showProfileEdit,
  hideProfileEdit, saveProfile,
  onDemoUpdate() {
    if (CT === "dishes-admin") loadDishesAdmin();
    if (CT === "inventory") loadInventory();
    if (CT === "window-hours") loadWindowHoursSettings();
  },
  onLogout() {
    ++ordersVersion;
    ++menuVersion;
    ++inventoryVersion;
    ++windowHoursVersion;
    DA_DISHES = [];
    MA_DISHES = [];
    INVENTORY = [];
    windowHoursConfig = { weeklyPeriods: [], paused: false, resumeAt: null, pauseReason: null };
    if (CT === "window-hours") {
      document.getElementById("window-hours-notice").textContent = "请先使用商家账号登录后管理营业时间。";
      document.getElementById("window-hours-summary").textContent = "";
      document.getElementById("window-hours-weekly").replaceChildren();
    }
    syncMerchantScope();
    switchTab("merchant");
  }
});

initDemoControls();
document.getElementById("df-allergens").addEventListener("input", event => {
  if (event.currentTarget.value.trim()) document.getElementById("df-allergen-info-provided").checked = true;
});
document.querySelectorAll("[data-common-allergen]").forEach(input => input.addEventListener("change", event => {
  if (event.currentTarget.checked) document.getElementById("df-allergen-info-provided").checked = true;
}));
document.getElementById("call-next").addEventListener("click", event => callPickup(event.currentTarget));
document.getElementById("pickup-form").addEventListener("submit", verifyPickup);
document.getElementById("save-substitute").addEventListener("click", saveSubstitution);
const topics = counters.flatMap(counter => [`/topic/screen/${counter}`, `/topic/eta/${counter}`]);
subscribeQueues(topics, topic => {
  if (CT === "merchant" && (!topic || topic.endsWith("/" + MC))) loadMerchantOrders();
});
setInterval(() => { if (CT === "merchant") loadMerchantOrders(); }, 8000);
updateCounterLabel();
initAuth().then(() => { if (!session.user) loadMerchantOrders(); });
