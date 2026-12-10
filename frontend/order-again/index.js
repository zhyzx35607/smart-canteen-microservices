const MAX_ITEM_QUANTITY = 100;

export function createOrderAgain({ api, toast, hasUser, getCart, getMerchant, prepareMerchant, addCart, onCartAdded }) {
  const state = { review: null, added: [], failed: [] };
  const itemKey = item => item.sourceOrderItemId ?? item.dishId;
  const money = cents => `¥${(Number(cents || 0) / 100).toFixed(2)}`;

  async function openReview(orderId) {
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可从历史订单再次选购", "er");
      return;
    }
    const result = await api(`/api/order/orders/${Number(orderId)}/again`);
    if (result.code !== 0) {
      toast(result.message || "无法读取当前菜单", "er");
      return;
    }
    state.review = result.data;
    state.review.items = (state.review.items || []).map(item => {
      const stock = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(item.stockLeft) || 0));
      const available = item.available === true && stock > 0;
      return { ...item, stockLeft: stock, selectedQuantity: available ? Math.min(stock, Math.max(0, Number(item.originalQuantity) || 0)) : 0 };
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
    const lines = state.review.items.map(item => {
      const blocked = item.available !== true || item.stockLeft <= 0;
      const max = blocked ? 0 : item.stockLeft;
      const reason = item.reason || (blocked ? "当前缺货或停售，暂不能加入" : "仍在售");
      const originalPrice = Number(item.originalPriceCents);
      const currentPrice = Number(item.currentPriceCents);
      const hasOriginalPrice = Number.isFinite(originalPrice) && originalPrice > 0;
      const hasCurrentPrice = Number.isFinite(currentPrice) && currentPrice > 0;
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
      return `<div class="order-again-line ${blocked ? "unavailable" : ""}" data-again-item="${key}" data-again-dish="${Number(item.dishId)}">
        <div class="order-again-item-info"><strong>${escapeText(item.dishName || "菜品")}</strong>${priceChangeLabel}${specificationLabel}
          <small>${escapeText(reason)}${item.available === true && item.stockLeft < Number(item.originalQuantity) ? ` · 原订单 ${Number(item.originalQuantity)} 份，现余 ${Number(item.stockLeft)} 份` : ""}</small>${removedLabel}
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
    root.innerHTML = `<div class="order-again-heading"><div><h3>再来一单 · 订单 #${Number(state.review.sourceOrderId)}</h3><p>按今天菜单价格核对。确认后只加入购物车，不会创建订单或支付。</p></div>
      <button class="bt bt-o bt-sm" type="button" data-again-close>关闭</button></div>
      <div class="order-again-lines">${lines || '<p>这笔订单没有可复购的菜品。</p>'}</div>
      <div class="order-again-total">按当前数量估算：<strong id="order-again-total-value">${money(total)}</strong></div>
      ${added}${failed}
      <div class="order-again-actions"><button class="bt bt-p bt-sm" type="button" data-again-confirm ${state.added.length || !state.review.items.some(item => !item.removed && item.selectedQuantity > 0) ? "disabled" : ""}>确认加入购物车</button></div>`;
    root.classList.remove("hidden");
  }

  function setQuantity(lineId, quantity, rerender = true) {
    const item = state.review?.items.find(entry => Number(itemKey(entry)) === Number(lineId));
    if (!item || item.available !== true) return;
    item.selectedQuantity = Math.max(0, Math.min(item.stockLeft, Math.floor(Number(quantity) || 0)));
    item.removed = item.selectedQuantity === 0;
    if (rerender) renderReview();
    else {
      const root = document.getElementById("order-again-review");
      const total = state.review.items.reduce((sum, entry) => sum + Number(entry.currentPriceCents || 0) * (entry.removed ? 0 : entry.selectedQuantity), 0);
      root.querySelector("#order-again-total-value").textContent = money(total);
      const confirm = root.querySelector("[data-again-confirm]");
      confirm.disabled = state.added.length > 0 || !state.review.items.some(entry => !entry.removed && entry.selectedQuantity > 0);
      const line = root.querySelector(`[data-again-item="${Number(lineId)}"]`);
      line.querySelector("[data-again-qty]").value = String(item.selectedQuantity);
      line.querySelector('[data-again-step="-1"]').disabled = item.selectedQuantity <= 0;
      line.querySelector('[data-again-step="1"]').disabled = item.selectedQuantity >= item.stockLeft;
      const remove = line.querySelector('[data-again-remove]');
      remove.disabled = item.removed;
      remove.textContent = item.removed ? "已移除" : "移除";
    }
  }

  async function confirmReview() {
    if (!state.review || state.added.length) return;
    const merchantId = Number(state.review.merchantId);
    if (Object.keys(getCart()).length && Number(getMerchant()) !== merchantId) {
      toast("当前购物车属于其他窗口，请先清空后再继续", "er");
      return;
    }
    const dishes = await prepareMerchant(merchantId);
    if (!dishes) return;
    state.added = [];
    state.failed = [];
    for (const item of state.review.items) {
      const quantity = item.removed ? 0 : item.selectedQuantity;
      if (quantity <= 0) continue;
      const dish = dishes.find(entry => Number(entry.dishId) === Number(item.dishId));
      const remaining = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(dish?.stockLeft || 0)) - Number(getCart()[item.dishId] || 0));
      if (!dish || dish.available === false || remaining <= 0) {
        state.failed.push({ dishName: item.dishName, reason: "确认时已停售或售罄" });
        continue;
      }
      const requested = Math.min(quantity, remaining);
      const added = addCart(Number(item.dishId), requested);
      if (added > 0) state.added.push({ dishName: dish.dishName || item.dishName, quantity: added });
      if (added < quantity) state.failed.push({ dishName: item.dishName, reason: `库存变化，仅加入 ${added} 份` });
    }
    renderReview();
    if (state.added.length) {
      toast(`已成功加入购物车 ${state.added.length} 道菜`, "ok");
      onCartAdded();
    } else if (!state.failed.length) toast("请至少选择一道仍在售的菜品", "er");
  }

  function closeReview() {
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
    if (event.target.closest("[data-again-confirm]")) { confirmReview(); return; }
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
