import { api, escapeHtml, initAuth, MERCHANTS, roleLabel, session, statusLabel, toast, updateUserBar } from "./common/api.js";
import { demoMode } from "./common/runtime.js";
import { initDemoControls } from "./common/demo.js";
import { subscribeQueues } from "./common/realtime.js";
import { etaDeadline, formatEta } from "./common/queue.js";

// ===== 页面状态 =====
var CT = "menu";
var DISHES = [];
var CART = {};
let OF = "ACTIVE";
let submitting = false;
let menuVersion = 0;
let ordersVersion = 0;
let activeOrders = [];
const eta = new Map();
const counters = Object.values(MERCHANTS).map(merchant => merchant.counter);
var SM = 1; // 当前选中的商户

// ===== Tab 切换 =====
function switchTab(t) {
  CT = t;
  document.querySelectorAll(".tbi").forEach(function (e) { e.classList.toggle("ac", e.dataset.tab === t); });
  ["menu", "orders", "profile"].forEach(function (id) { document.getElementById("tab-" + id).classList.toggle("hidden", id !== t); });
  if (t === "menu") loadDishes();
  if (t === "orders") loadOrders();
  if (t === "profile") renderProfile();
}

// ===== 登录成功回调 =====
function onLoginSuccess() {
  if (CT === "menu") loadDishes();
  if (CT === "orders") loadOrders();
  if (CT === "profile") renderProfile();
}

// ===== 商户选择 =====
function onMenuMerchantChange() {
  SM = parseInt(document.getElementById("menu-merchant-select").value);
  CART = {};
  DISHES = [];
  renderCart();
  renderDishes();
  loadDishes();
}

// ===== 今日菜单 =====
async function loadDishes() {
  const request = ++menuVersion;
  var d = await api("/api/menu/daily?merchantId=" + SM);
  if (request !== menuVersion) return;
  if (d.code !== 0) {
    document.getElementById("dish-grid").innerHTML = '<div class="em"><div class="ic">🍽️</div><p>加载菜单失败：' + escapeHtml(d.message || "未知错误") + '</p></div>';
    return;
  }
  var menu = d.data;
  if (!menu || !menu.items || menu.items.length === 0) {
    document.getElementById("daily-title").textContent = "";
    var mn = MERCHANTS[SM] ? MERCHANTS[SM].name : "该商户";
    document.getElementById("dish-grid").innerHTML = '<p class="em">' + escapeHtml(mn) + '今日菜单尚未发布</p>';
    DISHES = [];
    CART = {};
    renderCart();
    return;
  }
  DISHES = menu.items || [];
  document.getElementById("daily-title").textContent = menu.bizDate ? "📅 " + menu.bizDate + (menu.merchantName ? " | " + menu.merchantName : "") : "";
  renderDishes();
}

function renderDishes() {
  const grid = document.getElementById("dish-grid");
  const query = document.getElementById("dish-search").value.trim().toLocaleLowerCase();
  const inStock = document.getElementById("dish-available").checked;
  const dishes = DISHES.filter(dish => dish.dishName.toLocaleLowerCase().includes(query)
    && (!inStock || dish.stockLeft > 0));
  grid.innerHTML = dishes.map(dish => {
    const id = Number(dish.dishId);
    const quantity = CART[id] || 0;
    const stock = Number(dish.stockLeft ?? 0);
    const name = escapeHtml(dish.dishName);
    return `<article class="dc ${quantity ? "sel" : ""}">
      <div class="nm">${name}</div>
      <div class="pr">¥${(dish.priceCents / 100).toFixed(2)}</div>
      <div class="un">${stock > 0 ? "库存 " + stock : "已售罄"}</div>
      <div class="qa">
        <button type="button" aria-label="减少${name}" onclick="addCart(${id},-1)" ${quantity ? "" : "disabled"}>−</button>
        <span>${quantity}</span>
        <button type="button" aria-label="添加${name}" onclick="addCart(${id},1)" ${quantity >= stock ? "disabled" : ""}>+</button>
      </div>
    </article>`;
  }).join("") || '<p class="em">暂无符合条件的菜品</p>';
}

function addCart(id, delta) {
  const dish = DISHES.find(entry => Number(entry.dishId) === id);
  if (!dish || submitting) return;
  const quantity = Math.max(0, Math.min(dish.stockLeft ?? 0, (CART[id] ?? 0) + delta));
  if (quantity) CART[id] = quantity;
  else delete CART[id];
  renderDishes();
  renderCart();
}

function renderCart() {
  var items = Object.entries(CART);
  var div = document.getElementById("cart-items");
  document.getElementById("cart-count").textContent = items.reduce(function (s, e) { return s + e[1]; }, 0);
  if (items.length === 0) {
    div.innerHTML = '<div style="color:var(--tl);font-size:.85em">购物车空空如也，快选几道美食吧~</div>';
  } else {
    div.innerHTML = items.map(function (e) {
      var di = DISHES.find(function (d) { return Number(d.dishId) === Number(e[0]); });
      var nm = escapeHtml(di?.dishName || "未知菜品");
      var pr = di ? di.priceCents : 0;
      return '<div class="ci"><span class="cn">' + nm + " × " + e[1] + '</span><span class="cp">¥' + (pr * e[1] / 100).toFixed(2) + '</span><span class="cx" onclick="addCart(' + e[0] + ',-' + e[1] + ')">×</span></div>';
    }).join("");
  }
  var total = items.reduce(function (s, e) {
    var di = DISHES.find(function (d) { return Number(d.dishId) === Number(e[0]); });
    return s + (di ? di.priceCents * e[1] : 0);
  }, 0);
  document.getElementById("cart-total").textContent = (total / 100).toFixed(2);
}

async function placeOrder() {
  if (!session.user && !demoMode()) { window.showLogin(); return; }
  if (submitting) return;
  const items = Object.entries(CART).map(([dishId, quantity]) => ({ dishId: Number(dishId), quantity }));
  if (!items.length) { toast("请先选择菜品", "er"); return; }
  const body = JSON.stringify({ merchantId: SM, items });
  const storageKey = `canteen-checkout-${demoMode() ? "demo" : (session.user?.id ?? "current")}`;
  const last = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
  const key = last?.body === body ? last.key : Array.from(
    crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")
  ).join("");
  sessionStorage.setItem(storageKey, JSON.stringify({ body, key }));
  const checkout = document.getElementById("checkout");
  submitting = checkout.disabled = true;
  try {
    const result = await api("/api/order/orders", {
      method: "POST", headers: { "Idempotency-Key": key }, body
    });
    if (result.code !== 0) {
      if ([401, 409, 20001, 20002, 30005].includes(result.code)) sessionStorage.removeItem(storageKey);
      if ([409, 20001, 20002].includes(result.code)) await loadDishes();
      toast(result.message, "er");
      return;
    }
    sessionStorage.removeItem(storageKey);
    CART = {};
    renderCart();
    renderDishes();
    toast("订单已创建，请支付");
    filterOrders("ACTIVE");
    switchTab("orders");
  } finally {
    submitting = checkout.disabled = false;
  }
}

async function loadOrders() {
  if ((!session.user && !demoMode()) || CT !== "orders") return;
  const request = ++ordersVersion;
  const result = await api("/api/order/orders?page=1&size=50");
  if (request !== ordersVersion || result.code !== 0 || (!session.user && !demoMode()) || CT !== "orders") return;
  const matchesFilter = order => {
    if (OF === "ACTIVE") return ["CREATED", "PAID", "PREPARING", "READY_FOR_PICKUP"].includes(order.status);
    if (OF === "CLOSED") return ["CANCELLED", "TIMEOUT_CLOSED"].includes(order.status);
    return order.status === OF;
  };
  activeOrders = result.data.records.filter(matchesFilter);
  renderOrders(activeOrders);
  renderCountdowns();
  await loadEstimates();
}

function filterOrders(status) {
  OF = status;
  const filters = ["ACTIVE", "READY_FOR_PICKUP", "COMPLETED", "CLOSED"];
  document.querySelectorAll("#osf button").forEach((button, index) => button.classList.toggle("ac", filters[index] === status));
  loadOrders();
}

function updateEstimates(counter, estimates, supersedes) {
  const previous = eta.get(counter);
  if (previous && previous.updatedAt > supersedes) return;
  eta.set(counter, {
    updatedAt: supersedes,
    deadlines: new Map(estimates.map(estimate => [String(estimate.orderId), etaDeadline(estimate)]))
  });
  renderCountdowns();
}

async function loadEstimates() {
  const involved = new Set(activeOrders.filter(order => ["PAID", "PREPARING"].includes(order.status)).map(order => order.counterId));
  await Promise.all([...involved].map(async counter => {
    const now = Date.now();
    const response = await api(`/api/pickup/queues/${encodeURIComponent(counter)}/eta`);
    if (!response.code && Array.isArray(response.data)) updateEstimates(counter, response.data, now);
  }));
}

function renderCountdowns() {
  document.querySelectorAll("[data-eta-order]").forEach(element => {
    const deadline = eta.get(element.dataset.counter)?.deadlines.get(element.dataset.etaOrder);
    element.textContent = "预计等待 " + formatEta(deadline);
  });
}

function renderOrderItems(o) {
  if (!o.items || o.items.length === 0) return "";
  return '<div class="oitems">' + o.items.map(function (it) { return escapeHtml(it.dishNameSnapshot) + " × " + it.quantity; }).join("、") + '</div>';
}

function renderOrders(os) {
  var div = document.getElementById("order-list");
  if (os.length === 0) { div.innerHTML = '<div class="em"><div class="ic">📭</div><p>暂无此类订单</p></div>'; return; }
  div.innerHTML = os.map(function (o) {
    var html = '<div class="oc"><div class="oh"><span><span class="oi">#' + Number(o.id) + '</span> <span class="os s-' + escapeHtml(o.status) + '">' + escapeHtml(statusLabel(o.status)) + '</span></span><span style="font-weight:700;color:var(--p)">¥' + (o.totalCents / 100).toFixed(2) + '</span></div>';
    html += '<div class="od">';
    if (o.pickupCode) html += '取餐码：<span class="pc">' + escapeHtml(o.pickupCode) + '</span> ';
    html += '窗口：' + escapeHtml(o.counterId || "—") + '</div>';
    if (["PAID", "PREPARING"].includes(o.status)) {
      html += `<p data-eta-order="${Number(o.id)}" data-counter="${escapeHtml(o.counterId)}"></p>`;
    }
    html += renderOrderItems(o);
    html += '<div class="ab">' + orderActions(o) + '</div></div>';
    return html;
  }).join("");
}

function orderActions(order) {
  const id = Number(order.id);
  if (order.status === "CREATED") {
    return `<button class="bt bt-p bt-sm" onclick="orderOperation(this,${id},'pay')">确认支付</button>
      <button class="bt bt-g bt-sm" onclick="orderOperation(this,${id},'cancel')">取消订单</button>`;
  }
  if (order.status === "PAID") {
    return `<button class="bt bt-g bt-sm" onclick="orderOperation(this,${id},'cancel')">取消订单</button>`;
  }
  return "";
}

async function orderOperation(button, id, action) {
  if (action === "cancel" && !confirm("确定要取消该订单吗？")) return;
  button.disabled = true;
  try {
    const result = await api(`/api/order/orders/${id}/${action}`, { method: "PUT" });
    if (result.code !== 0) { toast(result.message, "er"); return; }
    toast(statusLabel(result.data.status));
    await loadOrders();
  } finally {
    button.disabled = false;
  }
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
  switchTab, onLoginSuccess, onMenuMerchantChange, addCart, placeOrder, filterOrders,
  orderOperation, showProfileEdit, hideProfileEdit, saveProfile,
  onLogout() {
    ++menuVersion;
    ++ordersVersion;
    CART = {};
    DISHES = [];
    activeOrders = [];
    eta.clear();
    renderCart();
    renderOrders([]);
    switchTab("menu");
  }
});

initDemoControls();
document.getElementById("dish-search").addEventListener("input", renderDishes);
document.getElementById("dish-available").addEventListener("change", renderDishes);
const topics = counters.flatMap(counter => [`/topic/screen/${counter}`, `/topic/eta/${counter}`]);
subscribeQueues(topics, (topic, payload) => {
  if (topic?.startsWith("/topic/eta/") && Array.isArray(payload)) updateEstimates(topic.split("/").at(-1), payload, Date.now());
  if (CT === "orders") loadOrders();
  if (!topic && CT === "menu") loadDishes();
});
setInterval(renderCountdowns, 1000);
setInterval(loadOrders, 8000);
initAuth().then(() => { if (!session.user) loadDishes(); });
