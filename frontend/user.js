import { api, escapeHtml, initAuth, MERCHANTS, roleLabel, session, statusLabel, toast, updateUserBar } from "./common/api.js";
import { demoMode } from "./common/runtime.js";
import { initDemoControls } from "./common/demo.js";
import { subscribeQueues } from "./common/realtime.js";
import { etaDeadline, formatEta } from "./common/queue.js";
import { createOrderAgain } from "./reorder/index.js";
import { createFavoriteDishes } from "./favorite-dishes/index.js";
import { createSavedMeals } from "./saved-meals/index.js";
import { createDishReviews, reviewDate, reviewSummaryText } from "./dish-reviews/index.js";
import { formatWindowTime, renderWindowHours, windowCanAcceptOrders } from "./window-hours/student.js";
import { renderStudentOrderProgress, renderStudentPickupCode, studentStatusLabel } from "./pickup-progress/student.js";
import { CART_NUTRIENTS, summarizeCartNutrition } from "./cart-nutrition.js";

// ===== 页面状态 =====
var CT = "menu";
var DISHES = [];
var CART = {};
var CART_NOTES = {};
var PICKUP_SLOTS = [];
var SELECTED_PICKUP_WINDOW = "";
const MAX_ITEM_QUANTITY = 100;
const PREFERENCE_STORAGE_KEY = "canteen-diner-preferences-v1";
const DEFAULT_PREFERENCES = { dietaryTags: [], excludedAllergens: [], includeUnknownAllergens: false };
const COMMON_ALLERGENS = new Set(["花生", "牛奶", "鸡蛋", "麸质", "大豆", "甲壳类"]);
let dinerPreferences = readDinerPreferences();
let OF = "ACTIVE";
let submitting = false;
let menuVersion = 0;
let windowHoursVersion = 0;
let windowHoursStatus = null;
let checkingOrderWindow = false;
let pickupWindowVersion = 0;
let ordersVersion = 0;
let activeOrders = [];
let lastConfirmedOrderId = null;
let detailReviewDishId = null;
let detailReviewPage = 1;
let detailReviewLoadVersion = 0;
const eta = new Map();
const counters = Object.values(MERCHANTS).map(merchant => merchant.counter);
var SM = 1; // 当前选中的商户
const orderAgain = createOrderAgain({
  api, toast,
  hasUser: () => Boolean(session.user || demoMode()),
  getCart: () => CART,
  getMerchant: () => SM,
  prepareMerchant: prepareOrderAgainMerchant,
  canAcceptOrders: async () => windowCanAcceptOrders(await loadStudentWindowHours()),
  isDishAvailable,
  addCart,
  onCartAdded: () => {
    switchTab("menu");
    document.getElementById("cart-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
const favoriteDishes = createFavoriteDishes({
  api, toast,
  hasUser: () => Boolean(session.user || demoMode()),
  getCart: () => CART,
  getMerchant: () => SM,
  prepareMerchant: prepareOrderAgainMerchant,
  canAcceptOrders: async () => windowCanAcceptOrders(await loadStudentWindowHours()),
  addCart,
  onCartAdded: () => {
    switchTab("menu");
    document.getElementById("cart-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
const savedMeals = createSavedMeals({
  api, toast,
  hasUser: () => Boolean(session.user),
  getCart: () => CART,
  getMerchant: () => SM,
  prepareMerchant: prepareOrderAgainMerchant,
  canAcceptOrders: async () => windowCanAcceptOrders(await loadStudentWindowHours()),
  isDishAvailable,
  addCart,
  onCartAdded: () => {
    switchTab("menu");
    document.getElementById("cart-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
const dishReviews = createDishReviews(api);

async function prepareOrderAgainMerchant(merchantId) {
  const id = Number(merchantId);
  if (!id || !MERCHANTS[id]) { toast("找不到对应窗口", "er"); return null; }
  if (Object.keys(CART).length && SM !== id) {
    toast("当前购物车属于其他窗口，请先清空后再添加", "er");
    return null;
  }
  SM = id;
  document.getElementById("menu-merchant-select").value = String(id);
  const menu = await loadDishes({ allDishes: true });
  if (!menu) return null;
  await loadPickupWindows();
  return menu.items;
}

function isDishAvailable(dish) {
  if (!dish || Number(dish.stockLeft ?? 0) <= 0 || dish.soldOut === true) return false;
  if (typeof dish.available === "boolean") return dish.available;
  const from = String(dish.availabilityFrom || "").slice(0, 5);
  const until = String(dish.availabilityUntil || "").slice(0, 5);
  if (!from && !until) return true;
  const now = new Date().toTimeString().slice(0, 5);
  if (from && until && from > until) return now >= from || now <= until;
  return (!from || now >= from) && (!until || now <= until);
}

function dishAvailabilityLabel(dish) {
  if (Number(dish.stockLeft ?? 0) <= 0 || dish.soldOut === true) return "已售罄";
  if (!isDishAvailable(dish)) return "暂不可售";
  return `库存 ${Math.min(MAX_ITEM_QUANTITY, Number(dish.stockLeft))}`;
}

const ALLERGEN_ALIASES = {
  花生: ["花生", "peanut"], 牛奶: ["牛奶", "乳制品", "milk", "dairy"],
  鸡蛋: ["鸡蛋", "蛋类", "egg"], 麸质: ["麸质", "含麸质", "小麦", "gluten", "wheat"],
  大豆: ["大豆", "黄豆", "soy", "soya"], 甲壳类: ["甲壳类", "虾", "蟹", "shellfish", "crustacean"]
};
const DIETARY_ALIASES = {
  vegetarian: ["素食", "vegetarian", "纯素", "vegan"],
  vegan: ["纯素", "vegan"],
  "gluten-free": ["无麸质", "gluten-free"],
  "dairy-free": ["无乳", "无乳制品", "dairy-free"]
};

function splitValues(value) {
  const entries = Array.isArray(value) ? value : String(value || "").split(/[,，]/);
  return entries.map(entry => String(entry).trim()).filter(Boolean);
}

function splitAllergenValues(value) {
  return String(value || "").split(/[,，;；|、]/).map(entry => entry.trim()).filter(Boolean);
}

function splitAllergens(value) {
  const entries = Array.isArray(value) ? value : splitAllergenValues(value);
  return entries.map(entry => String(entry).trim()).filter(Boolean);
}

function uniqueAllergens(values) {
  const seen = new Set();
  return values.filter(value => {
    const normalized = value.toLocaleLowerCase();
    if (seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function selectedAllergens(checkboxSelector, customInputId) {
  const selected = [...document.querySelectorAll(`${checkboxSelector}:checked`)]
    .map(input => input.dataset.allergenFilter || input.dataset.profileAllergen);
  return uniqueAllergens([...selected, ...splitAllergenValues(document.getElementById(customInputId).value)]);
}

function customAllergenPreferences() {
  return dinerPreferences.excludedAllergens
    .filter(allergen => !COMMON_ALLERGENS.has(allergen.toLocaleLowerCase()));
}

function allergenInfoProvided(dish) {
  const declared = dish?.allergenInfoProvided;
  if (declared === true || declared === 1 || declared === "1" || declared === "true") return true;
  if (declared === false || declared === 0 || declared === "0" || declared === "false") return false;
  return splitAllergens(dish?.allergens).length > 0;
}

function dishIngredients(dish) {
  return splitValues(dish?.ingredients ?? dish?.ingredientNotes);
}

function preferenceLabels(dish) {
  return splitValues(dish?.dietaryTags);
}

function preferenceSummary(dish) {
  const tags = preferenceLabels(dish);
  const ingredients = dishIngredients(dish);
  const allergens = splitAllergens(dish?.allergens);
  const allergenSummary = allergenInfoProvided(dish)
    ? (allergens.length ? `标注过敏原：${allergens.join("、")}` : "商户已声明未标注过敏原")
    : "过敏原信息未提供";
  return [
    tags.length ? `饮食标签：${tags.join("、")}` : "饮食标签未提供",
    ingredients.length ? `食材：${ingredients.join("、")}` : "食材说明未提供",
    allergenSummary
  ];
}

function merchantLabelNotice() {
  return '<p class="merchant-label-notice">过敏原信息由商户提供；未列出的过敏原不代表菜品不含，也不能保证避免交叉接触。如有严重过敏，请先向工作人员确认。</p>';
}

function readDinerPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFERENCE_STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object") return { ...DEFAULT_PREFERENCES };
    return {
      dietaryTags: Array.isArray(saved.dietaryTags) ? saved.dietaryTags.filter(value => typeof value === "string") : [],
      excludedAllergens: Array.isArray(saved.excludedAllergens) ? saved.excludedAllergens.filter(value => typeof value === "string") : [],
      includeUnknownAllergens: saved.includeUnknownAllergens === true
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function applyDinerPreferences() {
  document.querySelectorAll("[data-dietary-filter]").forEach(input => {
    input.checked = dinerPreferences.dietaryTags.includes(input.dataset.dietaryFilter);
  });
  document.querySelectorAll("[data-allergen-filter]").forEach(input => {
    input.checked = dinerPreferences.excludedAllergens.includes(input.dataset.allergenFilter);
  });
  document.getElementById("custom-allergen-filter").value = customAllergenPreferences().join(", ");
  document.getElementById("include-unknown-allergens").checked = dinerPreferences.includeUnknownAllergens;
  document.querySelectorAll("[data-profile-dietary]").forEach(input => {
    input.checked = dinerPreferences.dietaryTags.includes(input.dataset.profileDietary);
  });
  document.querySelectorAll("[data-profile-allergen]").forEach(input => {
    input.checked = dinerPreferences.excludedAllergens.includes(input.dataset.profileAllergen);
  });
  document.getElementById("profile-custom-allergens").value = customAllergenPreferences().join(", ");
  document.getElementById("profile-include-unknown-allergens").checked = dinerPreferences.includeUnknownAllergens;
}

function saveDinerPreferences() {
  dinerPreferences = {
    dietaryTags: [...document.querySelectorAll("[data-dietary-filter]:checked")].map(input => input.dataset.dietaryFilter),
    excludedAllergens: selectedAllergens("[data-allergen-filter]", "custom-allergen-filter"),
    includeUnknownAllergens: document.getElementById("include-unknown-allergens").checked
  };
  localStorage.setItem(PREFERENCE_STORAGE_KEY, JSON.stringify(dinerPreferences));
  applyDinerPreferences();
  renderDishes();
  loadDishes();
}

function saveProfilePreferences() {
  dinerPreferences = {
    dietaryTags: [...document.querySelectorAll("[data-profile-dietary]:checked")].map(input => input.dataset.profileDietary),
    excludedAllergens: selectedAllergens("[data-profile-allergen]", "profile-custom-allergens"),
    includeUnknownAllergens: document.getElementById("profile-include-unknown-allergens").checked
  };
  localStorage.setItem(PREFERENCE_STORAGE_KEY, JSON.stringify(dinerPreferences));
  applyDinerPreferences();
  renderDishes();
  loadDishes();
  toast("饮食偏好已保存到此设备");
}

function includesAny(values, aliases) {
  return values.some(value => aliases.some(alias => value.toLocaleLowerCase().includes(alias.toLocaleLowerCase())));
}

function matchesDietaryPreference(tags, preference) {
  const aliases = new Set((DIETARY_ALIASES[preference] || [preference])
    .map(alias => alias.trim().toLocaleLowerCase()));
  return tags.some(tag => aliases.has(tag.trim().toLocaleLowerCase()));
}

function filteredDishes() {
  const query = document.getElementById("dish-search").value.trim().toLocaleLowerCase();
  const inStock = document.getElementById("dish-available").checked;
  const excludedAllergens = selectedAllergens("[data-allergen-filter]", "custom-allergen-filter");
  const dietaryPreferences = [...document.querySelectorAll("[data-dietary-filter]:checked")]
    .map(input => input.dataset.dietaryFilter);
  const calorieLimit = document.getElementById("calorie-limit").valueAsNumber;
  const proteinMinimum = document.getElementById("protein-min").valueAsNumber;
  return DISHES.filter(dish => {
    const allergens = splitAllergens(dish.allergens);
    const tags = splitValues(dish.dietaryTags);
    const unknownAllergens = !allergenInfoProvided(dish);
    return dish.dishName.toLocaleLowerCase().includes(query)
      // Allergen results are a shortcut into ordering, so only show items that can be ordered now.
      && (!excludedAllergens.length || isDishAvailable(dish))
      && (!inStock || isDishAvailable(dish))
      && !excludedAllergens.some(allergen => includesAny(allergens, ALLERGEN_ALIASES[allergen] || [allergen]))
      && (!unknownAllergens || !excludedAllergens.length || document.getElementById("include-unknown-allergens").checked)
      && dietaryPreferences.every(preference => matchesDietaryPreference(tags, preference))
      && (!Number.isFinite(calorieLimit) || (dish.caloriesKcal != null && Number(dish.caloriesKcal) <= calorieLimit))
      && (!Number.isFinite(proteinMinimum) || (dish.proteinGrams != null && Number(dish.proteinGrams) >= proteinMinimum));
  });
}

function allergenBadges(dish) {
  const allergens = splitAllergens(dish.allergens);
  if (!allergenInfoProvided(dish)) return '<span class="diet-badge unknown">过敏原信息未提供</span>';
  return allergens.length
    ? allergens.map(value => `<span class="diet-badge allergen-badge">含${escapeHtml(value)}</span>`).join("")
    : '<span class="diet-badge declared-none">已声明未标注过敏原</span>';
}

function dietaryBadges(dish) {
  const tags = preferenceLabels(dish);
  return tags.length
    ? tags.map(value => `<span class="diet-badge safe">${escapeHtml(value)}</span>`).join("")
    : '<span class="diet-badge unknown">饮食标签未提供</span>';
}

function nutritionFacts(dish) {
  const facts = [
    ["热量", dish.caloriesKcal, "千卡"], ["蛋白质", dish.proteinGrams, "克"],
    ["碳水化合物", dish.carbsGrams, "克"], ["脂肪", dish.fatGrams, "克"],
    ["膳食纤维", dish.fiberGrams, "克"], ["钠", dish.sodiumMg, "毫克"], ["糖", dish.sugarGrams, "克"]
  ];
  return facts.map(([label, value, unit]) => `<div class="dish-fact"><strong>${label}</strong>${value == null ? "未提供" : `${escapeHtml(value)} ${unit}`}</div>`).join("");
}

function currentUserReviewEntries(data) {
  const entries = Array.isArray(data?.currentUserReviews) ? [...data.currentUserReviews] : [];
  const currentUserReview = data?.currentUserReview;
  if (currentUserReview?.orderId && currentUserReview?.orderItemId
      && !entries.some(review => Number(review.orderItemId) === Number(currentUserReview.orderItemId))) {
    entries.push(currentUserReview);
  }
  return entries;
}

function renderReviewSection(dishId, data, page) {
  const count = Number(data?.reviewCount) || 0;
  const average = Number(data?.averageRating);
  const rating = count ? (Number.isFinite(average) ? average.toFixed(1) : "0.0") : "—";
  const reviews = Array.isArray(data?.reviews) ? data.reviews : [];
  const ownReviews = currentUserReviewEntries(data);
  const totalPages = Math.max(1, Math.ceil(count / 5));
  const reviewCards = reviews.map(review => `<article class="dish-review-card">
    <div class="dish-review-heading"><strong>${escapeHtml(review.nickname || review.userNickname || "食堂用户")}</strong><span>${Number(review.rating) || 0} 分</span></div>
    <p>${escapeHtml(review.content || "")}</p>
    <small>${escapeHtml(reviewDate(review.createdAt || review.updatedAt))}</small>
  </article>`).join("");
  const ownCards = ownReviews.map(review => `<article class="dish-review-own">
    <div><strong>我的评价 · ${Number(review.rating) || 0} 分</strong><small>订单 #${Number(review.orderId)}</small></div>
    <p>${escapeHtml(review.content || "")}</p>
    <div class="dish-review-actions"><button class="bt bt-o bt-sm" type="button" onclick="showDishReviewEditor(${Number(review.orderId)},${Number(review.orderItemId)},'detail')">编辑</button>
      <button class="bt bt-g bt-sm" type="button" onclick="deleteDishReview(${Number(review.orderId)},${Number(review.orderItemId)},${Number(dishId)})">删除</button></div>
    <div class="dish-review-editor" data-review-editor data-order-id="${Number(review.orderId)}" data-order-item-id="${Number(review.orderItemId)}" data-dish-id="${Number(dishId)}" hidden></div>
  </article>`).join("");
  const pagination = totalPages > 1 ? `<div class="dish-review-pagination">
    <button class="bt bt-o bt-sm" type="button" onclick="changeDishReviewPage(${Number(dishId)},${page - 1})" ${page <= 1 ? "disabled" : ""}>上一页</button>
    <span>第 ${page} / ${totalPages} 页</span>
    <button class="bt bt-o bt-sm" type="button" onclick="changeDishReviewPage(${Number(dishId)},${page + 1})" ${page >= totalPages ? "disabled" : ""}>下一页</button>
  </div>` : "";
  return `<section class="dish-review-section" aria-label="菜品评价">
    <div class="dish-review-summary"><h3>菜品评价</h3><strong>★ ${rating}</strong><span>${count} 条评价</span></div>
    ${count ? reviewCards : '<p class="dish-review-empty">暂无评价，欢迎分享你的用餐体验。</p>'}
    ${pagination}
    ${ownReviews.length ? `<div class="dish-review-own-list"><h4>我的评价</h4>${ownCards}</div>` : ""}
  </section>`;
}

function reviewEditorHtml(review = null) {
  const selectedRating = Number(review?.rating) || 5;
  const options = [5, 4, 3, 2, 1].map(rating => `<option value="${rating}" ${rating === selectedRating ? "selected" : ""}>${rating} 分</option>`).join("");
  return `<label>评分 <select data-review-rating>${options}</select></label>
    <label>短评 <textarea data-review-content maxlength="200" placeholder="说说这道菜的口味和体验" required>${escapeHtml(review?.content || "")}</textarea></label>
    <small>最多 200 字</small>
    <div class="dish-review-actions"><button class="bt bt-p bt-sm" type="button" onclick="saveDishReview(${Number(review?.orderId || 0)},${Number(review?.orderItemId || 0)})">保存评价</button>
      <button class="bt bt-o bt-sm" type="button" onclick="hideDishReviewEditor(this)">取消</button></div>`;
}

function ownReviewFor(orderId, orderItemId, dishId) {
  return currentUserReviewEntries(dishReviews.peek(dishId))
    .find(review => Number(review.orderId) === Number(orderId) && Number(review.orderItemId) === Number(orderItemId))
    || null;
}

function showDishReviewEditor(orderId, orderItemId, source = "order") {
  const editorSelector = `[data-review-editor][data-order-id="${Number(orderId)}"][data-order-item-id="${Number(orderItemId)}"]`;
  const editor = source === "detail"
    ? document.querySelector(`#dish-review-content ${editorSelector}`)
    : [...document.querySelectorAll(`#order-list ${editorSelector}`)].find(element =>
      element.closest(".oc")?.querySelector(".oi")?.textContent.trim() === `#${Number(orderId)}`);
  const dishId = source === "detail"
    ? Number(editor?.dataset.dishId)
    : Number(activeOrders.find(order => Number(order.id) === Number(orderId))?.items?.find(item => Number(item.id) === Number(orderItemId))?.dishId);
  if (!editor || !dishId) return;
  const existing = ownReviewFor(orderId, orderItemId, dishId);
  editor.innerHTML = reviewEditorHtml(existing ? { ...existing, orderId, orderItemId } : { orderId, orderItemId });
  editor.hidden = false;
  editor.querySelector("[data-review-rating]").focus();
}

function hideDishReviewEditor(button) {
  const editor = button.closest("[data-review-editor]");
  if (editor) editor.hidden = true;
}

async function changeDishReviewPage(dishId, page) {
  const requestVersion = detailReviewLoadVersion;
  const data = await dishReviews.load(dishId, page);
  if (!data || detailReviewDishId !== Number(dishId) || requestVersion !== detailReviewLoadVersion) return;
  detailReviewPage = page;
  document.getElementById("dish-review-content").innerHTML = renderReviewSection(dishId, data, page);
  updateMenuReviewSummary(dishId, data);
}

function updateMenuReviewSummary(dishId, data = dishReviews.peek(dishId)) {
  const summary = document.querySelector(`[data-dish-review-summary="${Number(dishId)}"]`);
  if (summary) summary.textContent = data ? reviewSummaryText(data) : "评价暂不可用";
}

function preloadDishReviewSummaries(dishes) {
  const dishIds = [...new Set(dishes.map(dish => Number(dish.dishId)).filter(id => id > 0))];
  Promise.all(dishIds.map(async dishId => {
    const data = await dishReviews.load(dishId).catch(() => null);
    updateMenuReviewSummary(dishId, data);
  }));
}

async function refreshDishReviews(dishId) {
  dishReviews.invalidate(dishId);
  const data = await dishReviews.load(dishId, 1, { refresh: true });
  if (!data) { toast("评价暂时无法刷新", "er"); return; }
  updateMenuReviewSummary(dishId, data);
  renderDishes();
  if (activeOrders.length && CT === "orders") renderOrders(activeOrders);
  if (detailReviewDishId === Number(dishId)) {
    const page = Math.min(detailReviewPage, Math.max(1, Math.ceil((Number(data.reviewCount) || 0) / 5)));
    await changeDishReviewPage(dishId, page);
  }
}

async function saveDishReview(orderId, orderItemId) {
  const editor = [...document.querySelectorAll("[data-review-editor]")].find(element =>
    Number(element.dataset.orderId) === Number(orderId) && Number(element.dataset.orderItemId) === Number(orderItemId));
  if (!editor) return;
  const rating = Number(editor.querySelector("[data-review-rating]").value);
  const content = editor.querySelector("[data-review-content]").value.trim();
  if (rating < 1 || rating > 5 || !Number.isInteger(rating)) { toast("请选择 1 至 5 分", "er"); return; }
  if (!content || content.length > 200) { toast("短评需填写 1 至 200 字", "er"); return; }
  const dishId = Number(editor.dataset.dishId);
  const existing = ownReviewFor(orderId, orderItemId, dishId);
  const result = await dishReviews.save(orderId, orderItemId, { rating, content }, !!existing);
  if (result.code !== 0) { toast(result.message || "评价保存失败", "er"); return; }
  toast(existing ? "评价已修改" : "评价已发布");
  await refreshDishReviews(dishId);
}

async function deleteDishReview(orderId, orderItemId, dishId) {
  const result = await dishReviews.remove(orderId, orderItemId);
  if (result.code !== 0) { toast(result.message || "评价删除失败", "er"); return; }
  toast("评价已删除");
  await refreshDishReviews(dishId);
}

function openDishDetails(id) {
  const dish = DISHES.find(entry => Number(entry.dishId) === Number(id));
  if (!dish) return;
  detailReviewDishId = Number(id);
  detailReviewPage = 1;
  const loadVersion = ++detailReviewLoadVersion;
  const allergens = splitAllergens(dish.allergens);
  const ingredients = dishIngredients(dish);
  document.getElementById("dish-detail-content").innerHTML = `
    <h2 id="dish-detail-title">${escapeHtml(dish.dishName)}</h2>
    <p class="detail-subtitle">¥${(dish.priceCents / 100).toFixed(2)} · 每份营养参考值</p>
    ${!allergenInfoProvided(dish)
      ? '<div class="allergen-warning" role="alert">过敏原信息未提供，请向工作人员确认</div>'
      : allergens.length
        ? `<div class="allergen-warning" role="alert">商户声明含有：${allergens.map(escapeHtml).join("、")}</div>`
        : '<div class="allergen-warning declared-none-warning">商户已声明未标注过敏原</div>'}
    <div class="diet-badges">${allergenBadges(dish)}${dietaryBadges(dish)}</div>
    ${merchantLabelNotice()}
    <div class="dish-facts">${nutritionFacts(dish)}</div>
    <h3>食材说明</h3>
    <p>${ingredients.length ? ingredients.map(escapeHtml).join("、") : "暂未提供"}</p>
    <div id="dish-review-content" aria-live="polite"><p>正在加载评价…</p></div>
    ${favoriteDishes.favoriteButtonHtml(dish.dishId, SM, dish.dishName)}
    <button class="bt bt-p detail-action" type="button" onclick="closeDishDetails()">完成</button>`;
  document.getElementById("dish-detail-modal").classList.remove("hidden");
  dishReviews.load(id, 1).then(data => {
    if (!data || detailReviewDishId !== Number(id) || loadVersion !== detailReviewLoadVersion) return;
    document.getElementById("dish-review-content").innerHTML = renderReviewSection(id, data, 1);
    updateMenuReviewSummary(id, data);
  });
}

function closeDishDetails() {
  detailReviewLoadVersion++;
  detailReviewDishId = null;
  document.getElementById("dish-detail-modal").classList.add("hidden");
}

// ===== Tab 切换 =====
function switchTab(t) {
  CT = t;
  document.querySelectorAll(".tbi").forEach(function (e) { e.classList.toggle("ac", e.dataset.tab === t); });
  ["menu", "orders", "favorites", "profile", "saved-meals"].forEach(function (id) { document.getElementById("tab-" + id).classList.toggle("hidden", id !== t); });
  if (t === "menu") { loadDishes(); loadPickupWindows(); loadStudentWindowHours(); }
  if (t === "orders") loadOrders();
  if (t === "favorites") favoriteDishes.loadFavorites();
  if (t === "profile") { renderProfile(); favoriteDishes.loadFavorites(); }
  if (t === "saved-meals") savedMeals.load();
}

// ===== 登录成功回调 =====
function onLoginSuccess() {
  const openDetailDishId = detailReviewDishId;
  dishReviews.clear();
  favoriteDishes.clear();
  if (CT === "menu") loadDishes();
  if (CT === "orders") loadOrders();
  if (openDetailDishId !== null) openDishDetails(openDetailDishId);
  favoriteDishes.loadFavorites();
  savedMeals.load();
  if (CT === "profile") renderProfile();
}

// ===== 商户选择 =====
function onMenuMerchantChange() {
  SM = parseInt(document.getElementById("menu-merchant-select").value);
  windowHoursStatus = null;
  renderWindowHours(null);
  CART = {};
  CART_NOTES = {};
  SELECTED_PICKUP_WINDOW = "";
  PICKUP_SLOTS = [];
  DISHES = [];
  renderCart();
  renderDishes();
  loadDishes();
  loadStudentWindowHours();
  loadPickupWindows();
}

async function loadStudentWindowHours({ force = false } = {}) {
  if (!force && document.visibilityState === "hidden") return windowHoursStatus;
  const request = ++windowHoursVersion;
  const merchantId = SM;
  const result = await api(`/api/menu/merchants/${encodeURIComponent(merchantId)}/window-hours`);
  if (request !== windowHoursVersion || merchantId !== SM) return null;
  windowHoursStatus = result?.code === 0 && result.data
    ? result.data
    : {
      status: "CLOSED",
      acceptingOrders: false,
      todayPeriods: [],
      errorMessage: result?.message || "请稍后刷新重试"
    };
  renderWindowHours(windowHoursStatus);
  renderCart();
  return windowHoursStatus;
}

function windowHoursCartMessage() {
  if (checkingOrderWindow) return "正在确认窗口接单状态，请稍候。";
  const status = windowHoursStatus;
  if (!status) return "正在确认窗口接单状态，请稍候。";
  if (status.errorMessage) return "暂时无法确认窗口接单状态，请稍后刷新再下单。";
  if (status.status === "PAUSED") {
    const resumeAt = formatWindowTime(status.resumeAt || status.nextOpenAt);
    const reason = String(status.pauseReason || "").trim();
    return `窗口临时暂停接单，购物车已保留。${resumeAt ? `预计 ${resumeAt} 恢复。` : ""}${reason ? `说明：${reason}` : ""}`;
  }
  if (!windowCanAcceptOrders(status)) {
    const nextOpen = formatWindowTime(status.nextOpenAt);
    return `窗口当前未营业，暂不能提交订单。${nextOpen ? `下一次营业：${nextOpen}` : ""}`;
  }
  return "";
}

// ===== 今日菜单 =====
async function loadDishes(options = {}) {
  const request = ++menuVersion;
  const filterParams = new URLSearchParams({
    merchantId: String(SM),
    includeUnknownAllergens: options.allDishes ? "true" : String(document.getElementById("include-unknown-allergens").checked)
  });
  const dietaryTags = options.allDishes ? [] : [...document.querySelectorAll("[data-dietary-filter]:checked")].map(input => input.dataset.dietaryFilter);
  const excludedAllergens = options.allDishes ? [] : selectedAllergens("[data-allergen-filter]", "custom-allergen-filter");
  if (dietaryTags.length) filterParams.set("dietaryTags", dietaryTags.join(","));
  if (excludedAllergens.length) filterParams.set("excludedAllergens", excludedAllergens.join(","));
  const hasMenuFilters = dietaryTags.length > 0 || excludedAllergens.length > 0;
  var d = await api("/api/menu/daily?" + filterParams.toString());
  if (request !== menuVersion) return null;
  if (d.code !== 0) {
    document.getElementById("dish-grid").innerHTML = '<div class="em"><div class="ic">🍽️</div><p>加载菜单失败：' + escapeHtml(d.message || "未知错误") + '</p></div>';
    return null;
  }
  var menu = d.data;
  if (!menu || !menu.items) {
    document.getElementById("daily-title").textContent = "";
    var mn = MERCHANTS[SM] ? MERCHANTS[SM].name : "该商户";
    document.getElementById("dish-grid").innerHTML = '<p class="em">' + escapeHtml(mn) + '今日菜单尚未发布</p>';
    DISHES = DISHES.filter(dish => Object.hasOwn(CART, String(dish.dishId)));
    renderCart();
    return null;
  }
  if (menu.items.length === 0 && hasMenuFilters) {
    const cartDishes = DISHES.filter(dish => Object.hasOwn(CART, String(dish.dishId)));
    DISHES = cartDishes;
    document.getElementById("daily-title").textContent = menu.bizDate ? "📅 " + menu.bizDate + (menu.merchantName ? " | " + menu.merchantName : "") : "";
    renderDishes();
    renderCart();
    return menu;
  }
  if (menu.items.length === 0) {
    document.getElementById("daily-title").textContent = "";
    var mn = MERCHANTS[SM] ? MERCHANTS[SM].name : "该商户";
    document.getElementById("dish-grid").innerHTML = '<p class="em">' + escapeHtml(mn) + '今日菜单尚未发布</p>';
    DISHES = DISHES.filter(dish => Object.hasOwn(CART, String(dish.dishId)));
    renderCart();
    return menu;
  }
  const cartDishes = DISHES.filter(dish => Object.hasOwn(CART, String(dish.dishId)));
  DISHES = [...(menu.items || [])];
  for (const dish of cartDishes) {
    if (!DISHES.some(entry => Number(entry.dishId) === Number(dish.dishId))) DISHES.push(dish);
  }
  reconcileCartToStock();
  document.getElementById("daily-title").textContent = menu.bizDate ? "📅 " + menu.bizDate + (menu.merchantName ? " | " + menu.merchantName : "") : "";
  renderDishes();
  return menu;
}

function reconcileCartToStock() {
  let adjusted = false;
  for (const [dishId, quantity] of Object.entries(CART)) {
    const dish = DISHES.find(entry => Number(entry.dishId) === Number(dishId));
    const available = isDishAvailable(dish)
      ? Math.min(MAX_ITEM_QUANTITY, Math.max(0, Number(dish.stockLeft ?? 0))) : 0;
    if (!dish || available === 0) {
      delete CART[dishId];
      delete CART_NOTES[dishId];
      adjusted = true;
    } else if (quantity > available) {
      CART[dishId] = available;
      adjusted = true;
    }
  }
  if (adjusted) toast("库存已更新，购物车数量已调整", "er");
  renderCart();
}

async function loadPickupWindows() {
  const request = ++pickupWindowVersion;
  const select = document.getElementById("pickup-window");
  const date = document.getElementById("pickup-window-date");
  select.disabled = true;
  select.innerHTML = '<option value="">正在加载时段…</option>';
  date.textContent = "正在查看余量…";
  const result = await api(`/api/order/orders/pickup-windows?merchantId=${SM}`);
  if (request !== pickupWindowVersion) return;
  if (result.code !== 0 || !Array.isArray(result.data?.slots)) {
    PICKUP_SLOTS = [];
    SELECTED_PICKUP_WINDOW = "";
    select.innerHTML = '<option value="">暂无可预约时段</option>';
    date.textContent = result.message || "暂时无法查看时段余量";
    renderCart();
    return;
  }
  PICKUP_SLOTS = result.data.slots;
  date.textContent = result.data.date ? `今日 ${result.data.date} · 余量实时更新` : "可预约时段 · 余量实时更新";
  const available = PICKUP_SLOTS.filter(slot => Number(slot.remaining) > 0);
  if (!available.some(slot => `${slot.start}-${slot.end}` === SELECTED_PICKUP_WINDOW)) {
    SELECTED_PICKUP_WINDOW = available.length ? `${available[0].start}-${available[0].end}` : "";
  }
  select.innerHTML = PICKUP_SLOTS.map(slot => {
    const value = `${slot.start}-${slot.end}`;
    const remaining = Number(slot.remaining) || 0;
    const label = slot.label || `${slot.start}–${slot.end}`;
    return `<option value="${escapeHtml(value)}" ${value === SELECTED_PICKUP_WINDOW ? "selected" : ""} ${remaining <= 0 ? "disabled" : ""}>${escapeHtml(label)} · ${remaining > 0 ? `剩余 ${remaining} 份` : "已约满"}</option>`;
  }).join("") || '<option value="">暂无可预约时段</option>';
  select.disabled = available.length === 0;
  if (select.disabled) date.textContent += " · 今日时段已约满";
  renderCart();
}

function renderDishes() {
  const grid = document.getElementById("dish-grid");
  const dishes = filteredDishes();
  grid.innerHTML = dishes.map(dish => {
    const id = Number(dish.dishId);
    const quantity = CART[id] || 0;
    const stock = Math.min(MAX_ITEM_QUANTITY, Math.max(0, Number(dish.stockLeft ?? 0)));
    const available = isDishAvailable(dish);
    const name = escapeHtml(dish.dishName);
    return `<article class="dc ${quantity ? "sel" : ""}">
      <div class="nm">${name}</div>
      <div class="pr">¥${(dish.priceCents / 100).toFixed(2)}</div>
      <div class="un" aria-live="polite">${escapeHtml(dishAvailabilityLabel(dish))}${dish.availabilityFrom || dish.availabilityUntil ? ` · ${escapeHtml(String(dish.availabilityFrom || "").slice(0, 5) || "随时")}–${escapeHtml(String(dish.availabilityUntil || "").slice(0, 5) || "随时")}` : ""}</div>
      <div class="diet-badges">${allergenBadges(dish)}${dietaryBadges(dish)}</div>
      <p class="dish-declaration-notes">食材说明：${dishIngredients(dish).length ? dishIngredients(dish).map(escapeHtml).join("、") : "未提供"}</p>
      <div class="un">${dish.caloriesKcal == null ? "热量未提供" : `每份 ${escapeHtml(dish.caloriesKcal)} 千卡`}</div>
      <p class="dish-review-menu-summary" data-dish-review-summary="${id}">${reviewSummaryText(dishReviews.peek(id))}</p>
      <button class="bt bt-o bt-sm detail-action" type="button" onclick="openDishDetails(${id})">营养与食材详情</button>
      ${favoriteDishes.favoriteButtonHtml(id, SM, dish.dishName)}
      <div class="qa">
        <button type="button" aria-label="减少${name}" onclick="addCart(${id},-1)" ${quantity ? "" : "disabled"}>−</button>
        <span>${quantity}</span>
        <button type="button" aria-label="添加${name}" onclick="addCart(${id},1)" ${!available || quantity >= stock ? "disabled" : ""}>+</button>
      </div>
    </article>`;
  }).join("") || '<p class="em">暂无符合条件的菜品</p>';
  preloadDishReviewSummaries(dishes);
}

function addCart(id, delta) {
  const dish = DISHES.find(entry => Number(entry.dishId) === id);
  if (!dish || submitting) return 0;
  const before = CART[id] || 0;
  const available = isDishAvailable(dish)
    ? Math.min(MAX_ITEM_QUANTITY, Math.max(0, Number(dish.stockLeft ?? 0))) : 0;
  const quantity = Math.max(0, Math.min(available, (CART[id] ?? 0) + delta));
  if (quantity) CART[id] = quantity;
  else {
    delete CART[id];
    delete CART_NOTES[id];
  }
  renderDishes();
  renderCart();
  return Math.max(0, quantity - before);
}

function updateCartNote(id, note) {
  const key = String(id);
  if (!Object.hasOwn(CART, key) || submitting) return;
  CART_NOTES[key] = String(note ?? "").slice(0, 200);
}

function formatNutritionValue(value) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 }).format(value);
}

function renderCartNutrition(summary) {
  const panel = document.getElementById("cart-nutrition");
  const { items, totals } = summary;
  panel.hidden = items.length === 0;
  if (!items.length) {
    panel.innerHTML = "";
    return;
  }
  const metrics = CART_NUTRIENTS.map(({ key, label, unit }) => {
    const total = totals[key];
    const value = total.missingDishes
      ? `${formatNutritionValue(total.value)} ${unit}（另有 ${total.missingDishes} 道菜未提供，未计入）`
      : `${formatNutritionValue(total.value)} ${unit}`;
    return `<div class="cart-nutrition-total"><span>${label}</span><strong>${value}</strong></div>`;
  }).join("");
  panel.innerHTML = `<h4>整餐营养合计</h4><div class="cart-nutrition-totals">${metrics}</div>`;
}

function renderCart() {
  var items = Object.entries(CART);
  var div = document.getElementById("cart-items");
  const nutritionSummary = summarizeCartNutrition(DISHES, CART);
  const nutritionByDishId = new Map(nutritionSummary.items.map(item => [String(item.dishId), item]));
  document.getElementById("cart-count").textContent = items.reduce(function (s, e) { return s + e[1]; }, 0);
  if (items.length === 0) {
    div.innerHTML = '<div style="color:var(--tl);font-size:.85em">购物车空空如也，快选几道美食吧~</div>';
  } else {
    div.innerHTML = items.map(function (e) {
      var di = DISHES.find(function (d) { return Number(d.dishId) === Number(e[0]); });
      var nm = escapeHtml(di?.dishName || "未知菜品");
      var pr = di ? di.priceCents : 0;
      const declarations = di ? preferenceSummary(di).map(escapeHtml).join(" · ") : "菜品声明暂不可用";
      const dishId = Number(e[0]);
      const note = escapeHtml(CART_NOTES[e[0]] || "");
      const nutrition = nutritionByDishId.get(String(e[0]));
      const contribution = CART_NUTRIENTS.map(({ key, label, unit }) => {
        const value = nutrition.nutrients[key];
        return value == null ? `${label}未提供` : `${label} ${formatNutritionValue(value)} ${unit}`;
      }).join(" · ");
      return '<div class="ci cart-review-item"><span class="cn">' + nm + " × " + e[1] + '</span><span class="cp">¥' + (pr * e[1] / 100).toFixed(2) + '</span><span class="cx" onclick="addCart(' + dishId + ',-' + e[1] + ')">×</span><small class="cart-review-declarations">' + declarations + '</small><small class="cart-review-nutrition">本项营养贡献：' + contribution + '</small><label for="cart-note-' + dishId + '" style="flex:1 0 100%;font-size:.82em;color:var(--tl)">口味备注（选填）</label><textarea id="cart-note-' + dishId + '" class="cart-note" data-cart-note="' + dishId + '" aria-label="菜品备注：' + nm + '" maxlength="200" placeholder="例如：少辣、不加葱" oninput="updateCartNote(' + dishId + ', this.value)"' + (submitting ? ' disabled' : '') + ' style="box-sizing:border-box;flex:1 0 100%;min-height:2.5rem;resize:vertical;padding:7px 9px;border:1px solid var(--b);border-radius:6px;font:inherit;font-size:.85em">' + note + '</textarea>';
    }).join("");
    div.insertAdjacentHTML("beforeend", merchantLabelNotice());
  }
  renderCartNutrition(nutritionSummary);
  const hoursMessage = windowHoursCartMessage();
  const hoursNotice = document.getElementById("window-hours-cart-notice");
  hoursNotice.textContent = hoursMessage;
  hoursNotice.hidden = !hoursMessage;
  var total = items.reduce(function (s, e) {
    var di = DISHES.find(function (d) { return Number(d.dishId) === Number(e[0]); });
    return s + (di ? di.priceCents * e[1] : 0);
  }, 0);
  document.getElementById("cart-total").textContent = (total / 100).toFixed(2);
  document.getElementById("checkout").disabled = submitting || checkingOrderWindow || items.length === 0 || !SELECTED_PICKUP_WINDOW || !windowCanAcceptOrders(windowHoursStatus);
}

function onPickupWindowChange() {
  SELECTED_PICKUP_WINDOW = document.getElementById("pickup-window").value;
  renderCart();
}

async function placeOrder() {
  if (!session.user && !demoMode()) { window.showLogin(); return; }
  if (submitting || checkingOrderWindow) return;
  checkingOrderWindow = true;
  renderCart();
  const currentWindowStatus = await loadStudentWindowHours({ force: true });
  checkingOrderWindow = false;
  renderCart();
  if (!windowCanAcceptOrders(currentWindowStatus)) {
    renderCart();
    toast("窗口当前暂不能接单，购物车内容已保留", "er");
    return;
  }
  const items = Object.entries(CART).map(([dishId, quantity]) => ({
    dishId: Number(dishId), quantity, note: String(CART_NOTES[dishId] || "").trim()
  }));
  if (!items.length) { toast("请先选择菜品", "er"); return; }
  const unavailable = items.some(item => {
    const dish = DISHES.find(entry => Number(entry.dishId) === item.dishId);
    return !isDishAvailable(dish) || Number(dish.stockLeft) < item.quantity;
  });
  if (unavailable) {
    reconcileCartToStock();
    toast("部分菜品已售罄或暂不可售，购物车已更新", "er");
    return;
  }
  if (!SELECTED_PICKUP_WINDOW) { toast("请选择仍有余量的取餐时段", "er"); return; }
  const pickupWindow = SELECTED_PICKUP_WINDOW;
  const body = JSON.stringify({ merchantId: SM, items, pickupWindow });
  const storageKey = `canteen-checkout-${demoMode() ? "demo" : (session.user?.id ?? "current")}`;
  const last = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
  const key = last?.body === body ? last.key : Array.from(
    crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")
  ).join("");
  sessionStorage.setItem(storageKey, JSON.stringify({ body, key }));
  const checkout = document.getElementById("checkout");
  submitting = checkout.disabled = true;
  renderCart();
  try {
    const result = await api("/api/order/orders", {
      method: "POST", headers: { "Idempotency-Key": key }, body
    });
    if (result.code !== 0) {
      if ([401, 409, 20001, 20002, 30005].includes(result.code)) sessionStorage.removeItem(storageKey);
      await Promise.all([loadDishes(), loadPickupWindows(), loadStudentWindowHours()]);
      toast(result.message, "er");
      return;
    }
    sessionStorage.removeItem(storageKey);
    lastConfirmedOrderId = Number(result.data.id);
    showOrderConfirmation(result.data);
    CART = {};
    CART_NOTES = {};
    renderCart();
    renderDishes();
    toast(`订单已创建，预约 ${result.data.pickupWindow || SELECTED_PICKUP_WINDOW}，请确认支付`);
    loadPickupWindows();
    filterOrders("ACTIVE");
    switchTab("orders");
  } finally {
    submitting = false;
    renderCart();
  }
}

async function loadOrders() {
  if ((!session.user && !demoMode()) || CT !== "orders") return;
  const request = ++ordersVersion;
  const result = await api("/api/order/orders?page=1&size=50");
  if (request !== ordersVersion || result.code !== 0 || (!session.user && !demoMode()) || CT !== "orders") return;
  const confirmedOrder = result.data.records.find(order => Number(order.id) === lastConfirmedOrderId);
  if (confirmedOrder) showOrderConfirmation(confirmedOrder);
  const matchesFilter = order => {
    if (OF === "ACTIVE") return ["CREATED", "PAID", "PREPARING", "READY_FOR_PICKUP", "WAITING_PICKUP"].includes(order.status);
    if (OF === "CLOSED") return ["CANCELLED", "CANCELED", "TIMEOUT_CLOSED"].includes(order.status);
    if (OF === "READY_FOR_PICKUP") return ["READY_FOR_PICKUP", "WAITING_PICKUP"].includes(order.status);
    if (OF === "COMPLETED") return ["COMPLETED", "PICKED_UP"].includes(order.status);
    return order.status === OF;
  };
  activeOrders = result.data.records.filter(matchesFilter);
  renderOrders(activeOrders);
  const completedDishIds = [...new Set(activeOrders
    .filter(order => ["COMPLETED", "PICKED_UP"].includes(order.status))
    .flatMap(order => order.items || [])
    .map(item => Number(item.dishId))
    .filter(dishId => dishId > 0))];
  await Promise.all(completedDishIds.map(dishId => dishReviews.load(dishId).catch(() => null)));
  if (request !== ordersVersion || CT !== "orders") return;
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
  return '<div class="oitems">' + o.items.map(function (it) {
    const name = escapeHtml(it.dishNameSnapshot || "菜品");
    const declarationSnapshot = {
      ingredients: it.ingredientsSnapshot,
      allergens: it.allergensSnapshot,
      dietaryTags: it.dietaryTagsSnapshot,
      allergenInfoProvided: it.allergenInfoProvidedSnapshot
    };
    const hasDeclarationSnapshot = Object.values(declarationSnapshot).some(value => value != null);
    const declaration = hasDeclarationSnapshot
      ? preferenceSummary(declarationSnapshot).map(escapeHtml).join(" · ")
      : "下单时菜品声明信息未提供";
    const dishId = Number(it.dishId);
    const orderId = Number(o.id);
    const orderItemId = Number(it.id);
    const isCompleted = ["COMPLETED", "PICKED_UP"].includes(o.status);
    const review = isCompleted ? ownReviewFor(orderId, orderItemId, dishId) : null;
    const reviewAction = isCompleted && dishId > 0 && orderItemId > 0
      ? `<div class="order-dish-review">${review
        ? `<small>我的评价 · ${Number(review.rating) || 0} 分：${escapeHtml(review.content || "")}</small>
          <button class="bt bt-o bt-sm" type="button" onclick="showDishReviewEditor(${orderId},${orderItemId})">修改评价</button>
          <button class="bt bt-g bt-sm" type="button" onclick="deleteDishReview(${orderId},${orderItemId},${dishId})">删除评价</button>`
        : `<button class="bt bt-o bt-sm" type="button" onclick="showDishReviewEditor(${orderId},${orderItemId})">评价菜品</button>`}
        <div class="dish-review-editor" data-review-editor data-order-id="${orderId}" data-order-item-id="${orderItemId}" data-dish-id="${dishId}" hidden></div></div>`
      : "";
    const note = String(it.note || "").trim();
    const noteDetail = note ? `<small class="order-item-note">口味备注：${escapeHtml(note)}</small>` : "";
    return `<div class="order-item-detail"><span>${name} × ${Number(it.quantity) || 0}</span>${favoriteDishes.favoriteButtonHtml(it.dishId, o.merchantId, it.dishNameSnapshot || "菜品")}<small>下单时商户声明：${declaration}</small>${noteDetail}${reviewAction}</div>`;
  }).join("") + `<div class="ab"><button class="bt bt-o bt-sm" type="button" data-order-again="${Number(o.id)}" aria-label="订单 ${Number(o.id)} 明细再次购买">🔁 从订单明细再次购买</button></div></div>` + merchantLabelNotice();
}

function showOrderConfirmation(order) {
  const panel = document.getElementById("order-confirmation");
  if (!panel || !order) return;
  const pickupWindow = order.pickupWindow ? order.pickupWindow.replace("-", "–") : "待确认";
  const paymentAction = order.status === "CREATED"
    ? '<button class="bt bt-p bt-sm" onclick="orderOperation(this,' + Number(order.id) + ',\'pay\')">确认支付并开始备餐</button>'
    : "";
  panel.innerHTML = '<h3>预约已确认 · 订单 #' + Number(order.id) + '</h3>'
    + '<p>取餐时段 ' + escapeHtml(pickupWindow) + ' · ' + escapeHtml(order.counterId || "窗口待确认") + '</p>'
    + renderStudentOrderProgress(order.status) + renderStudentPickupCode(order, escapeHtml) + '<div class="confirmation-actions">' + paymentAction
    + '<button class="bt bt-o bt-sm" type="button" onclick="hideOrderConfirmation()">收起</button></div>';
  panel.classList.remove("hidden");
}

async function copyPickupCode(button) {
  try {
    await navigator.clipboard.writeText(button.dataset.pickupCode);
    toast("取餐码已复制");
  } catch {
    toast("无法访问剪贴板，请手动复制取餐码", "er");
  }
}

function hideOrderConfirmation() {
  document.getElementById("order-confirmation").classList.add("hidden");
}

function renderOrders(os) {
  var div = document.getElementById("order-list");
  if (os.length === 0) { div.innerHTML = '<div class="em"><div class="ic">📭</div><p>暂无此类订单</p></div>'; return; }
  div.innerHTML = os.map(function (o) {
    var html = '<div class="oc"><div class="oh"><span><span class="oi">#' + Number(o.id) + '</span> <span class="os s-' + escapeHtml(o.status) + '">' + escapeHtml(studentStatusLabel(o.status, statusLabel)) + '</span></span><span style="font-weight:700;color:var(--p)">¥' + (o.totalCents / 100).toFixed(2) + '</span></div>';
    html += renderStudentOrderProgress(o.status);
    html += '<div class="od">';
    if (o.pickupWindow) html += '预约时段：<strong>' + escapeHtml(o.pickupWindow.replace("-", "–")) + '</strong> · ';
    html += '窗口：' + escapeHtml(o.counterId || "—") + '</div>';
    html += renderStudentPickupCode(o, escapeHtml);
    if (["PAID", "PREPARING"].includes(o.status)) {
      html += `<p data-eta-order="${Number(o.id)}" data-counter="${escapeHtml(o.counterId)}"></p>`;
    }
    html += renderOrderItems(o);
    html += `<div class="ab">${orderActions(o)}<button class="bt bt-o bt-sm" type="button" data-order-again="${Number(o.id)}" aria-label="订单 ${Number(o.id)} 再来一单">🔁 再来一单</button></div></div>`;
    return html;
  }).join("");
}

async function refreshOrders(button) {
  if (button) {
    button.disabled = true;
    button.textContent = "正在刷新";
  }
  try {
    await loadOrders();
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "刷新订单";
    }
  }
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
  applyDinerPreferences();
  document.getElementById("profile-auth-note").classList.toggle("hidden", !!session.user || demoMode());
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
  switchTab, onLoginSuccess, onMenuMerchantChange, onPickupWindowChange, addCart, updateCartNote, placeOrder, filterOrders, refreshOrders,
  orderOperation, openDishDetails, closeDishDetails, showProfileEdit, hideProfileEdit, saveProfile,
  saveProfilePreferences,
  copyPickupCode, hideOrderConfirmation,
  showDishReviewEditor, hideDishReviewEditor, saveDishReview, deleteDishReview, changeDishReviewPage,
  onLogout() {
    ++menuVersion;
    ++ordersVersion;
    CART = {};
    CART_NOTES = {};
    lastConfirmedOrderId = null;
    hideOrderConfirmation();
    DISHES = [];
    activeOrders = [];
    orderAgain.clear();
    favoriteDishes.clear();
    savedMeals.load();
    dishReviews.clear();
    eta.clear();
    renderCart();
    renderOrders([]);
    switchTab("menu");
  }
});

initDemoControls();
document.addEventListener("favorite-dishes:updated", () => {
  renderDishes();
  if (activeOrders.length) renderOrders(activeOrders);
});
document.getElementById("dish-search").addEventListener("input", renderDishes);
document.getElementById("dish-available").addEventListener("change", renderDishes);
document.querySelectorAll("[data-allergen-filter], [data-dietary-filter]").forEach(input => input.addEventListener("change", saveDinerPreferences));
document.getElementById("custom-allergen-filter").addEventListener("change", saveDinerPreferences);
document.getElementById("include-unknown-allergens").addEventListener("change", saveDinerPreferences);
document.getElementById("calorie-limit").addEventListener("input", renderDishes);
document.getElementById("protein-min").addEventListener("input", renderDishes);
document.getElementById("pickup-window").addEventListener("change", onPickupWindowChange);
document.querySelectorAll("[data-profile-allergen], [data-profile-dietary]").forEach(input => input.addEventListener("change", saveProfilePreferences));
document.getElementById("profile-custom-allergens").addEventListener("change", saveProfilePreferences);
document.getElementById("profile-include-unknown-allergens").addEventListener("change", saveProfilePreferences);
applyDinerPreferences();
const topics = counters.flatMap(counter => [`/topic/screen/${counter}`, `/topic/eta/${counter}`]);
subscribeQueues(topics, (topic, payload) => {
  if (topic?.startsWith("/topic/eta/") && Array.isArray(payload)) updateEstimates(topic.split("/").at(-1), payload, Date.now());
  if (CT === "orders") loadOrders();
  if (!topic && CT === "menu") loadDishes();
});
setInterval(renderCountdowns, 1000);
setInterval(loadOrders, 8000);
setInterval(() => {
  if (CT === "menu" && document.visibilityState === "visible" && !submitting) {
    loadDishes();
  }
}, 5000);
setInterval(() => {
  if (CT === "menu" && document.visibilityState === "visible" && !submitting) loadStudentWindowHours();
}, 30000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && CT === "menu") loadStudentWindowHours();
});
window.addEventListener("focus", () => {
  if (CT === "menu") loadStudentWindowHours();
});
initAuth().then(() => {
  if (!session.user) loadDishes();
  loadStudentWindowHours();
  loadPickupWindows();
  favoriteDishes.loadFavorites();
});
