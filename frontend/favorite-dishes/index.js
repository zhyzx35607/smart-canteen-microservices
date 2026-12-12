const MAX_ITEM_QUANTITY = 100;

export function createFavoriteDishes({ api, toast, hasUser, getCart, getMerchant, prepareMerchant, canAcceptOrders, addCart, onCartAdded }) {
  const state = { items: [], request: 0, auth: 0, pending: new Set(), availableOnly: false };
  const favoriteById = dishId => state.items.find(item => Number(item.dishId) === Number(dishId));
  const money = cents => {
    const value = Number(cents);
    return cents == null || !Number.isFinite(value) || value < 0
      ? "当前价格暂不可用"
      : `¥${(value / 100).toFixed(2)}`;
  };
  const escapeText = value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

  function isAvailable(item) {
    const status = String(item?.availabilityStatus || "").trim().toUpperCase();
    return item?.available === true && Number(item.stockLeft) > 0 && (!status || status === "AVAILABLE");
  }

  function availabilityLabel(item) {
    const status = String(item.availabilityStatus || "").trim().toUpperCase();
    const labels = {
      NOT_ON_MENU: "今日未供应",
      DISCONTINUED: "已下架",
      NOT_ON_SALE: "当前未售卖",
      SOLD_OUT: "已售罄",
      OUT_OF_STOCK: "已售罄",
      OUT_OF_SUPPLY_WINDOW: "当前不在售卖时段",
      PAUSED: "窗口临时暂停接单",
      WINDOW_PAUSED: "窗口临时暂停接单",
      WINDOW_CLOSED: "窗口当前未营业"
    };
    if (labels[status]) return labels[status];
    if (isAvailable(item)) return `可售 · 库存 ${Number(item.stockLeft)}`;
    if (status === "AVAILABLE" && Number(item.stockLeft) <= 0) return "已售罄";
    return item.reason || "当前不可售";
  }

  function windowLabel(item) {
    const from = String(item.availabilityFrom || "").slice(0, 5);
    const until = String(item.availabilityUntil || "").slice(0, 5);
    return escapeText(from || until ? `${from || "随时"}–${until || "随时"}` : "全天供应");
  }

  function favoriteButtonHtml(dishId, merchantId, name = "菜品") {
    const selected = Boolean(favoriteById(dishId));
    const label = escapeText(name);
    return `<button class="bt bt-o bt-sm favorite-dish-toggle" type="button" data-favorite-dish="${Number(dishId)}" data-favorite-merchant="${Number(merchantId)}" aria-label="${selected ? "取消收藏" : "收藏"}${label}" aria-pressed="${selected}">${selected ? "★ 已收藏" : "☆ 收藏菜品"}</button>`;
  }

  function syncFavoriteButtons() {
    document.querySelectorAll(".favorite-dish-toggle").forEach(button => {
      const selected = Boolean(favoriteById(button.dataset.favoriteDish));
      const name = button.getAttribute("aria-label").replace(/^(?:取消收藏|收藏)/, "");
      button.textContent = selected ? "★ 已收藏" : "☆ 收藏菜品";
      button.setAttribute("aria-pressed", String(selected));
      button.setAttribute("aria-label", `${selected ? "取消收藏" : "收藏"}${name}`);
    });
  }

  function renderFavorites() {
    const roots = document.querySelectorAll("[data-favorite-list]");
    if (!hasUser()) {
      roots.forEach(root => { root.innerHTML = '<div class="em"><div class="ic">🔐</div><p>登录后即可按账号保存并查看收藏菜品。</p><button class="bt bt-p bt-sm" type="button" data-favorite-login>登录</button></div>'; });
      return;
    }
    if (!state.items.length) {
      roots.forEach(root => { root.innerHTML = '<div class="em"><div class="ic">☆</div><p>还没有收藏菜品。可在今日菜单的菜品详情中收藏喜欢的菜。</p></div>'; });
      return;
    }
    const visibleItems = state.availableOnly
      ? state.items.filter(isAvailable)
      : state.items;
    const cards = visibleItems.map(item => {
      const id = Number(item.dishId);
      const available = isAvailable(item);
      const merchant = escapeText(item.merchantName || `窗口 ${item.merchantId}`);
      const counter = item.counterId ? `（${escapeText(item.counterId)}）` : "";
      const status = String(item.availabilityStatus || "").trim().toUpperCase();
      const isPaused = status === "PAUSED" || status === "WINDOW_PAUSED";
      const pauseReason = item.pauseReason || (isPaused ? item.reason : "");
      const reasonText = isPaused && pauseReason
        ? `暂停说明：${pauseReason}`
        : item.reason && !available && item.reason !== availabilityLabel(item) ? item.reason : "";
      const reason = reasonText ? `<p class="favorite-dish-reason">${escapeText(reasonText)}</p>` : "";
      return `<article class="favorite-dish-card" data-favorite-card="${id}">
        <div class="favorite-dish-info"><h3>${escapeText(item.dishName || "菜品")}</h3><p class="favorite-dish-meta">${merchant}${counter} · ${windowLabel(item)}</p><p class="favorite-dish-meta">当前价格 ${money(item.currentPriceCents)} · <span class="favorite-dish-status${available ? " is-available" : ""}">${escapeText(availabilityLabel(item))}</span></p>${reason}</div>
        <div class="favorite-dish-actions">${favoriteButtonHtml(id, item.merchantId, item.dishName || "菜品")}
          <button class="bt bt-p bt-sm" type="button" data-favorite-add="${id}" ${available ? "" : "disabled"}>加入购物车</button>
        </div>
      </article>`;
    }).join("");
    const emptyResults = '<div class="em favorite-dishes-filter-empty"><p>当前没有正在供应的收藏菜品。</p></div>';
    roots.forEach(root => {
      const hadFilterFocus = root.contains(document.activeElement) && document.activeElement.matches("[data-favorite-available-only]");
      root.innerHTML = `<label class="favorite-dishes-filter"><input type="checkbox" data-favorite-available-only ${state.availableOnly ? "checked" : ""}> 只看正在供应的菜</label>${cards || (state.availableOnly ? emptyResults : "")}`;
      if (hadFilterFocus) root.querySelector("[data-favorite-available-only]")?.focus();
    });
  }

  async function loadFavorites() {
    const request = ++state.request;
    if (!hasUser()) {
      state.items = [];
      renderFavorites();
      syncFavoriteButtons();
      return;
    }
    const result = await api("/api/user/favorites");
    if (request !== state.request) return;
    if (result.code !== 0) {
      toast(result.message || "收藏列表加载失败", "er");
      return;
    }
    state.items = Array.isArray(result.data) ? result.data : [];
    renderFavorites();
    syncFavoriteButtons();
  }

  async function toggleFavorite(dishId, merchantId, button) {
    const id = Number(dishId);
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可按账号保存收藏", "er");
      return;
    }
    if (state.pending.has(id)) return;
    const auth = state.auth;
    state.pending.add(id);
    if (button) button.disabled = true;
    const favorite = favoriteById(id);
    try {
      const result = await api(`/api/user/favorites/${id}`, {
        method: favorite ? "DELETE" : "PUT",
        ...(favorite ? {} : { body: JSON.stringify({ merchantId: Number(merchantId) }) })
      });
      if (auth !== state.auth || !hasUser()) return;
      if (result.code !== 0) {
        toast(result.message || "收藏操作失败", "er");
        return;
      }
      // Ignore any older list request that was still in flight when this change completed.
      ++state.request;
      if (favorite) state.items = state.items.filter(item => Number(item.dishId) !== id);
      else if (result.data) state.items = [...state.items.filter(item => Number(item.dishId) !== id), result.data];
      else {
        await loadFavorites();
        return;
      }
      renderFavorites();
      syncFavoriteButtons();
      document.dispatchEvent(new CustomEvent("favorite-dishes:updated"));
      toast(favorite ? "已取消收藏" : "已加入收藏", "ok");
    } finally {
      if (auth === state.auth) {
        state.pending.delete(id);
        if (button?.isConnected) button.disabled = false;
      }
    }
  }

  async function addFavoriteToCart(dishId) {
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可按账号保存收藏", "er");
      return;
    }
    const auth = state.auth;
    const currentAuth = () => auth === state.auth && hasUser();
    const item = favoriteById(dishId);
    if (!item || !isAvailable(item)) {
      toast(item?.reason || "这道菜目前不可售", "er");
      return;
    }
    if (Object.keys(getCart()).length && Number(getMerchant()) !== Number(item.merchantId)) {
      toast("当前购物车属于其他窗口，请先清空后再添加", "er");
      return;
    }
    const dishes = await prepareMerchant(Number(item.merchantId));
    if (!currentAuth() || !dishes) return;
    const canOrder = !canAcceptOrders || await canAcceptOrders();
    if (!currentAuth()) return;
    if (!canOrder) {
      toast("窗口当前未营业，暂不能加入购物车", "er");
      return;
    }
    const dish = dishes.find(entry => Number(entry.dishId) === Number(dishId));
    if (!dish || dish.available === false || Number(dish.stockLeft) <= 0) {
      await loadFavorites();
      if (!currentAuth()) return;
      toast("菜品库存或售卖状态已变化，请刷新收藏列表", "er");
      return;
    }
    const remaining = Math.max(0, Math.min(MAX_ITEM_QUANTITY, Number(dish.stockLeft)) - Number(getCart()[dishId] || 0));
    if (!remaining) {
      toast("购物车中的数量已达到当前库存", "er");
      return;
    }
    const added = addCart(Number(dishId), 1);
    if (added > 0) {
      toast(`已加入购物车：${dish.dishName}`, "ok");
      onCartAdded();
    } else toast("这道菜暂时无法加入购物车", "er");
  }

  document.addEventListener("click", event => {
    const favorite = event.target.closest("[data-favorite-dish]");
    if (favorite) {
      event.preventDefault();
      toggleFavorite(favorite.dataset.favoriteDish, favorite.dataset.favoriteMerchant, favorite);
      return;
    }
    if (event.target.closest("[data-favorite-login]")) { window.showLogin?.(); return; }
    const add = event.target.closest("[data-favorite-add]");
    if (add) addFavoriteToCart(add.dataset.favoriteAdd);
    if (event.target.closest("[data-favorite-refresh]")) loadFavorites();
  });

  document.addEventListener("change", event => {
    if (!event.target.matches("[data-favorite-available-only]")) return;
    state.availableOnly = event.target.checked;
    renderFavorites();
  });

  return {
    favoriteButtonHtml,
    loadFavorites,
    renderFavorites,
    clear() {
      ++state.request;
      ++state.auth;
      state.items = [];
      state.pending.clear();
      document.querySelectorAll(".favorite-dish-toggle:disabled").forEach(button => { button.disabled = false; });
      renderFavorites();
      syncFavoriteButtons();
    }
  };
}
