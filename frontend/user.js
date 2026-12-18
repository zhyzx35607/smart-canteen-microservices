import { api, escapeHtml, initAuth, MERCHANTS, roleLabel, session, statusLabel, toast, updateUserBar } from "./common/api.js";
import { demoMode } from "./common/runtime.js";
import { initDemoControls } from "./common/demo.js";
import { subscribeQueues } from "./common/realtime.js";
import { etaDeadline, formatEta } from "./common/queue.js";
import { createOrderAgain } from "./reorder/index.js";
import { createFavoriteDishes } from "./favorite-dishes/index.js";
import { createSavedMeals } from "./saved-meals/index.js";
import { createDishReviews, reviewDate, reviewSummaryText } from "./dish-reviews/index.js";
import { formatWindowTime, menuOrderabilityStatus, renderWindowHours, windowCanAcceptOrders } from "./window-hours/student.js";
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
let OF = "ALL";
let orderPage = 1;
const ORDER_PAGE_SIZE = 20;
let submitting = false;
let menuVersion = 0;
let windowHoursVersion = 0;
let windowHoursStatus = null;
let windowHoursDetails = null;
let menuWindowOrderability = null;
let checkingOrderWindow = false;
let pickupWindowVersion = 0;
let ordersVersion = 0;
let orderDetailVersion = 0;
let activeOrders = [];
let lastConfirmedOrderId = null;
let detailReviewDishId = null;
let detailReviewPage = 1;
let detailReviewLoadVersion = 0;
const GROUP_CART_STORAGE_PREFIX = "canteen-group-cart-code-v1-";
let groupCart = null;
let groupCartCode = "";
let groupCartOwnerId = null;
let groupCartMenu = [];
let groupCartMenuLoaded = false;
let groupCartMenuErrorMessage = "";
let groupCartSlots = [];
let groupCartHours = null;
let groupCartSelectedPickupWindow = "";
let groupCartResourceMessage = "";
let groupCartRequestVersion = 0;
let groupCartResourceVersion = 0;
let groupCartBusy = false;
let groupCartSubmitting = false;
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
  renderGroupCart();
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
  renderGroupCart();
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

function allergenLabelText(dish) {
  const allergens = splitAllergens(dish?.allergens);
  if (!allergenInfoProvided(dish)) return "过敏原信息未提供";
  return allergens.length ? `含${allergens.join("、")}` : "已声明未标注过敏原";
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

function groupCartUserId() {
  const id = session.user?.id;
  return id === null || id === undefined ? null : String(id);
}

function groupCartStorageKey(userId = groupCartUserId()) {
  return userId === null ? null : GROUP_CART_STORAGE_PREFIX + encodeURIComponent(userId);
}

function groupCartStoreCode(code, userId = groupCartUserId()) {
  const key = groupCartStorageKey(userId);
  if (!key) return;
  try {
    if (code) localStorage.setItem(key, code);
    else localStorage.removeItem(key);
  } catch {
    toast("无法在此设备保存拼单码，请复制后妥善保管", "er");
  }
}

function groupCartSetNotice(message) {
  const notice = document.getElementById("group-cart-live-notice");
  notice.textContent = message || "";
  notice.hidden = !message;
}

function groupCartFormalAccountRequired() {
  if (demoMode()) {
    groupCartSetNotice("离线演示不支持多人拼单，请退出演示并使用正式账号。 ");
    return false;
  }
  if (!session.user) {
    groupCartSetNotice("请先登录正式账号，再创建或加入拼单。");
    window.showLogin?.();
    return false;
  }
  return true;
}

function renderGroupCartShell() {
  const demoNotice = document.getElementById("group-cart-demo-notice");
  const authNotice = document.getElementById("group-cart-auth-notice");
  const createButton = document.getElementById("group-cart-create");
  const joinButton = document.getElementById("group-cart-join");
  const codeInput = document.getElementById("group-cart-code-input");
  const refreshButton = document.getElementById("group-cart-refresh");
  const merchantLabel = document.getElementById("group-cart-merchant-label");
  const start = document.getElementById("group-cart-start");
  const content = document.getElementById("group-cart-content");
  const isDemo = demoMode();
  const authenticated = Boolean(session.user) && !isDemo;
  const hasCart = Boolean(groupCart);

  demoNotice.textContent = "离线演示不支持多人拼单；拼单功能仅限正式账号使用。";
  demoNotice.hidden = !isDemo;
  authNotice.textContent = "请登录正式账号后创建或加入拼单。";
  authNotice.hidden = isDemo || authenticated;
  const merchant = MERCHANTS[SM];
  merchantLabel.textContent = `创建拼单使用菜单页当前选择的窗口：${merchant?.name || `窗口 ${SM}`}`;
  createButton.disabled = !authenticated || groupCartBusy || hasCart;
  joinButton.disabled = !authenticated || groupCartBusy || hasCart;
  codeInput.disabled = !authenticated || groupCartBusy || hasCart;
  refreshButton.hidden = !hasCart;
  refreshButton.disabled = groupCartBusy;
  start.hidden = hasCart || Boolean(groupCartCode && groupCartBusy);
  content.hidden = !hasCart && !(groupCartCode && groupCartBusy);
  if (!hasCart && groupCartCode && groupCartBusy) {
    content.innerHTML = '<p class="em">正在恢复此账号保存的拼单…</p>';
  }
}

function groupCartMoney(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

function groupCartStatusLabel(status) {
  return ({ OPEN: "拼单中", EXPIRED: "已过期", SUBMITTED: "已提交" })[status] || status || "状态未知";
}

function groupCartSlotValue(slot) {
  return String(slot?.value || (slot?.start && slot?.end ? `${slot.start}-${slot.end}` : ""));
}

function renderGroupCart() {
  renderGroupCartShell();
  const content = document.getElementById("group-cart-content");
  if (!groupCart) return;

  const currentUserId = groupCartUserId();
  const members = Array.isArray(groupCart.members) ? groupCart.members : [];
  const currentMember = members.find(member => String(member.userId) === currentUserId);
  const isCreator = String(groupCart.creatorUserId) === currentUserId;
  const isOpen = groupCart.status === "OPEN";
  const canEdit = isOpen && currentMember?.status === "ACTIVE" && !groupCartBusy;
  const canSubmit = isOpen && isCreator && !groupCartBusy;
  const activeItems = members.filter(member => member.status === "ACTIVE")
    .flatMap(member => Array.isArray(member.items) ? member.items : []);
  const totalItems = activeItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const menuDishes = groupCartMenu.filter(dish => dish && Number(dish.dishId) > 0);
  const currentlyAvailableDishes = menuDishes.filter(isDishAvailable);
  const excludedAllergens = dinerPreferences.excludedAllergens;
  const availableDishes = currentlyAvailableDishes.filter(dish => {
    const allergens = splitAllergens(dish.allergens);
    const unknownAllergens = !allergenInfoProvided(dish);
    return !excludedAllergens.some(allergen => includesAny(allergens, ALLERGEN_ALIASES[allergen] || [allergen]))
      && (!unknownAllergens || !excludedAllergens.length || dinerPreferences.includeUnknownAllergens);
  });
  const currentSlots = Array.isArray(groupCartSlots) ? groupCartSlots : [];
  const availableSlots = currentSlots.filter(slot => Number(slot.remaining) > 0);
  if (!availableSlots.some(slot => groupCartSlotValue(slot) === groupCartSelectedPickupWindow)) {
    groupCartSelectedPickupWindow = groupCartSlotValue(availableSlots[0]);
  }
  const hoursText = !groupCartHours
    ? "正在查询窗口营业状态…"
    : groupCartHours.errorMessage
      ? `暂时无法确认营业状态：${groupCartHours.errorMessage}`
      : groupCartHours.orderabilityMessage || (windowCanAcceptOrders(groupCartHours)
        ? "窗口营业中，可提交订单。"
        : groupCartHours.status === "PAUSED" ? "窗口临时暂停接单。" : "窗口当前未营业或暂不接单。");
  const nextMeal = formatWindowTime(groupCartHours?.nextMealAt ?? groupCartHours?.nextOpenAt);
  const menuMessage = !groupCartMenuLoaded
    ? groupCartMenuErrorMessage || "今日菜单暂不可用，稍后刷新重试。"
    : !menuDishes.length
      ? "今日菜单暂无菜品。"
      : !currentlyAvailableDishes.length
        ? "今日暂无当前可售菜品。"
        : !availableDishes.length
          ? "没有符合当前过敏原筛选条件的可售菜品。"
          : "";
  const memberMarkup = members.map(member => {
    const ownMember = String(member.userId) === currentUserId;
    const active = member.status === "ACTIVE";
    const role = member.isCreator ? " · 创建者" : "";
    const identity = ownMember ? `你${role}` : `成员 #${escapeHtml(member.userId)}${role}`;
    const items = Array.isArray(member.items) ? member.items : [];
    const itemMarkup = items.length ? items.map(item => {
      const editableItem = canEdit && ownMember;
      const itemId = Number(item.id);
      const safeItemId = Number.isSafeInteger(itemId) && itemId > 0 ? itemId : 0;
      const note = String(item.note || "");
      const menuDish = groupCartMenu.find(dish => Number(dish?.dishId) === Number(item.dishId));
      const allergenMarkup = menuDish
        ? `<div><small>当前菜单的过敏原声明</small><div class="diet-badges">${allergenBadges(menuDish)}</div></div>`
        : '<small>过敏原信息无法核实（当前菜单中未找到该菜品）</small>';
      return `<div class="group-cart-item">
        <strong>${escapeHtml(item.dishName || `菜品 #${item.dishId}`)} × ${Number(item.quantity) || 0}</strong>
        <strong>¥${groupCartMoney(item.lineTotalCents)}</strong>
        ${allergenMarkup}
        ${editableItem && safeItemId ? `<label for="group-cart-qty-${safeItemId}">数量（1–100）</label>
          <input id="group-cart-qty-${safeItemId}" type="number" min="1" max="100" value="${Number(item.quantity) || 1}" aria-label="${escapeHtml(item.dishName || "菜品")}数量" ${groupCartBusy ? "disabled" : ""}>
          <label for="group-cart-note-${safeItemId}">备注</label>
          <textarea id="group-cart-note-${safeItemId}" maxlength="200" aria-label="${escapeHtml(item.dishName || "菜品")}备注" ${groupCartBusy ? "disabled" : ""}>${escapeHtml(note)}</textarea>
          <div class="group-cart-item-controls"><button class="bt bt-o bt-sm" type="button" onclick="groupCartSaveItem(${safeItemId})" ${groupCartBusy ? "disabled" : ""}>保存修改</button></div>`
          : `<small>${note ? `备注：${escapeHtml(note)}` : "无备注"}</small>`}
      </div>`;
    }).join("") : '<p class="group-cart-notice">尚未添加菜品。</p>';
    return `<article class="group-cart-member">
      <h4><span>${identity}</span><span class="group-cart-status">${active ? "已加入" : "已退出"}</span></h4>
      <p>小计：¥${groupCartMoney(member.subtotalCents)}</p>
      ${itemMarkup}
    </article>`;
  }).join("");
  const dishOptions = availableDishes.map(dish => {
    const dishId = Number(dish.dishId);
    return `<option value="${dishId}">${escapeHtml(dish.dishName || `菜品 #${dishId}`)} · ¥${groupCartMoney(dish.priceCents)} · 库存 ${Math.max(0, Number(dish.stockLeft || 0))} · ${escapeHtml(allergenLabelText(dish))}</option>`;
  }).join("");
  const slotOptions = currentSlots.map(slot => {
    const value = groupCartSlotValue(slot);
    const remaining = Number(slot.remaining) || 0;
    const label = slot.label || `${slot.start || ""}–${slot.end || ""}`;
    return `<option value="${escapeHtml(value)}" ${value === groupCartSelectedPickupWindow ? "selected" : ""} ${remaining <= 0 ? "disabled" : ""}>${escapeHtml(label)} · ${remaining > 0 ? `余量 ${remaining}` : "已约满"}</option>`;
  }).join("");
  const canUsePickup = canSubmit && windowCanAcceptOrders(groupCartHours) && availableSlots.length > 0;
  const cartMerchant = MERCHANTS[groupCart.merchantId];
  const creatorControls = isCreator && isOpen ? `<section class="group-cart-card">
    <h3>创建者提交订单</h3>
    <p>${escapeHtml(hoursText)}</p>
    ${nextMeal ? `<p>下一次开餐：${escapeHtml(nextMeal)}</p>` : ""}
    ${groupCartResourceMessage ? `<p class="group-cart-notice">${escapeHtml(groupCartResourceMessage)}</p>` : ""}
    <label class="group-cart-pickup" for="group-cart-pickup-window">取餐时段
      <select id="group-cart-pickup-window" onchange="groupCartPickupWindowChanged(this.value)" ${!availableSlots.length || groupCartBusy ? "disabled" : ""}>
        ${slotOptions || '<option value="">暂无可预约时段</option>'}
      </select>
    </label>
    <button class="bt bt-p" type="button" onclick="groupCartSubmit()" ${!canUsePickup || totalItems === 0 || groupCartSubmitting ? "disabled" : ""}>${groupCartSubmitting ? "正在提交…" : "提交整单"}</button>
  </section>` : "";
  const editControls = canEdit ? `<section class="group-cart-card">
    <h3>添加你的菜品</h3>
    ${menuMessage ? `<p class="group-cart-notice">${escapeHtml(menuMessage)}</p>` : ""}
    <div class="group-cart-pickup">
      <label for="group-cart-dish">今日菜单</label>
      <select id="group-cart-dish" ${!availableDishes.length || groupCartBusy ? "disabled" : ""}>
        ${dishOptions || '<option value="">今日暂无可添加菜品</option>'}
      </select>
      <label for="group-cart-add-quantity">数量（1–100）</label>
      <input id="group-cart-add-quantity" type="number" min="1" max="100" value="1" ${groupCartBusy ? "disabled" : ""}>
      <label for="group-cart-add-note">备注（选填，最多 200 字）</label>
      <textarea id="group-cart-add-note" maxlength="200" placeholder="例如：少辣、不加葱" ${groupCartBusy ? "disabled" : ""}></textarea>
      <button class="bt bt-p" type="button" onclick="groupCartAddItem()" ${!availableDishes.length || groupCartBusy ? "disabled" : ""}>加入我的拼单</button>
    </div>
    <p class="group-cart-notice">单道菜不能单独删除；可将数量改为 1。退出拼单会删除你添加的全部菜品和备注。</p>
  </section>` : "";
  const leaveControl = isOpen && currentMember?.status === "ACTIVE"
    ? '<button class="bt bt-o bt-sm" type="button" onclick="groupCartLeave()" ' + (groupCartBusy ? "disabled" : "") + ">退出拼单并清除我的菜品</button>"
    : "";
  const submittedOrder = groupCart.submittedOrderId ? `<p>订单编号：${escapeHtml(groupCart.submittedOrderId)}</p>` : "";

  content.innerHTML = `<div class="group-cart-entry">
    <strong>拼单码：${escapeHtml(groupCart.code)}</strong>
    <button class="bt bt-o bt-sm" type="button" onclick="copyGroupCartCode()">复制拼单码</button>
    <span class="group-cart-status">${escapeHtml(groupCartStatusLabel(groupCart.status))}</span>
  </div>
  <div class="group-cart-layout">
    <section class="group-cart-card">
      <h3>拼单汇总</h3>
      <p>窗口：${escapeHtml(cartMerchant?.name || `窗口 ${groupCart.merchantId}`)}</p>
      <p>成员：${members.filter(member => member.status === "ACTIVE").length} 人 · 菜品：${totalItems} 份</p>
      <div class="group-cart-total"><span>拼单总额</span><span>¥${groupCartMoney(groupCart.totalCents)}</span></div>
      ${submittedOrder}
      ${leaveControl}
    </section>
    ${editControls}
    ${creatorControls}
  </div>
  <section class="group-cart-members" aria-label="拼单成员与菜品"><h3>成员清单</h3>${memberMarkup || '<p>暂无成员信息。</p>'}</section>`;
}

async function loadGroupCartResources(cart = groupCart) {
  if (!cart || demoMode() || !session.user) return null;
  const request = ++groupCartResourceVersion;
  const code = String(cart.code);
  const merchantId = Number(cart.merchantId);
  const [menuResult, slotsResult, hoursResult] = await Promise.all([
    api(`/api/menu/daily?merchantId=${encodeURIComponent(merchantId)}`),
    api(`/api/order/orders/pickup-windows?merchantId=${encodeURIComponent(merchantId)}`),
    api(`/api/menu/merchants/${encodeURIComponent(merchantId)}/window-hours`)
  ]);
  if (request !== groupCartResourceVersion || groupCart?.code !== code || groupCartUserId() !== groupCartOwnerId) return null;
  groupCartMenuLoaded = menuResult?.code === 0 && Array.isArray(menuResult.data?.items);
  groupCartMenu = groupCartMenuLoaded ? menuResult.data.items : [];
  groupCartMenuErrorMessage = groupCartMenuLoaded
    ? ""
    : menuResult?.message || "今日菜单暂不可用，稍后刷新重试。";
  groupCartSlots = slotsResult?.code === 0 && Array.isArray(slotsResult.data?.slots) ? slotsResult.data.slots : [];
  const menuOrderability = menuResult?.code === 0 ? menuOrderabilityStatus(menuResult.data) : null;
  const hoursDetails = hoursResult?.code === 0 && hoursResult.data ? hoursResult.data : null;
  groupCartHours = menuOrderability
    ? {
      ...menuOrderability,
      ...(hoursDetails?.status === menuOrderability.status ? {
        todayPeriods: hoursDetails.todayPeriods,
        nextOpenAt: hoursDetails.nextOpenAt,
        resumeAt: hoursDetails.resumeAt,
        pauseReason: hoursDetails.pauseReason
      } : {})
    }
    : hoursDetails || { status: "CLOSED", acceptingOrders: false, errorMessage: hoursResult?.message || "请稍后刷新重试" };
  groupCartResourceMessage = groupCartMenuLoaded ? "" : groupCartMenuErrorMessage;
  if (slotsResult?.code !== 0) groupCartResourceMessage ||= slotsResult?.message || "取餐时段暂不可用";
  if (hoursResult?.code !== 0 && !menuOrderability) groupCartResourceMessage ||= hoursResult?.message || "营业状态暂不可用";
  const available = groupCartSlots.filter(slot => Number(slot.remaining) > 0);
  if (!available.some(slot => groupCartSlotValue(slot) === groupCartSelectedPickupWindow)) {
    groupCartSelectedPickupWindow = groupCartSlotValue(available[0]);
  }
  renderGroupCart();
  return { menu: groupCartMenu, slots: groupCartSlots, hours: groupCartHours };
}

function clearGroupCartMemory() {
  groupCartRequestVersion++;
  groupCartResourceVersion++;
  groupCart = null;
  groupCartCode = "";
  groupCartOwnerId = null;
  groupCartMenu = [];
  groupCartMenuLoaded = false;
  groupCartMenuErrorMessage = "";
  groupCartSlots = [];
  groupCartHours = null;
  groupCartSelectedPickupWindow = "";
  groupCartResourceMessage = "";
  groupCartBusy = false;
  groupCartSubmitting = false;
  renderGroupCart();
}

function groupCartRestoreForCurrentUser() {
  renderGroupCart();
  if (demoMode() || !session.user) return;
  const userId = groupCartUserId();
  if (!userId) return;
  if (groupCartOwnerId && groupCartOwnerId !== userId) clearGroupCartMemory();
  groupCartOwnerId = userId;
  const key = groupCartStorageKey(userId);
  let savedCode = "";
  try { savedCode = key ? localStorage.getItem(key) || "" : ""; } catch { /* storage may be disabled */ }
  if (!savedCode) {
    groupCartCode = "";
    groupCart = null;
    renderGroupCart();
    return;
  }
  if (groupCart?.code === savedCode || groupCartBusy) return;
  groupCartCode = savedCode;
  groupCartRefresh({ silent: true });
}

async function groupCartRefresh({ silent = false } = {}) {
  if (!groupCartFormalAccountRequired()) return;
  const code = groupCart?.code || groupCartCode;
  if (!code || groupCartBusy) return;
  const userId = groupCartUserId();
  const request = ++groupCartRequestVersion;
  groupCartOwnerId = userId;
  groupCartBusy = true;
  renderGroupCart();
  const result = await api(`/api/order/group-carts/${encodeURIComponent(code)}`);
  if (request !== groupCartRequestVersion || groupCartUserId() !== userId) return;
  if (result?.code !== 0 || !result.data) {
    groupCartSetNotice(result?.message || "拼单加载失败，请稍后重试。");
    if (!silent) toast(result?.message || "拼单加载失败", "er");
    groupCartBusy = false;
    renderGroupCart();
    return;
  }
  groupCart = result.data;
  groupCartCode = String(result.data.code || code);
  groupCartStoreCode(groupCartCode, userId);
  groupCartSetNotice("");
  await loadGroupCartResources(groupCart);
  if (request === groupCartRequestVersion) {
    groupCartBusy = false;
    renderGroupCart();
    if (!silent) toast("拼单已刷新", "ok");
  }
}

async function groupCartStartRequest(path, options, successMessage) {
  if (!groupCartFormalAccountRequired() || groupCartBusy || groupCart) return;
  const userId = groupCartUserId();
  const request = ++groupCartRequestVersion;
  groupCartOwnerId = userId;
  groupCartBusy = true;
  renderGroupCart();
  const result = await api(path, options);
  if (request !== groupCartRequestVersion || groupCartUserId() !== userId) return;
  if (result?.code !== 0 || !result.data?.code) {
    groupCartSetNotice(result?.message || "拼单操作失败，请稍后重试。");
    toast(result?.message || "拼单操作失败", "er");
    groupCartBusy = false;
    renderGroupCart();
    return;
  }
  groupCart = result.data;
  groupCartCode = String(result.data.code);
  groupCartStoreCode(groupCartCode, userId);
  groupCartSetNotice(successMessage);
  await loadGroupCartResources(groupCart);
  if (request === groupCartRequestVersion) {
    groupCartBusy = false;
    renderGroupCart();
    toast(successMessage, "ok");
  }
}

function groupCartCreate() {
  if (!groupCartFormalAccountRequired()) return;
  const merchantId = Number(SM);
  if (!MERCHANTS[merchantId]) {
    groupCartSetNotice("请选择有效的窗口后再创建拼单。");
    return;
  }
  groupCartStartRequest("/api/order/group-carts", {
    method: "POST", body: JSON.stringify({ merchantId })
  }, "拼单已创建，可复制拼单码分享给朋友。");
}

function groupCartJoin() {
  if (!groupCartFormalAccountRequired()) return;
  const code = document.getElementById("group-cart-code-input").value.trim().toUpperCase();
  if (!code || code.length > 32) {
    groupCartSetNotice("请输入有效的拼单码。");
    return;
  }
  groupCartStartRequest(`/api/order/group-carts/${encodeURIComponent(code)}/join`, {
    method: "POST"
  }, "已加入拼单，可以添加自己的菜品。");
}

async function groupCartMutate(path, body, successMessage, afterSuccess) {
  if (!groupCartFormalAccountRequired() || !groupCart || groupCartBusy || groupCart.status !== "OPEN") return;
  const code = String(groupCart.code);
  const userId = groupCartUserId();
  const request = ++groupCartRequestVersion;
  groupCartBusy = true;
  renderGroupCart();
  const result = await api(path(code), { method: body.method, body: body.payload ? JSON.stringify(body.payload) : undefined });
  if (request !== groupCartRequestVersion || groupCartUserId() !== userId || groupCart?.code !== code) return;
  if (result?.code !== 0 || !result.data) {
    groupCartSetNotice(result?.message || "拼单更新失败，请稍后重试。");
    toast(result?.message || "拼单更新失败", "er");
    groupCartBusy = false;
    renderGroupCart();
    return;
  }
  groupCart = result.data;
  groupCartCode = String(result.data.code || code);
  groupCartStoreCode(groupCartCode, userId);
  if (afterSuccess) afterSuccess(result.data, userId);
  else groupCartSetNotice(successMessage);
  if (request === groupCartRequestVersion) {
    groupCartBusy = false;
    renderGroupCart();
    toast(successMessage, "ok");
  }
}

function groupCartAddItem() {
  if (!groupCartFormalAccountRequired() || !groupCart) return;
  const dishId = Number(document.getElementById("group-cart-dish").value);
  const quantity = Number(document.getElementById("group-cart-add-quantity").value);
  const note = document.getElementById("group-cart-add-note").value.trim();
  if (!Number.isSafeInteger(dishId) || dishId < 1 || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
    groupCartSetNotice("请选择菜品，并填写 1–100 的整数数量。");
    return;
  }
  if (note.length > 200) {
    groupCartSetNotice("备注最多 200 个字符。");
    return;
  }
  groupCartMutate(code => `/api/order/group-carts/${encodeURIComponent(code)}/items`, {
    method: "POST", payload: { dishId, quantity, note }
  }, "菜品已加入你的拼单。");
}

function groupCartSaveItem(itemId) {
  if (!groupCartFormalAccountRequired() || !groupCart) return;
  const id = Number(itemId);
  const ownMember = groupCart.members?.find(member => String(member.userId) === groupCartUserId() && member.status === "ACTIVE");
  const item = ownMember?.items?.find(entry => Number(entry.id) === id);
  if (!item || groupCart.status !== "OPEN") return;
  const quantity = Number(document.getElementById(`group-cart-qty-${id}`)?.value);
  const note = document.getElementById(`group-cart-note-${id}`)?.value.trim() || "";
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
    groupCartSetNotice("数量必须是 1–100 的整数。");
    return;
  }
  if (note.length > 200) {
    groupCartSetNotice("备注最多 200 个字符。");
    return;
  }
  groupCartMutate(code => `/api/order/group-carts/${encodeURIComponent(code)}/items/${encodeURIComponent(id)}`, {
    method: "PUT", payload: { dishId: Number(item.dishId), quantity, note }
  }, "你的菜品已更新。");
}

function groupCartPickupWindowChanged(value) {
  groupCartSelectedPickupWindow = String(value || "");
  renderGroupCart();
}

async function groupCartSubmit() {
  if (!groupCartFormalAccountRequired() || !groupCart || groupCartBusy) return;
  if (groupCart.status !== "OPEN" || String(groupCart.creatorUserId) !== groupCartUserId()) {
    groupCartSetNotice("只有拼单创建者可以提交仍在进行中的拼单。");
    return;
  }
  const hasItems = groupCart.members?.some(member => member.status === "ACTIVE" && member.items?.length);
  if (!hasItems) {
    groupCartSetNotice("请至少添加一道菜品后再提交。");
    return;
  }
  const code = String(groupCart.code);
  const userId = groupCartUserId();
  const request = ++groupCartRequestVersion;
  groupCartBusy = true;
  groupCartSubmitting = true;
  renderGroupCart();
  const resources = await loadGroupCartResources(groupCart);
  if (request !== groupCartRequestVersion || groupCartUserId() !== userId || !resources) return;
  if (!windowCanAcceptOrders(resources.hours)) {
    groupCartSetNotice("拼单所属窗口当前未营业或无法接单，暂不能提交。");
    groupCartBusy = false;
    groupCartSubmitting = false;
    renderGroupCart();
    return;
  }
  const selectedSlot = resources.slots.find(slot => groupCartSlotValue(slot) === groupCartSelectedPickupWindow && Number(slot.remaining) > 0);
  if (!selectedSlot) {
    groupCartSetNotice("所选取餐时段已约满或不可用，请选择仍有余量的时段。");
    groupCartBusy = false;
    groupCartSubmitting = false;
    renderGroupCart();
    return;
  }
  const result = await api(`/api/order/group-carts/${encodeURIComponent(code)}/submit`, {
    method: "POST", body: JSON.stringify({ pickupWindow: groupCartSlotValue(selectedSlot) })
  });
  if (request !== groupCartRequestVersion || groupCartUserId() !== userId || groupCart?.code !== code) return;
  if (result?.code !== 0 || !result.data) {
    groupCartSetNotice(result?.message || "提交拼单失败，请稍后重试。");
    toast(result?.message || "提交拼单失败", "er");
  } else {
    groupCart.status = "SUBMITTED";
    groupCart.submittedOrderId = result.data.id ?? groupCart.submittedOrderId;
    groupCartSetNotice("拼单已提交为正式订单。");
    toast("拼单已提交", "ok");
  }
  groupCartBusy = false;
  groupCartSubmitting = false;
  renderGroupCart();
}

function groupCartLeave() {
  if (!groupCartFormalAccountRequired() || !groupCart) return;
  if (!window.confirm("退出后，你添加的全部菜品和备注都会从拼单中删除，且无法恢复。确定退出吗？")) return;
  groupCartMutate(code => `/api/order/group-carts/${encodeURIComponent(code)}/leave`, {
    method: "POST"
  }, "已退出拼单；你添加的全部菜品和备注已删除。", (_cart, userId) => {
    groupCartStoreCode("", userId);
    groupCart = null;
    groupCartCode = "";
    groupCartMenu = [];
    groupCartMenuLoaded = false;
    groupCartMenuErrorMessage = "";
    groupCartSlots = [];
    groupCartHours = null;
    groupCartSelectedPickupWindow = "";
    groupCartResourceMessage = "";
    groupCartSetNotice("已退出拼单；你添加的全部菜品和备注已删除。可重新输入拼单码加入。");
  });
}

async function copyGroupCartCode() {
  if (!groupCart?.code) return;
  try {
    await navigator.clipboard.writeText(String(groupCart.code));
  } catch {
    const input = document.createElement("textarea");
    input.value = String(groupCart.code);
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const copied = document.execCommand("copy");
    input.remove();
    if (!copied) {
      toast("复制失败，请手动复制拼单码", "er");
      return;
    }
  }
  toast("拼单码已复制", "ok");
}

function groupCartOnEnter() {
  renderGroupCart();
  if (demoMode() || !session.user) return;
  if (groupCartOwnerId !== groupCartUserId()) {
    groupCartRestoreForCurrentUser();
    return;
  }
  if (groupCartCode && !groupCartBusy) groupCartRefresh({ silent: true });
}

// ===== Tab 切换 =====
function switchTab(t) {
  CT = t;
  document.querySelectorAll(".tbi").forEach(function (e) { e.classList.toggle("ac", e.dataset.tab === t); });
  ["menu", "orders", "favorites", "group-cart", "profile", "saved-meals"].forEach(function (id) { document.getElementById("tab-" + id).classList.toggle("hidden", id !== t); });
  if (t === "menu") { loadDishes(); loadPickupWindows(); loadStudentWindowHours(); }
  if (t === "orders") loadOrders();
  if (t === "favorites") favoriteDishes.loadFavorites();
  if (t === "group-cart") groupCartOnEnter();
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
  groupCartRestoreForCurrentUser();
  if (CT === "profile") renderProfile();
}

// ===== 商户选择 =====
function onMenuMerchantChange() {
  SM = parseInt(document.getElementById("menu-merchant-select").value);
  windowHoursStatus = null;
  windowHoursDetails = null;
  menuWindowOrderability = null;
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
  windowHoursDetails = result?.code === 0 && result.data
    ? result.data
    : {
      status: "CLOSED",
      acceptingOrders: false,
      todayPeriods: [],
      errorMessage: result?.message || "请稍后刷新重试"
    };
  windowHoursStatus = menuWindowOrderability || windowHoursDetails;
  renderWindowHours(windowHoursStatus, windowHoursDetails);
  renderCart();
  return force ? windowHoursDetails : windowHoursStatus;
}

function applyMenuOrderability(menu) {
  const previousStatus = windowHoursStatus?.status;
  menuWindowOrderability = menuOrderabilityStatus(menu);
  windowHoursStatus = menuWindowOrderability || windowHoursDetails;
  renderWindowHours(windowHoursStatus, windowHoursDetails);
  renderCart();
  if (menuWindowOrderability && menuWindowOrderability.status !== previousStatus) loadStudentWindowHours();
}

function useWindowHoursFallback() {
  menuWindowOrderability = null;
  windowHoursStatus = windowHoursDetails;
  renderWindowHours(windowHoursStatus, windowHoursDetails);
  renderCart();
}

function windowHoursCartMessage() {
  if (checkingOrderWindow) return "正在确认窗口接单状态，请稍候。";
  const status = windowHoursStatus;
  if (!status) return "正在确认窗口接单状态，请稍候。";
  if (status.errorMessage) return "暂时无法确认窗口接单状态，请稍后刷新再下单。";
  if (status.status === "PAUSED") {
    const details = windowHoursDetails?.status === "PAUSED" ? windowHoursDetails : status;
    const resumeAt = formatWindowTime(details.resumeAt);
    const reason = String(details.pauseReason || "").trim();
    return `${status.orderabilityMessage || "窗口临时暂停接单"}，购物车已保留。${resumeAt ? `预计 ${resumeAt} 恢复。` : ""}${reason ? `说明：${reason}` : ""}`;
  }
  if (status.status === "UNCONFIGURED") {
    return `${status.orderabilityMessage || "营业时段尚未配置"}，暂不能提交订单。`;
  }
  if (!windowCanAcceptOrders(status)) {
    const nextOpen = formatWindowTime(status.nextMealAt ?? status.nextOpenAt);
    const reason = status.orderabilityMessage || "窗口当前未营业";
    return `${reason}，暂不能提交订单。${nextOpen ? `下一次开餐：${nextOpen}` : ""}`;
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
    useWindowHoursFallback();
    document.getElementById("dish-grid").innerHTML = '<div class="em"><div class="ic">🍽️</div><p>加载菜单失败：' + escapeHtml(d.message || "未知错误") + '</p></div>';
    return null;
  }
  var menu = d.data;
  applyMenuOrderability(menu);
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
  const filters = document.getElementById("order-history-filters");
  const startDate = filters.elements.startDate.value;
  const endDate = filters.elements.endDate.value;
  OF = filters.elements.status.value || "ALL";
  const params = new URLSearchParams({ page: String(orderPage), size: String(ORDER_PAGE_SIZE), status: OF });
  if (startDate) params.set("startDate", startDate);
  if (endDate) params.set("endDate", endDate);
  const result = await api(`/api/order/orders?${params}`);
  if (request !== ordersVersion || (!session.user && !demoMode()) || CT !== "orders") return;
  const loadStatus = document.getElementById("order-load-status");
  if (result.code !== 0) {
    loadStatus.textContent = result.message || "订单加载失败，请稍后重试";
    loadStatus.hidden = false;
    return;
  }
  loadStatus.hidden = true;
  const records = result.data.records || [];
  const total = Number(result.data.total) || 0;
  const totalPages = Math.max(1, Math.ceil(total / ORDER_PAGE_SIZE));
  if (orderPage > totalPages) {
    orderPage = totalPages;
    return loadOrders();
  }
  updateOrderPagination(total, totalPages);
  const confirmedOrder = records.find(order => Number(order.id) === lastConfirmedOrderId);
  if (confirmedOrder) showOrderConfirmation(confirmedOrder);
  activeOrders = records;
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

function updateOrderPagination(total, totalPages) {
  const pagination = document.getElementById("order-history-pagination");
  pagination.hidden = totalPages <= 1;
  document.getElementById("order-page-summary").textContent = `第 ${orderPage} / ${totalPages} 页，共 ${total} 条`;
  document.getElementById("order-page-previous").disabled = orderPage <= 1;
  document.getElementById("order-page-next").disabled = orderPage >= totalPages;
}

function changeOrderPage(offset) {
  orderPage = Math.max(1, orderPage + offset);
  loadOrders();
}

function clearOrderFilters() {
  const form = document.getElementById("order-history-filters");
  form.elements.startDate.value = "";
  form.elements.endDate.value = "";
  form.elements.status.value = "ALL";
  OF = "ALL";
  orderPage = 1;
  updateOrderFilterButtons(OF);
  loadOrders();
}

function updateOrderFilterButtons(status) {
  document.querySelectorAll("#osf [data-order-status]").forEach(button => {
    button.classList.toggle("ac", button.dataset.orderStatus === status);
  });
}

function filterOrders(status) {
  OF = status;
  document.getElementById("order-status").value = status;
  orderPage = 1;
  updateOrderFilterButtons(status);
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
  const involved = new Set(activeOrders.filter(order => ["READY_FOR_PICKUP", "WAITING_PICKUP"].includes(order.status)).map(order => order.counterId));
  await Promise.all([...involved].map(async counter => {
    const now = Date.now();
    const response = await api(`/api/pickup/queues/${encodeURIComponent(counter)}/eta`);
    if (!response.code && Array.isArray(response.data)) updateEstimates(counter, response.data, now);
  }));
}

function renderCountdowns() {
  document.querySelectorAll("[data-eta-order]").forEach(element => {
    const deadline = eta.get(element.dataset.counter)?.deadlines.get(element.dataset.etaOrder);
    const estimatedTime = Number.isFinite(deadline)
      ? `<strong>预计可取餐时间 ${escapeHtml(formatOrderTimestamp(deadline).slice(5))}</strong> · `
      : "";
    element.innerHTML = estimatedTime + `预计等待 ${escapeHtml(formatEta(deadline))}`;
  });
}

function formatOrderTimestamp(value) {
  if (value == null || value === "") return "";
  const timestamp = typeof value === "number" ? value : Date.parse(String(value));
  if (!Number.isFinite(timestamp)) return String(value).replace("T", " ").slice(0, 16);
  const date = new Date(timestamp);
  const pad = number => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderOrderStatusTimes(order) {
  const transitions = [
    ["已下单", order.placedAt],
    ["已支付", order.paidAt],
    ["制作中", order.acceptedAt],
    ["可取餐", order.readyAt],
    ["已领取", order.pickedAt],
    ["已取消", order.canceledAt]
  ].filter(([, timestamp]) => timestamp != null && timestamp !== "");
  if (!transitions.length) return "";
  const times = transitions.map(([label, timestamp]) =>
    `${escapeHtml(label)} ${escapeHtml(formatOrderTimestamp(timestamp))}`
  ).join(" · ");
  return `<p class="order-status-times"><strong>状态时间</strong> ${times}</p>`;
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
  }).join("") + `</div>` + merchantLabelNotice();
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
    + renderStudentOrderProgress(order.status) + renderOrderStatusTimes(order) + renderStudentPickupCode(order, escapeHtml) + '<div class="confirmation-actions">' + paymentAction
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
  if (os.length === 0) { div.innerHTML = '<div class="em"><div class="ic">📭</div><p>暂无匹配的订单</p></div>'; return; }
  div.innerHTML = os.map(function (o) {
    var html = '<div class="oc"><div class="oh"><span><span class="oi">#' + Number(o.id) + '</span> <span class="os s-' + escapeHtml(o.status) + '">' + escapeHtml(studentStatusLabel(o.status, statusLabel)) + '</span></span><span style="font-weight:700;color:var(--p)">¥' + (o.totalCents / 100).toFixed(2) + '</span></div>';
    html += renderStudentOrderProgress(o.status);
    html += renderOrderStatusTimes(o);
    html += '<div class="od">';
    if (o.pickupWindow) html += '预约时段：<strong>' + escapeHtml(o.pickupWindow.replace("-", "–")) + '</strong> · ';
    html += '窗口：' + escapeHtml(o.counterId || "—") + '</div>';
    html += renderStudentPickupCode(o, escapeHtml);
    if (["READY_FOR_PICKUP", "WAITING_PICKUP"].includes(o.status)) {
      html += `<p data-eta-order="${Number(o.id)}" data-counter="${escapeHtml(o.counterId)}"></p>`;
    }
    html += renderOrderItems(o);
    html += `<div class="ab"><button class="bt bt-o bt-sm" type="button" onclick="openOrderDetails(${Number(o.id)})">查看详情</button>${orderActions(o)}<button class="bt bt-o bt-sm" type="button" data-order-again="${Number(o.id)}" aria-label="订单 ${Number(o.id)} 再来一单">🔁 再来一单</button></div></div>`;
    return html;
  }).join("");
}

function renderOrderDetails(order) {
  const content = document.getElementById("order-detail-content");
  const placedAt = String(order.placedAt || "").replace("T", " ");
  const items = (order.items || []).map(item => {
    const name = escapeHtml(item.dishNameSnapshot || "菜品");
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unitPrice) || 0;
    const note = String(item.note || "").trim();
    return `<div class="order-detail-item"><strong>${name} × ${quantity}</strong><span>¥${(unitPrice * quantity / 100).toFixed(2)}</span>${note ? `<small>口味备注：${escapeHtml(note)}</small>` : ""}</div>`;
  }).join("");
  const pickupWindow = order.pickupWindow ? `<p>预约取餐时段：${escapeHtml(order.pickupWindow.replace("-", "–"))}</p>` : "";
  const cancelReason = order.cancelReason ? `<p>关闭原因：${escapeHtml(order.cancelReason)}</p>` : "";
  content.innerHTML = `<div class="order-detail-header"><div><h2 id="order-detail-title">订单 #${Number(order.id)}</h2><p class="order-detail-date">${escapeHtml(placedAt)}</p></div><button id="order-detail-close" class="bt bt-o bt-sm" type="button" onclick="closeOrderDetails()">关闭</button></div>
    <p>订单状态：<strong>${escapeHtml(studentStatusLabel(order.status, statusLabel))}</strong></p>${renderStudentOrderProgress(order.status)}${renderOrderStatusTimes(order)}${pickupWindow}<p>取餐窗口：${escapeHtml(order.counterId || "—")}</p>${cancelReason}
    <div class="order-detail-items">${items || "<p>订单中没有菜品明细</p>"}</div><p><strong>订单合计：¥${((Number(order.totalCents) || 0) / 100).toFixed(2)}</strong></p>
    <div class="ab"><button class="bt bt-o bt-sm" type="button" data-order-again="${Number(order.id)}" aria-label="订单 ${Number(order.id)} 明细再次购买">🔁 从订单明细再次购买</button></div>`;
}

async function openOrderDetails(id) {
  const orderId = Number(id);
  if (!Number.isSafeInteger(orderId) || orderId <= 0) return;
  const request = ++orderDetailVersion;
  const dialog = document.getElementById("order-detail");
  document.getElementById("order-detail-content").innerHTML = '<p role="status">正在加载订单详情…</p>';
  if (!dialog.open) dialog.showModal();
  const result = await api(`/api/order/orders/${orderId}`);
  if (request !== orderDetailVersion || !dialog.open) return;
  if (result.code !== 0) {
    document.getElementById("order-detail-content").innerHTML = `<p role="status">${escapeHtml(result.message || "无法加载订单详情")}</p><button id="order-detail-close" class="bt bt-o bt-sm" type="button" onclick="closeOrderDetails()">关闭</button>`;
    return;
  }
  renderOrderDetails(result.data);
}

function closeOrderDetails() {
  ++orderDetailVersion;
  document.getElementById("order-detail").close();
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
  clearOrderFilters, changeOrderPage, openOrderDetails, closeOrderDetails,
  groupCartCreate, groupCartJoin, groupCartRefresh, copyGroupCartCode, groupCartAddItem, groupCartSaveItem,
  groupCartPickupWindowChanged, groupCartSubmit, groupCartLeave,
  orderOperation, openDishDetails, closeDishDetails, showProfileEdit, hideProfileEdit, saveProfile,
  saveProfilePreferences,
  copyPickupCode, hideOrderConfirmation,
  showDishReviewEditor, hideDishReviewEditor, saveDishReview, deleteDishReview, changeDishReviewPage,
  onLogout() {
    clearGroupCartMemory();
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
document.getElementById("order-history-filters").addEventListener("submit", event => {
  event.preventDefault();
  orderPage = 1;
  loadOrders();
});
document.getElementById("order-detail").addEventListener("click", event => {
  if (event.target === event.currentTarget || event.target.closest("[data-order-again]")) closeOrderDetails();
});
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
