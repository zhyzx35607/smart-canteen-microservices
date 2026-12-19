const MAX_ITEM_QUANTITY = 100;

export function createOrderAgain({ api, toast, hasUser, getCart, getMerchant, prepareMerchant, canAcceptOrders, isDishAvailable, addCart, onCartAdded, onReturnToMenu }) {
  const state = { review: null, added: [], failed: [] };
  const itemKey = item => item.sourceOrderItemId ?? item.dishId;
  const money = cents => `¥${(Number(cents || 0) / 100).toFixed(2)}`;
  let reviewRequestVersion = 0;

  async function openReview(orderId) {
    const request = ++reviewRequestVersion;
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可从历史订单再次选购", "er");
      return;
    }
    const result = await api(`/api/order/orders/${Number(orderId)}/again`);
    if (request !== reviewRequestVersion) return;
    if (result.code !== 0) {
      toast(result.message || "无法读取当前菜单", "er");
      return;
    }
    state.review = { ...result.data, adding: false, reviewNotice: "" };
    const remainingByDish = new Map();
    state.review.items = (state.review.items || []).map(item => {
      const stock = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(item.stockLeft) || 0));
      const available = item.available === true && stock > 0;
      const dishId = Number(item.dishId);
      const cartQuantity = Math.max(0, Number(getCart()[dishId]) || 0);
      const capacity = available ? Math.max(0, stock - cartQuantity) : 0;
      const remaining = remainingByDish.has(dishId) ? remainingByDish.get(dishId) : capacity;
      const selectedQuantity = Math.min(remaining, Math.max(0, Number(item.originalQuantity) || 0));
      remainingByDish.set(dishId, Math.max(0, remaining - selectedQuantity));
      return { ...item, stockLeft: stock, selectedQuantity, removed: selectedQuantity === 0, cartQuantity };
    });
    state.added = [];
    state.failed = [];
    renderReview();
    document.getElementById("order-again-review").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderReview() {
    const root = document.getElementById("order-again-review");
    if (!root) return;
    if (!state.review) {
      root.classList.add("hidden");
      root.innerHTML = "";
      return;
    }
    const { adding } = state.review;
    const lines = state.review.items.map(item => {
      const blocked = item.available !== true || item.stockLeft <= 0;
      const max = blocked ? 0 : maxQuantity(item);
      const reason = item.reason || (blocked ? "当前缺货或停售，暂不能加入" : "仍在售");
      const originalPrice = Number(item.originalPriceCents);
      const currentPrice = Number(item.currentPriceCents);
      const hasOriginalPrice = Number.isFinite(originalPrice) && originalPrice > 0;
      const hasCurrentPrice = Number.isFinite(currentPrice) && currentPrice > 0;
      const lineTotal = currentPrice * (item.removed ? 0 : Number(item.selectedQuantity) || 0);
      const priceChanged = item.priceChanged === true
        || (hasOriginalPrice && hasCurrentPrice && originalPrice !== currentPrice);
      const priceLabel = hasCurrentPrice ? `当前价 ${money(currentPrice)} / 份` : "当前价格暂不可用";
      const priceChangeLabel = priceChanged && hasOriginalPrice && hasCurrentPrice
        ? `<small class="order-again-price-change">原价 ${money(originalPrice)} · ${priceLabel} · ${currentPrice > originalPrice ? "涨价" : "降价"} ${money(Math.abs(currentPrice - originalPrice))}</small>`
        : `<span>${priceLabel}</span>`;
      const key = Number(itemKey(item));
      const specification = item.specification || item.specificationName || item.originalSpecification;
      const specificationLabel = specification ? `<small class="order-again-specification">规格：${escapeText(specification)}</small>` : "";
      const removedLabel = item.removed ? '<small class="order-again-removed">已从本次复购移除</small>' : "";
      const reviewMessage = item.reviewMessage ? `<small class="order-again-review-notice">${escapeText(item.reviewMessage)}</small>` : "";
      return `<div class="order-again-line ${blocked ? "unavailable" : ""}" data-again-item="${key}" data-again-dish="${Number(item.dishId)}">
        <div class="order-again-item-info"><strong>${escapeText(item.dishName || "菜品")}</strong>${priceChangeLabel}${specificationLabel}
          <small class="order-again-subtotal" data-again-subtotal>当前小计 ${money(lineTotal)}</small>
          <small>${escapeText(reason)}${item.available === true && item.selectedQuantity < Number(item.originalQuantity) ? ` · 原订单 ${Number(item.originalQuantity)} 份，当前最多还能加 ${max} 份${Number(getCart()[item.dishId] || 0) ? `（购物车已有 ${Number(getCart()[item.dishId])} 份）` : ""}` : ""}</small>${reviewMessage}${removedLabel}
        </div>
        <div class="order-again-quantity"><button type="button" data-again-step="-1" data-again-line="${key}" aria-label="减少${escapeText(item.dishName || "菜品")}数量" ${blocked || item.selectedQuantity <= 0 ? "disabled" : ""}>−</button>
          <input type="number" min="0" max="${max}" value="${item.selectedQuantity}" data-again-qty="${key}" aria-label="${escapeText(item.dishName || "菜品")}加入数量" ${blocked ? "disabled" : ""}>
          <button type="button" data-again-step="1" data-again-line="${key}" aria-label="增加${escapeText(item.dishName || "菜品")}数量" ${blocked || item.selectedQuantity >= max ? "disabled" : ""}>＋</button></div>
        <button class="bt bt-o bt-sm order-again-remove" type="button" data-again-remove="${key}" aria-label="从本次复购移除${escapeText(item.dishName || "菜品")}" ${item.removed ? "disabled" : ""}>${item.removed ? "已移除" : "移除"}</button>
      </div>`;
    }).join("");
    const total = state.review.items.reduce((sum, item) => sum + Number(item.currentPriceCents || 0) * (item.removed ? 0 : item.selectedQuantity), 0);
    const added = state.added.length ? `<div class="order-again-result success" id="order-again-added" role="status"><strong>已成功加入购物车</strong>${state.added.map(item => `<span>${escapeText(item.dishName)} × ${item.quantity}</span>`).join("")}</div>` : "";
    const failed = state.failed.length ? `<div class="order-again-result warning" role="status"><strong>未能加入的菜品</strong>${state.failed.map(item => `<span>${escapeText(item.dishName)}：${escapeText(item.reason)}</span>`).join("")}</div>` : "";
    const reviewNotice = state.review.reviewNotice ? `<p class="order-again-review-notice" role="status">${escapeText(state.review.reviewNotice)}</p>` : "";
    const hasAvailableItems = state.review.items.some(item => item.available === true && item.stockLeft > 0);
    const hasSelectedItems = state.review.items.some(item => item.available === true && !item.removed && item.selectedQuantity > 0);
    const unavailableNotice = !hasAvailableItems
      ? `<div class="order-again-result warning" role="status"><strong>本订单中的菜品目前均不可购买</strong><span>请返回菜单选择其他菜品。</span><button class="bt bt-o bt-sm" type="button" data-again-back-menu>返回菜单</button></div>`
      : "";
    root.innerHTML = `<div class="order-again-heading"><div><h3>再来一单 · 订单 #${Number(state.review.sourceOrderId)}</h3><p>按今天菜单价格核对。确认后只加入购物车，不会创建订单或支付。</p></div>
      <button class="bt bt-o bt-sm" type="button" data-again-close>关闭</button></div>
      ${reviewNotice}
      <div class="order-again-lines" ${adding ? "inert" : ""}>${lines || '<p>这笔订单没有可复购的菜品。</p>'}</div>
      <div class="order-again-total">按当前数量估算：<strong id="order-again-total-value">${money(total)}</strong></div>
      ${added}${failed}${unavailableNotice}
      <div class="order-again-actions"><button class="bt bt-p bt-sm" type="button" data-again-confirm ${adding || state.added.length || !hasSelectedItems ? "disabled" : ""}>${adding ? "正在加入购物车…" : "确认加入购物车"}</button></div>`;
    root.classList.remove("hidden");
  }

  function setQuantity(lineId, quantity, rerender = true) {
    const item = state.review?.items.find(entry => Number(itemKey(entry)) === Number(lineId));
    if (!item || item.available !== true) return;
    item.selectedQuantity = Math.max(0, Math.min(maxQuantity(item), Math.floor(Number(quantity) || 0)));
    item.removed = item.selectedQuantity === 0;
    if (rerender) renderReview();
    else {
      const root = document.getElementById("order-again-review");
      const total = state.review.items.reduce((sum, entry) => sum + Number(entry.currentPriceCents || 0) * (entry.removed ? 0 : entry.selectedQuantity), 0);
      root.querySelector("#order-again-total-value").textContent = money(total);
      const confirm = root.querySelector("[data-again-confirm]");
      confirm.disabled = state.added.length > 0 || !state.review.items.some(entry => entry.available === true && !entry.removed && entry.selectedQuantity > 0);
      const line = root.querySelector(`[data-again-item="${Number(lineId)}"]`);
      line.querySelector("[data-again-qty]").value = String(item.selectedQuantity);
      line.querySelector("[data-again-subtotal]").textContent = `当前小计 ${money(Number(item.currentPriceCents || 0) * (item.removed ? 0 : item.selectedQuantity))}`;
      line.querySelector('[data-again-step="-1"]').disabled = item.selectedQuantity <= 0;
      const remove = line.querySelector('[data-again-remove]');
      remove.disabled = item.removed;
      remove.textContent = item.removed ? "已移除" : "移除";
      for (const sibling of state.review.items.filter(entry => Number(entry.dishId) === Number(item.dishId))) {
        const siblingLine = root.querySelector(`[data-again-item="${Number(itemKey(sibling))}"]`);
        if (!siblingLine) continue;
        const max = sibling.available === true ? maxQuantity(sibling) : 0;
        const siblingInput = siblingLine.querySelector("[data-again-qty]");
        siblingInput.max = String(max);
        siblingLine.querySelector('[data-again-step="-1"]').disabled = sibling.selectedQuantity <= 0 || sibling.available !== true;
        siblingLine.querySelector('[data-again-step="1"]').disabled = sibling.available !== true || sibling.selectedQuantity >= max;
      }
    }
  }

  function maxQuantity(item) {
    if (item.available !== true) return 0;
    const cartQuantity = Math.max(0, Number(getCart()[item.dishId]) || 0);
    const capacity = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(item.stockLeft) || 0) - cartQuantity);
    const reservedByOtherLines = state.review.items.reduce((sum, other) =>
      Number(other.dishId) === Number(item.dishId) && other !== item ? sum + Number(other.selectedQuantity || 0) : sum, 0);
    return Math.max(0, capacity - reservedByOtherLines);
  }

  function refreshReview(review, dishes) {
    const currentDishes = new Map((dishes || []).map(dish => [Number(dish.dishId), dish]));
    const remainingByDish = new Map();
    let changed = false;
    for (const item of review.items) {
      const previousAvailable = item.available === true;
      const previousPrice = Number(item.currentPriceCents);
      const previousQuantity = Number(item.selectedQuantity) || 0;
      const dish = currentDishes.get(Number(item.dishId));
      const stock = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(dish?.stockLeft) || 0));
      const available = Boolean(dish) && (typeof isDishAvailable === "function"
        ? isDishAvailable(dish)
        : dish.available !== false && dish.soldOut !== true && stock > 0);
      const price = Number(dish?.priceCents ?? dish?.currentPriceCents);
      const wasRemoved = item.removed === true;
      const reviewMessages = [];
      item.stockLeft = stock;
      item.available = available;
      item.reason = !dish ? "当前菜单中没有该菜品"
        : dish.soldOut === true || stock === 0 ? "今日已售罄"
          : !available ? "当前暂不可售" : null;
      if (Number.isFinite(price) && price !== previousPrice) {
        item.currentPriceCents = price;
        item.priceChanged = Number(item.originalPriceCents) !== price;
        reviewMessages.push(`当前价格已从 ${money(previousPrice)} 更新为 ${money(price)}，请核对新价格`);
        changed = true;
      }
      if (previousAvailable !== available) changed = true;

      const dishId = Number(item.dishId);
      const cartQuantity = Math.max(0, Number(getCart()[dishId]) || 0);
      const capacity = available ? Math.max(0, stock - cartQuantity) : 0;
      const remaining = remainingByDish.has(dishId) ? remainingByDish.get(dishId) : capacity;
      const selectedQuantity = wasRemoved ? 0 : Math.min(previousQuantity, remaining);
      remainingByDish.set(dishId, Math.max(0, remaining - selectedQuantity));
      if (selectedQuantity !== previousQuantity) {
        reviewMessages.push(!available
          ? `所选 ${previousQuantity} 份已因停售或售罄移除`
          : `库存或购物车数量已变化，当前仅能加入 ${selectedQuantity} 份`);
        changed = true;
      }
      item.selectedQuantity = selectedQuantity;
      item.removed = wasRemoved || (previousQuantity > 0 && selectedQuantity === 0);
      item.reviewMessage = reviewMessages.join("；");
    }
    review.reviewNotice = changed ? "菜单价格、库存或售卖状态已更新，请核对后再次确认。" : "";
    return changed;
  }

  async function confirmReview() {
    const review = state.review;
    if (!review || review.adding || state.added.length) return;
    const merchantId = Number(review.merchantId);
    if (Object.keys(getCart()).length && Number(getMerchant()) !== merchantId) {
      toast("当前购物车属于其他窗口，请先清空后再继续", "er");
      return;
    }
    review.adding = true;
    renderReview();
    try {
      const dishes = await prepareMerchant(merchantId);
      if (!dishes || state.review !== review) return;
      const canOrder = !canAcceptOrders || await canAcceptOrders();
      if (state.review !== review) return;
      if (!canOrder) {
        toast("窗口当前暂不能接单，购物车内容已保留", "er");
        return;
      }
      if (refreshReview(review, dishes)) {
        renderReview();
        return;
      }
      addReviewItems();
    } finally {
      review.adding = false;
      if (state.review === review) renderReview();
    }
  }

  function addReviewItems() {
    state.added = [];
    state.failed = [];
    const selectedByDish = new Map();
    for (const item of state.review.items) {
      const quantity = item.removed ? 0 : item.selectedQuantity;
      if (quantity <= 0) continue;
      const group = selectedByDish.get(Number(item.dishId)) || { dishName: item.dishName, quantity: 0 };
      group.quantity += quantity;
      selectedByDish.set(Number(item.dishId), group);
    }
    for (const [dishId, item] of selectedByDish) {
      const added = addCart(dishId, item.quantity);
      if (added > 0) state.added.push({ dishName: item.dishName, quantity: added });
      if (added < item.quantity) state.failed.push({ dishName: item.dishName, reason: `确认时库存变化，仅加入 ${added} 份` });
    }
    if (state.added.length) {
      toast(`已成功加入购物车 ${state.added.length} 道菜`, "ok");
      onCartAdded();
    } else if (!state.failed.length) toast("请至少选择一道仍在售的菜品", "er");
  }

  function closeReview() {
    ++reviewRequestVersion;
    state.review = null;
    state.added = [];
    state.failed = [];
    renderReview();
  }

  function clear() {
    closeReview();
  }

  document.addEventListener("click", event => {
    const again = event.target.closest("[data-order-again]");
    if (again) { openReview(again.dataset.orderAgain); return; }
    if (event.target.closest("[data-again-close]")) { closeReview(); return; }
    if (event.target.closest("[data-again-back-menu]")) {
      closeReview();
      onReturnToMenu?.();
      return;
    }
    const step = event.target.closest("[data-again-step]");
    if (step) {
      const item = state.review?.items.find(entry => Number(itemKey(entry)) === Number(step.dataset.againLine));
      if (item) setQuantity(itemKey(item), item.selectedQuantity + Number(step.dataset.againStep));
      return;
    }
    if (event.target.closest("[data-again-confirm]")) return confirmReview();
    const remove = event.target.closest("[data-again-remove]");
    if (remove) {
      const item = state.review?.items.find(entry => Number(itemKey(entry)) === Number(remove.dataset.againRemove));
      if (item) {
        item.selectedQuantity = 0;
        item.removed = true;
        renderReview();
      }
      return;
    }
  });
  document.addEventListener("input", event => {
    const input = event.target.closest("[data-again-qty]");
    if (input) setQuantity(input.dataset.againQty, input.value, false);
  });

  return { openReview, clear };
}

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
