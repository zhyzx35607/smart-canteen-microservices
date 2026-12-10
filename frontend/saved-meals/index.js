const MAX_ITEM_QUANTITY = 100;

export function createSavedMeals({
  api, toast, hasUser, getCart, getMerchant, prepareMerchant,
  canAcceptOrders, isDishAvailable, addCart, onCartAdded
}) {
  const state = { items: [], request: 0, pending: new Set() };
  const money = cents => cents == null ? "价格暂不可用" : `¥${(Number(cents) / 100).toFixed(2)}`;
  const escapeText = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);

  function availabilityLabel(item) {
    const labels = {
      AVAILABLE: `可售 · 库存 ${Math.max(0, Number(item.stockLeft) || 0)}`,
      SOLD_OUT: "已售罄",
      NOT_ON_SALE: "今日未售卖",
      NOT_ON_MENU: "今日菜单未提供",
      NOT_IN_TODAY_MENU: "今日菜单未提供",
      OUT_OF_SUPPLY_WINDOW: "当前不在售卖时段",
      WINDOW_CLOSED: "窗口当前未营业",
      DISCONTINUED: "已下架"
    };
    return labels[item.status] || item.reason || (item.available ? "可售" : "当前不可售");
  }

  function render() {
    const root = document.getElementById("saved-meals-list");
    if (!root) return;
    if (!hasUser()) {
      root.innerHTML = '<div class="em"><div class="ic">🔐</div><p>登录后可保存并复用常用套餐。</p><button class="bt bt-p bt-sm" type="button" data-saved-meal-login>登录</button></div>';
      return;
    }
    if (!state.items.length) {
      root.innerHTML = '<div class="em"><div class="ic">🍱</div><p>还没有常用套餐。把喜欢的菜加入购物车后，可保存为套餐。</p></div>';
      return;
    }

    root.innerHTML = state.items.map(meal => {
      const mealId = Number(meal.id);
      const rows = (meal.items || []).map(item => {
        const changed = item.priceChanged === true
          || (item.savedPriceCents != null && item.currentPriceCents != null
            && Number(item.savedPriceCents) !== Number(item.currentPriceCents));
        const available = item.available === true && Number(item.stockLeft) > 0;
        return `<li class="saved-meal-item">
          <div><strong>${escapeText(item.dishName || "菜品")}</strong> × ${Math.max(1, Number(item.quantity) || 1)}</div>
          <div class="saved-meal-prices">保存时 ${money(item.savedPriceCents)} · 当前 ${money(item.currentPriceCents)}${changed ? ' <strong class="saved-meal-price-changed">价格已变化</strong>' : ""}</div>
          <div class="saved-meal-status${available ? " is-available" : ""}">${escapeText(availabilityLabel(item))}${item.reason && !available ? ` · ${escapeText(item.reason)}` : ""}</div>
        </li>`;
      }).join("");
      return `<article class="saved-meal-card" data-saved-meal-card="${mealId}">
        <div class="saved-meal-heading"><div><h4>${escapeText(meal.name)}</h4><p>${escapeText(meal.merchantName || `窗口 ${meal.merchantId}`)}</p></div></div>
        <ul class="saved-meal-items">${rows}</ul>
        <button class="bt bt-p bt-sm" type="button" data-saved-meal-add="${mealId}">查看状态并加入购物车</button>
      </article>`;
    }).join("");
  }

  async function load() {
    const request = ++state.request;
    if (!hasUser()) {
      state.items = [];
      render();
      return;
    }
    const result = await api("/api/user/saved-meals");
    if (request !== state.request) return;
    if (result.code !== 0) {
      toast(result.message || "套餐列表加载失败", "er");
      return;
    }
    state.items = Array.isArray(result.data) ? result.data : [];
    render();
  }

  async function saveCart() {
    const cartItems = Object.entries(getCart());
    if (!cartItems.length) {
      toast("购物车为空，暂时无法保存套餐", "er");
      return;
    }
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可保存自己的套餐", "er");
      return;
    }
    const name = window.prompt("给这份套餐起个名字", "工作日午餐");
    if (name == null) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast("请输入套餐名称", "er");
      return;
    }
    if (trimmedName.length > 80) {
      toast("套餐名称不能超过 80 个字", "er");
      return;
    }

    const result = await api("/api/user/saved-meals", {
      method: "POST",
      body: JSON.stringify({
        name: trimmedName,
        merchantId: Number(getMerchant()),
        items: cartItems.map(([dishId, quantity]) => ({ dishId: Number(dishId), quantity: Number(quantity) }))
      })
    });
    if (result.code !== 0) {
      toast(result.message || "套餐保存失败", "er");
      return;
    }
    toast("已保存为我的套餐", "ok");
    if (document.getElementById("tab-saved-meals") && !document.getElementById("tab-saved-meals").classList.contains("hidden")) {
      await load();
    }
  }

  function currentDishStatus(item, currentDish) {
    if (!currentDish) return "今日菜单未提供";
    if (item.available !== true || Number(item.stockLeft) <= 0) return availabilityLabel(item);
    if (Number(currentDish.stockLeft ?? 0) <= 0 || currentDish.soldOut === true) return "已售罄";
    if (isDishAvailable(currentDish)) {
      return `可售 · 库存 ${Math.max(0, Number(currentDish.stockLeft) || 0)}`;
    }
    if (currentDish.availabilityFrom || currentDish.availabilityUntil) return "当前不在售卖时段";
    return item.status === "WINDOW_CLOSED" ? availabilityLabel(item) : "当前不可售";
  }

  function currentPriceLabel(item, currentDish) {
    const currentPrice = currentDish?.priceCents ?? item.currentPriceCents;
    const savedPrice = item.savedPriceCents == null ? null : Number(item.savedPriceCents);
    const changed = priceChanged(item, currentDish);
    return `当前 ${money(currentPrice)}${changed ? `（保存时 ${money(savedPrice)}，价格已变化）` : ""}`;
  }

  function priceChanged(item, currentDish) {
    const currentPrice = currentDish?.priceCents ?? item.currentPriceCents;
    const savedPrice = item.savedPriceCents == null ? null : Number(item.savedPriceCents);
    return currentPrice != null && savedPrice != null
      ? Number(currentPrice) !== savedPrice
      : !currentDish && item.priceChanged === true;
  }

  async function addMeal(mealId) {
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可复用自己的套餐", "er");
      return;
    }
    if (state.pending.has(mealId)) return;
    state.pending.add(mealId);
    const button = document.querySelector(`[data-saved-meal-add="${Number(mealId)}"]`);
    if (button) button.disabled = true;
    try {
      const result = await api(`/api/user/saved-meals/${Number(mealId)}`);
      if (result.code !== 0 || !result.data) {
        toast(result.message || "套餐状态读取失败，请刷新后重试", "er");
        return;
      }
      const meal = result.data;
      if (Object.keys(getCart()).length && Number(getMerchant()) !== Number(meal.merchantId)) {
        toast("当前购物车属于其他窗口，请先清空后再添加", "er");
        return;
      }
      const dishes = await prepareMerchant(Number(meal.merchantId));
      if (!dishes) return;

      const candidates = [];
      const lines = [];
      let needsReview = false;
      for (const item of meal.items || []) {
        const dishId = Number(item.dishId);
        const currentDish = dishes.find(entry => Number(entry.dishId) === dishId);
        const available = item.available === true && Number(item.stockLeft) > 0
          && currentDish && isDishAvailable(currentDish);
        const name = currentDish?.dishName || item.dishName || "菜品";
        const priceLabel = currentPriceLabel(item, currentDish);
        if (!available) {
          needsReview = true;
          const status = currentDishStatus(item, currentDish);
          lines.push(`${name} × ${item.quantity}：${status}，${priceLabel}`);
          continue;
        }
        if (priceChanged(item, currentDish)) needsReview = true;
        const currentPrice = Number(currentDish.priceCents);
        const availableQuantity = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(currentDish.stockLeft)) - Number(getCart()[dishId] || 0));
        const quantity = Math.min(Number(item.quantity) || 1, availableQuantity);
        if (!quantity) {
          needsReview = true;
          lines.push(`${name} × ${item.quantity}：库存不足，${priceLabel}`);
          continue;
        }
        if (quantity < Number(item.quantity)) needsReview = true;
        candidates.push({ dishId, quantity, name });
        lines.push(`${name} × ${quantity}${quantity < Number(item.quantity) ? `（原套餐 ${item.quantity} 份，当前库存不足）` : ""}：${priceLabel}`);
      }

      const windowOpen = canAcceptOrders ? await canAcceptOrders() : true;
      const windowStatus = windowOpen ? "窗口当前可接单" : "窗口当前未营业，暂不能加入购物车";
      const latestMeal = { ...meal, items: meal.items || [] };
      const mealIndex = state.items.findIndex(entry => Number(entry.id) === Number(meal.id));
      if (mealIndex >= 0) {
        state.items[mealIndex] = latestMeal;
        render();
      }
      if (!candidates.length) {
        toast("套餐状态已刷新，请查看各菜品的状态与当前价格", "er");
        return;
      }
      if (!windowOpen) {
        toast(`窗口当前未营业。${lines.join("；")}`, "er");
        return;
      }
      const summary = `套餐「${meal.name}」的当前状态如下\n${windowStatus}\n\n${lines.join("\n")}\n\n确认只加入当前可售菜品吗？`;
      if (needsReview && !window.confirm(summary)) return;
      const added = candidates.reduce((total, item) => total + addCart(item.dishId, item.quantity), 0);
      if (added > 0) {
        toast(`已将 ${added} 份菜品加入购物车`, "ok");
        onCartAdded();
      } else {
        toast("菜品库存已变化，请刷新套餐状态后重试", "er");
      }
      await load();
    } finally {
      state.pending.delete(mealId);
      if (button?.isConnected) button.disabled = false;
    }
  }

  document.addEventListener("click", event => {
    if (event.target.closest("[data-saved-meal-login]")) {
      window.showLogin?.();
      return;
    }
    if (event.target.closest("[data-saved-meal-save]")) {
      saveCart();
      return;
    }
    if (event.target.closest("[data-saved-meal-refresh]")) {
      load();
      return;
    }
    const add = event.target.closest("[data-saved-meal-add]");
    if (add) addMeal(Number(add.dataset.savedMealAdd));
  });

  return { load, render };
}
