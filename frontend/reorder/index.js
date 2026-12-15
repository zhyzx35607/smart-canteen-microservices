const MAX_ITEM_QUANTITY = 100;

export function createOrderAgain({ api, toast, hasUser, getCart, getMerchant, prepareMerchant, canAcceptOrders, isDishAvailable, addCart, onCartAdded }) {
  const state = { selection: null, review: null, added: [], failed: [] };
  let previewRequestId = 0;
  const itemKey = item => item.sourceOrderItemId ?? item.dishId;
  const money = cents => `¥${(Number(cents) / 100).toFixed(2)}`;
  const moneyLabel = cents => cents != null && Number.isFinite(Number(cents)) ? money(cents) : "暂不可用";
  const localDate = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };

  async function openReview(orderId) {
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可从历史订单再次选购", "er");
      return;
    }
    previewRequestId++;
    state.selection = { orderId: Number(orderId), date: localDate(), from: "", until: "", loading: false, message: "" };
    state.review = null;
    state.added = [];
    state.failed = [];
    renderReview();
    document.getElementById("order-again-review").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function requestPreview(date, from, until) {
    const selection = state.selection;
    if (!selection) return;
    if (!date || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(until)) {
      selection.message = "请选择日期、开始时间和结束时间";
      renderReview();
      return;
    }
    if (from >= until) {
      selection.message = "取餐开始时间必须早于结束时间";
      renderReview();
      return;
    }

    selection.date = date;
    selection.from = from;
    selection.until = until;
    selection.loading = true;
    selection.message = "";
    state.review = null;
    state.added = [];
    state.failed = [];
    const requestId = ++previewRequestId;
    renderReview();
    try {
      const query = new URLSearchParams({ date, pickupWindow: `${from}-${until}` });
      const result = await api(`/api/order/orders/${selection.orderId}/again?${query.toString()}`);
      if (requestId !== previewRequestId || state.selection !== selection) return;
      if (result.code !== 0) {
        selection.message = result.message || "无法读取所选日期和时段的菜单";
        toast(selection.message, "er");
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
        const requestedQuantity = item.selectedQuantity ?? item.originalQuantity ?? item.orderedQuantity;
        const selectedQuantity = Math.min(remaining, Math.max(0, Number(requestedQuantity) || 0));
        remainingByDish.set(dishId, Math.max(0, remaining - selectedQuantity));
        return { ...item, stockLeft: stock, selectedQuantity, removed: selectedQuantity === 0, cartQuantity };
      });
    } catch {
      if (requestId === previewRequestId && state.selection === selection) {
        selection.message = "暂时无法读取所选日期和时段的菜单，请稍后重试";
        toast(selection.message, "er");
      }
    } finally {
      if (requestId === previewRequestId && state.selection === selection) {
        selection.loading = false;
        renderReview();
      }
    }
  }

  function renderReview() {
    const root = document.getElementById("order-again-review");
    if (!root) return;
    if (!state.selection) {
      root.classList.add("hidden");
      root.innerHTML = "";
      return;
    }
    const selection = state.selection;
    const { adding } = state.review || {};
    const heading = `<div class="order-again-heading"><div><h3>再来一单 · 订单 #${selection.orderId}</h3><p>选择目标取餐日期和时段核对菜单。确认后只加入购物车，不会创建订单或支付。</p></div>
      <button class="bt bt-o bt-sm" type="button" data-again-close>关闭</button></div>`;
    const schedule = `<form class="order-again-schedule" data-again-form>
      <label>取餐日期<input type="date" name="date" min="${localDate()}" value="${escapeText(selection.date)}" required ${selection.loading ? "disabled" : ""}></label>
      <label>开始时间<input type="time" name="from" value="${escapeText(selection.from)}" required ${selection.loading ? "disabled" : ""}></label>
      <label>结束时间<input type="time" name="until" value="${escapeText(selection.until)}" required ${selection.loading ? "disabled" : ""}></label>
      <button class="bt bt-p bt-sm" type="submit" data-again-preview ${selection.loading ? "disabled" : ""}>${selection.loading ? "正在查询…" : state.review ? "重新查询菜单" : "查询可购菜品"}</button>
    </form>`;
    const selectionMessage = selection.message ? `<p class="order-again-selection-message" role="status">${escapeText(selection.message)}</p>` : "";
    if (!state.review) {
      root.innerHTML = `${heading}${schedule}${selectionMessage}`;
      root.classList.remove("hidden");
      return;
    }
    const lines = state.review.items.map(item => {
      const blocked = item.available !== true || item.stockLeft <= 0;
      const max = blocked ? 0 : maxQuantity(item);
      const originalPrice = Number(item.originalPriceCents);
      const currentPrice = Number(item.currentPriceCents);
      const hasOriginalPrice = item.originalPriceCents != null && Number.isFinite(originalPrice);
      const hasCurrentPrice = item.currentPriceCents != null && Number.isFinite(currentPrice);
      const priceChanged = item.priceChanged === true
        || (hasOriginalPrice && hasCurrentPrice && originalPrice !== currentPrice);
      const priceLabel = hasCurrentPrice ? `当前价 ${money(currentPrice)} / 份` : "当前价格暂不可用";
      const priceChangeLabel = priceChanged && hasOriginalPrice && hasCurrentPrice
        ? `<small class="order-again-price-change">原价 ${money(originalPrice)} · ${priceLabel} · ${currentPrice > originalPrice ? "涨价" : "降价"} ${money(Math.abs(currentPrice - originalPrice))}</small>`
        : `<span>${priceLabel}</span>`;
      const availabilityLabels = {
        AVAILABLE: "当前在售",
        LOW_STOCK: "库存较少",
        SOLD_OUT: "已售罄",
        NOT_ON_SALE: "已停售",
        NOT_IN_TARGET_MENU: "不在目标菜单",
        OUT_OF_SUPPLY_WINDOW: "所选时段不可供应"
      };
      const statusLabel = availabilityLabels[String(item.availabilityStatus || "").toUpperCase()]
        || (item.available === true && !blocked ? "当前在售" : "当前缺货或停售，暂不能加入");
      const statusText = item.reason && item.reason !== statusLabel ? `${statusLabel} · ${item.reason}` : statusLabel;
      const key = Number(itemKey(item));
      const specification = item.specification || item.specificationName || item.originalSpecification;
      const specificationLabel = specification ? `<small class="order-again-specification">规格：${escapeText(specification)}</small>` : "";
      const removedLabel = item.removed ? '<small class="order-again-removed">已从本次复购移除</small>' : "";
      const reviewMessage = item.reviewMessage ? `<small class="order-again-review-notice">${escapeText(item.reviewMessage)}</small>` : "";
      const originalQuantity = Math.max(0, Number(item.originalQuantity ?? item.orderedQuantity) || 0);
      const originalQuantityLabel = `<small class="order-again-original-quantity">原订单购买 ${originalQuantity} 份</small>`;
      return `<div class="order-again-line ${blocked ? "unavailable" : ""}" data-again-item="${key}" data-again-dish="${Number(item.dishId)}">
        <div class="order-again-item-info"><strong>${escapeText(item.dishName || "菜品")}</strong>${priceChangeLabel}${specificationLabel}${originalQuantityLabel}
          <small>${escapeText(statusText)}${item.available === true && item.selectedQuantity < originalQuantity ? ` · 当前最多还能加 ${max} 份${Number(getCart()[item.dishId] || 0) ? `（购物车已有 ${Number(getCart()[item.dishId])} 份）` : ""}` : ""}</small>${reviewMessage}${removedLabel}
        </div>
        <div class="order-again-quantity"><button type="button" data-again-step="-1" data-again-line="${key}" aria-label="减少${escapeText(item.dishName || "菜品")}数量" ${blocked || item.selectedQuantity <= 0 ? "disabled" : ""}>−</button>
          <input type="number" min="0" max="${max}" value="${item.selectedQuantity}" data-again-qty="${key}" aria-label="${escapeText(item.dishName || "菜品")}加入数量" ${blocked ? "disabled" : ""}>
          <button type="button" data-again-step="1" data-again-line="${key}" aria-label="增加${escapeText(item.dishName || "菜品")}数量" ${blocked || item.selectedQuantity >= max ? "disabled" : ""}>＋</button></div>
        <button class="bt bt-o bt-sm order-again-remove" type="button" data-again-remove="${key}" aria-label="从本次复购移除${escapeText(item.dishName || "菜品")}" ${item.removed ? "disabled" : ""}>${item.removed ? "已移除" : "移除"}</button>
      </div>`;
    }).join("");
    const total = estimateTotal(state.review.items);
    const originalTotal = moneyLabel(state.review.originalTotalCents);
    const added = state.added.length ? `<div class="order-again-result success" id="order-again-added" role="status"><strong>已成功加入购物车</strong>${state.added.map(item => `<span>${escapeText(item.dishName)} × ${item.quantity}</span>`).join("")}</div>` : "";
    const failed = state.failed.length ? `<div class="order-again-result warning" role="status"><strong>未能加入的菜品</strong>${state.failed.map(item => `<span>${escapeText(item.dishName)}：${escapeText(item.reason)}</span>`).join("")}</div>` : "";
    const reviewNotice = state.review.reviewNotice ? `<p class="order-again-review-notice" role="status">${escapeText(state.review.reviewNotice)}</p>` : "";
    const previewDate = escapeText(state.review.date || selection.date);
    const previewWindow = escapeText(state.review.pickupWindow || `${selection.from}-${selection.until}`);
    root.innerHTML = `${heading}${schedule}${selectionMessage}
      <p class="order-again-target">预览时段：${previewDate} · ${previewWindow.replace("-", "–")}</p>
      ${reviewNotice}
      <div class="order-again-lines" ${adding ? "inert" : ""}>${lines || '<p>这笔订单没有可复购的菜品。</p>'}</div>
      <div class="order-again-total"><span>原订单总额：<strong>${originalTotal}</strong></span><span>当前复购预估：<strong id="order-again-total-value">${moneyLabel(total)}</strong></span></div>
      ${added}${failed}
      <div class="order-again-actions"><button class="bt bt-p bt-sm" type="button" data-again-confirm ${adding || state.added.length || !state.review.items.some(item => !item.removed && item.selectedQuantity > 0) ? "disabled" : ""}>${adding ? "正在加入购物车…" : "确认加入购物车"}</button></div>`;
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
      const total = estimateTotal(state.review.items);
      root.querySelector("#order-again-total-value").textContent = moneyLabel(total);
      const confirm = root.querySelector("[data-again-confirm]");
      confirm.disabled = state.added.length > 0 || !state.review.items.some(entry => !entry.removed && entry.selectedQuantity > 0);
      const line = root.querySelector(`[data-again-item="${Number(lineId)}"]`);
      line.querySelector("[data-again-qty]").value = String(item.selectedQuantity);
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

  function estimateTotal(items) {
    let total = 0;
    for (const item of items) {
      const quantity = item.removed ? 0 : Number(item.selectedQuantity) || 0;
      if (!quantity) continue;
      if (item.currentPriceCents == null || !Number.isFinite(Number(item.currentPriceCents))) return null;
      total += Number(item.currentPriceCents) * quantity;
    }
    return total;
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
    previewRequestId++;
    state.selection = null;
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
  document.addEventListener("submit", event => {
    const form = event.target.closest("[data-again-form]");
    if (!form) return;
    event.preventDefault();
    const date = form.querySelector('[name="date"]')?.value;
    const from = form.querySelector('[name="from"]')?.value;
    const until = form.querySelector('[name="until"]')?.value;
    return requestPreview(date, from, until);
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
