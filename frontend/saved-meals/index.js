const MAX_ITEM_QUANTITY = 100;

export function createSavedMeals({
  api, toast, hasUser, getCart, getMerchant, prepareMerchant,
  canAcceptOrders, isDishAvailable, addCart, onCartAdded
}) {
  const state = { items: [], request: 0, pending: new Set(), edit: null, review: null };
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

  function currentDishStatus(item, dish) {
    if (!dish) return availabilityLabel(item);
    if (Number(dish.stockLeft ?? 0) <= 0 || dish.soldOut === true) return "已售罄";
    if (isDishAvailable(dish)) return `可售 · 库存 ${Math.max(0, Number(dish.stockLeft) || 0)}`;
    if (dish.availabilityFrom || dish.availabilityUntil) return "当前不在售卖时段";
    return availabilityLabel(item);
  }

  function currentPrice(item, dish) {
    return dish?.priceCents ?? item.currentPriceCents;
  }

  function priceChanged(item, dish) {
    const current = currentPrice(item, dish);
    return current != null && item.savedPriceCents != null
      ? Number(current) !== Number(item.savedPriceCents)
      : !dish && item.priceChanged === true;
  }

  function availableQuantity(dish) {
    if (!dish || !isDishAvailable(dish)) return 0;
    const stock = Math.min(MAX_ITEM_QUANTITY, Math.max(0, Number(dish.stockLeft) || 0));
    return Math.max(0, stock - Number(getCart()[Number(dish.dishId)] || 0));
  }

  function savedMealTotal(items, priceForItem) {
    let total = 0;
    let complete = true;
    for (const item of items || []) {
      const price = priceForItem(item);
      if (price == null) complete = false;
      else total += Number(price) * Math.max(1, Number(item.quantity) || 1);
    }
    return complete ? money(total) : "价格暂不可用";
  }

  function renderMealCard(meal) {
    const mealId = Number(meal.id);
    const items = meal.items || [];
    const rows = items.map(item => {
      const changed = priceChanged(item);
      const available = item.available === true && Number(item.stockLeft) > 0;
      return `<li class="saved-meal-item">
        <div><strong>${escapeText(item.dishName || "菜品")}</strong> × ${Math.max(1, Number(item.quantity) || 1)}</div>
        <div class="saved-meal-prices">保存时 ${money(item.savedPriceCents)} · 当前 ${money(item.currentPriceCents)}${changed ? ' <strong class="saved-meal-price-changed">价格已变化</strong>' : ""}</div>
        <div class="saved-meal-status${available ? " is-available" : ""}">${escapeText(availabilityLabel(item))}${item.reason && !available ? ` · ${escapeText(item.reason)}` : ""}</div>
      </li>`;
    }).join("");
    const editor = state.edit && Number(state.edit.meal.id) === mealId ? renderEditor(state.edit) : "";
    const review = state.review && Number(state.review.meal.id) === mealId ? renderReview(state.review) : "";
    return `<article class="saved-meal-card" data-saved-meal-card="${mealId}">
      <div class="saved-meal-heading"><div><h4>${escapeText(meal.name)}</h4><p>${escapeText(meal.merchantName || `窗口 ${meal.merchantId}`)}</p></div></div>
      <ul class="saved-meal-items">${rows}</ul>
      <p class="saved-meal-total">当前合计 <strong>${savedMealTotal(items, item => item.currentPriceCents)}</strong><span>保存时 ${savedMealTotal(items, item => item.savedPriceCents)}</span></p>
      <div class="saved-meal-actions">
        <button class="bt bt-o bt-sm" type="button" data-saved-meal-edit="${mealId}" ${state.edit || state.review ? "disabled" : ""}>编辑</button>
        <button class="bt bt-p bt-sm" type="button" data-saved-meal-add="${mealId}" ${state.edit || state.review ? "disabled" : ""}>查看状态并加入购物车</button>
      </div>
      ${editor}${review}
    </article>`;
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
    root.innerHTML = state.items.map(renderMealCard).join("");
  }

  async function load() {
    const request = ++state.request;
    if (!hasUser()) {
      state.items = [];
      state.edit = null;
      state.review = null;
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

  function editMenuItems(editor) {
    const entries = new Map((editor.dishes || []).map(dish => [Number(dish.dishId), dish]));
    for (const item of editor.meal.items || []) {
      const dishId = Number(item.dishId);
      if (!entries.has(dishId)) {
        entries.set(dishId, {
          dishId,
          dishName: item.dishName,
          priceCents: item.currentPriceCents,
          stockLeft: 0,
          available: false,
          status: item.status,
          reason: item.reason
        });
      }
    }
    return [...entries.values()];
  }

  function editorTotal(editor) {
    let total = 0;
    let complete = true;
    for (const dish of editMenuItems(editor)) {
      const quantity = Number(editor.quantities.get(Number(dish.dishId)) || 0);
      if (!quantity) continue;
      const price = dish.priceCents;
      if (price == null) complete = false;
      else total += Number(price) * quantity;
    }
    return complete ? money(total) : "价格暂不可用";
  }

  function renderEditor(editor) {
    const rows = editMenuItems(editor).map(dish => {
      const dishId = Number(dish.dishId);
      const quantity = Number(editor.quantities.get(dishId) || 0);
      const available = isDishAvailable(dish);
      const status = available ? `可售 · 库存 ${Math.max(0, Number(dish.stockLeft) || 0)}`
        : dish.reason || (quantity ? "已保存菜品当前不可售，可取消选择" : "当前不可售");
      return `<label class="saved-meal-edit-row${available ? "" : " unavailable"}" data-saved-meal-edit-row="${dishId}">
        <input type="checkbox" data-saved-meal-edit-choice="${dishId}" ${quantity > 0 ? "checked" : ""} ${!available && quantity <= 0 ? "disabled" : ""}>
        <span class="saved-meal-edit-info"><strong>${escapeText(dish.dishName || "菜品")}</strong><small>${money(dish.priceCents)} · ${escapeText(status)}</small></span>
        <span class="saved-meal-edit-quantity"><span>份数</span><input type="number" min="1" max="${MAX_ITEM_QUANTITY}" value="${quantity || 1}" data-saved-meal-edit-quantity="${dishId}" aria-label="${escapeText(dish.dishName || "菜品")}数量" ${quantity > 0 ? "" : "disabled"}></span>
      </label>`;
    }).join("");
    return `<section class="saved-meal-editor" aria-label="编辑套餐">
      <label class="saved-meal-edit-name">套餐名称<input type="text" maxlength="80" value="${escapeText(editor.name)}" data-saved-meal-edit-name></label>
      <div class="saved-meal-edit-menu">${rows || "<p>当前窗口没有可编辑的菜品。</p>"}</div>
      <p class="saved-meal-total">按当前选择合计 <strong data-saved-meal-edit-total>${editorTotal(editor)}</strong></p>
      <div class="saved-meal-actions"><button class="bt bt-o bt-sm" type="button" data-saved-meal-cancel-edit="${Number(editor.meal.id)}">取消</button><button class="bt bt-p bt-sm" type="button" data-saved-meal-save-edit="${Number(editor.meal.id)}" ${editor.saving ? "disabled" : ""}>${editor.saving ? "正在保存" : "保存修改"}</button></div>
    </section>`;
  }

  async function openEditor(mealId) {
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可编辑自己的套餐", "er");
      return;
    }
    const key = `edit:${Number(mealId)}`;
    if (state.pending.has(key)) return;
    state.pending.add(key);
    try {
      const result = await api(`/api/user/saved-meals/${Number(mealId)}`);
      if (result.code !== 0 || !result.data) {
        toast(result.message || "套餐读取失败，请刷新后重试", "er");
        return;
      }
      const meal = result.data;
      const dishes = await prepareMerchant(Number(meal.merchantId));
      if (!dishes) return;
      const quantities = new Map((meal.items || []).map(item => [Number(item.dishId), Number(item.quantity)]));
      state.review = null;
      state.edit = { meal, dishes, name: meal.name || "", quantities, saving: false };
      render();
    } finally {
      state.pending.delete(key);
    }
  }

  function readEditorQuantities(editor) {
    const rows = document.querySelectorAll("[data-saved-meal-edit-row]");
    const quantities = new Map();
    rows.forEach(row => {
      const checkbox = row.querySelector("[data-saved-meal-edit-choice]");
      if (!checkbox?.checked) return;
      const input = row.querySelector("[data-saved-meal-edit-quantity]");
      const quantity = Math.max(1, Math.min(MAX_ITEM_QUANTITY, Math.floor(Number(input?.value) || 1)));
      quantities.set(Number(checkbox.dataset.savedMealEditChoice), quantity);
    });
    editor.quantities = quantities;
  }

  function updateEditorTotal() {
    if (!state.edit) return;
    readEditorQuantities(state.edit);
    const total = document.querySelector("[data-saved-meal-edit-total]");
    if (total) total.textContent = editorTotal(state.edit);
  }

  async function saveEditor(mealId) {
    const editor = state.edit;
    if (!editor || Number(editor.meal.id) !== Number(mealId) || editor.saving) return;
    const name = editor.name.trim();
    if (!name) {
      toast("请输入套餐名称", "er");
      return;
    }
    readEditorQuantities(editor);
    if (!editor.quantities.size) {
      toast("请至少选择一道菜品", "er");
      return;
    }
    editor.name = name;
    editor.saving = true;
    render();
    const result = await api(`/api/user/saved-meals/${Number(mealId)}`, {
      method: "PUT",
      body: JSON.stringify({
        name,
        merchantId: Number(editor.meal.merchantId),
        items: [...editor.quantities].map(([dishId, quantity]) => ({ dishId, quantity }))
      })
    });
    if (result.code !== 0) {
      editor.saving = false;
      render();
      toast(result.message || "套餐修改失败", "er");
      return;
    }
    state.edit = null;
    toast("套餐已更新", "ok");
    await load();
  }

  function reviewDishMap(review) {
    return new Map((review.dishes || []).map(dish => [Number(dish.dishId), dish]));
  }

  function planReview(review) {
    const dishes = reviewDishMap(review);
    const used = new Map(Object.entries(getCart()).map(([id, quantity]) => [Number(id), Number(quantity)]));
    return review.items.map(item => {
      if (!item.selectedDishId || !review.windowOpen) return { item, dish: null, quantity: 0 };
      const dishId = Number(item.selectedDishId);
      const dish = dishes.get(dishId);
      if (!dish || !isDishAvailable(dish)) return { item, dish: null, quantity: 0 };
      const stock = Math.min(MAX_ITEM_QUANTITY, Math.max(0, Number(dish.stockLeft) || 0));
      const remaining = Math.max(0, stock - Number(used.get(dishId) || 0));
      const quantity = Math.min(item.requestedQuantity, remaining);
      if (quantity > 0) used.set(dishId, Number(used.get(dishId) || 0) + quantity);
      return { item, dish, quantity };
    });
  }

  function snapshotReview(review) {
    return new Map(planReview(review).map(plan => [Number(plan.item.dishId), {
      quantity: plan.quantity,
      priceCents: plan.dish?.priceCents ?? null
    }]));
  }

  function reviewTotal(review) {
    return planReview(review).reduce((sum, plan) => sum + Number(plan.dish?.priceCents || 0) * plan.quantity, 0);
  }

  function renderReview(review) {
    const dishes = reviewDishMap(review);
    const plans = planReview(review);
    const rows = review.items.map((item, index) => {
      const originalDish = dishes.get(Number(item.dishId));
      const originalAvailable = originalDish && review.windowOpen && isDishAvailable(originalDish);
      const originalRemaining = originalAvailable ? availableQuantity(originalDish) : 0;
      const selectedPlan = plans[index];
      const options = (review.dishes || []).filter(dish => review.windowOpen && availableQuantity(dish) > 0)
        .map(dish => `<option value="${Number(dish.dishId)}" ${Number(item.selectedDishId) === Number(dish.dishId) ? "selected" : ""}>${escapeText(dish.dishName || "菜品")} · ${money(dish.priceCents)} / 份 · 最多 ${availableQuantity(dish)} 份</option>`)
        .join("");
      const price = selectedPlan.dish?.priceCents;
      const quantityText = selectedPlan.quantity
        ? `将加入 ${selectedPlan.quantity} 份${selectedPlan.quantity < item.requestedQuantity ? `（套餐原有 ${item.requestedQuantity} 份）` : ""} · ${money(price)} / 份`
        : "此菜不会加入购物车";
      const status = originalAvailable
        ? (originalRemaining >= item.requestedQuantity ? "可售" : `库存不足，现余 ${originalRemaining} 份`)
        : currentDishStatus(item, originalDish);
      return `<div class="saved-meal-review-row${selectedPlan.quantity ? "" : " unavailable"}" data-saved-meal-review-row="${Number(item.dishId)}">
        <div class="saved-meal-review-info"><strong>${escapeText(item.dishName || "菜品")} × ${item.requestedQuantity}</strong><small>${escapeText(status)}</small><small>${escapeText(quantityText)}</small></div>
        <label>加入方式<select data-saved-meal-review-choice="${Number(item.dishId)}"><option value="">移除这道菜</option>${options}</select></label>
      </div>`;
    }).join("");
    const total = money(reviewTotal(review));
    return `<section class="saved-meal-review" aria-label="套餐加入购物车复核">
      <div class="saved-meal-review-heading"><strong>核对套餐内容</strong><button class="bt bt-o bt-sm" type="button" data-saved-meal-review-cancel="${Number(review.meal.id)}">返回</button></div>
      ${review.windowOpen ? "" : '<p class="saved-meal-review-warning">窗口当前未营业，暂不能加入购物车。</p>'}
      <div class="saved-meal-review-rows">${rows}</div>
      <p class="saved-meal-total">所选菜品当前合计 <strong data-saved-meal-review-total>${total}</strong></p>
      <button class="bt bt-p bt-sm" type="button" data-saved-meal-review-confirm="${Number(review.meal.id)}" ${!review.windowOpen || !plans.some(plan => plan.quantity > 0) || review.adding ? "disabled" : ""}>${review.adding ? "正在加入" : "确认加入购物车"}</button>
    </section>`;
  }

  async function openReview(mealId) {
    if (!hasUser()) {
      window.showLogin?.();
      toast("登录后可复用自己的套餐", "er");
      return;
    }
    if (state.pending.has(mealId)) return;
    state.pending.add(mealId);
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
      const windowOpen = canAcceptOrders ? await canAcceptOrders() : true;
      const dishMap = new Map(dishes.map(dish => [Number(dish.dishId), dish]));
      const items = (meal.items || []).map(item => {
        const dishId = Number(item.dishId);
        const dish = dishMap.get(dishId);
        const remaining = windowOpen && dish && isDishAvailable(dish) ? availableQuantity(dish) : 0;
        const fullyAvailable = remaining >= Number(item.quantity);
        return {
          ...item,
          requestedQuantity: Math.max(1, Number(item.quantity) || 1),
          selectedDishId: fullyAvailable ? dishId : ""
        };
      });
      state.edit = null;
      state.review = { meal, dishes, items, windowOpen, adding: false, planned: new Map() };
      state.review.planned = snapshotReview(state.review);
      render();
    } finally {
      state.pending.delete(mealId);
    }
  }

  function changeReviewChoice(dishId, selectedDishId) {
    const item = state.review?.items.find(entry => Number(entry.dishId) === Number(dishId));
    if (!item) return;
    item.selectedDishId = selectedDishId ? Number(selectedDishId) : "";
    state.review.planned = snapshotReview(state.review);
    render();
  }

  async function confirmReview(mealId) {
    const review = state.review;
    if (!review || Number(review.meal.id) !== Number(mealId) || review.adding) return;
    const merchantId = Number(review.meal.merchantId);
    if (Object.keys(getCart()).length && Number(getMerchant()) !== merchantId) {
      toast("当前购物车属于其他窗口，请先清空后再继续", "er");
      return;
    }
    review.adding = true;
    render();
    const dishes = await prepareMerchant(merchantId);
    if (!dishes) {
      review.adding = false;
      render();
      return;
    }
    const windowOpen = canAcceptOrders ? await canAcceptOrders() : true;
    review.dishes = dishes;
    review.windowOpen = windowOpen;
    const plans = planReview(review);
    const changedItems = plans.filter(plan => {
      const before = review.planned.get(Number(plan.item.dishId)) || { quantity: 0, priceCents: null };
      const currentPrice = plan.dish?.priceCents ?? null;
      const quantityChanged = plan.quantity !== before.quantity;
      const priceChanged = plan.quantity > 0 && (currentPrice == null || before.priceCents == null
        ? currentPrice !== before.priceCents
        : Number(currentPrice) !== Number(before.priceCents));
      return quantityChanged || priceChanged;
    });
    if (!windowOpen || changedItems.length) {
      changedItems.forEach(plan => {
        const before = review.planned.get(Number(plan.item.dishId));
        if (plan.quantity < Number(before?.quantity || 0)) plan.item.selectedDishId = "";
      });
      review.adding = false;
      review.planned = snapshotReview(review);
      render();
      toast(windowOpen ? "菜品库存或价格已变化，已刷新状态，请重新确认" : "窗口当前未营业，无法加入购物车", "er");
      return;
    }
    const selected = planReview(review).filter(plan => plan.quantity > 0);
    let added = 0;
    for (const plan of selected) {
      const dish = dishes.find(entry => Number(entry.dishId) === Number(plan.dish.dishId));
      const quantityLeft = availableQuantity(dish);
      if (!dish || !isDishAvailable(dish) || quantityLeft < plan.quantity) {
        plan.item.selectedDishId = "";
        review.adding = false;
        review.planned = snapshotReview(review);
        render();
        toast("菜品库存已变化，已刷新状态，请重新确认", "er");
        return;
      }
      added += addCart(Number(dish.dishId), plan.quantity);
    }
    state.review = null;
    if (added > 0) {
      toast(`已将 ${added} 份菜品加入购物车`, "ok");
      onCartAdded();
      await load();
    } else {
      render();
      toast("请至少选择一道当前可售且库存充足的菜品", "er");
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
    const edit = event.target.closest("[data-saved-meal-edit]");
    if (edit) {
      openEditor(Number(edit.dataset.savedMealEdit));
      return;
    }
    const cancelEdit = event.target.closest("[data-saved-meal-cancel-edit]");
    if (cancelEdit) {
      state.edit = null;
      render();
      return;
    }
    const saveEdit = event.target.closest("[data-saved-meal-save-edit]");
    if (saveEdit) {
      saveEditor(Number(saveEdit.dataset.savedMealSaveEdit));
      return;
    }
    const cancelReview = event.target.closest("[data-saved-meal-review-cancel]");
    if (cancelReview) {
      state.review = null;
      render();
      return;
    }
    const confirm = event.target.closest("[data-saved-meal-review-confirm]");
    if (confirm) {
      confirmReview(Number(confirm.dataset.savedMealReviewConfirm));
      return;
    }
    const add = event.target.closest("[data-saved-meal-add]");
    if (add) openReview(Number(add.dataset.savedMealAdd));
  });

  document.addEventListener("change", event => {
    const editChoice = event.target.closest("[data-saved-meal-edit-choice]");
    if (editChoice && state.edit) {
      const dishId = Number(editChoice.dataset.savedMealEditChoice);
      const input = document.querySelector(`[data-saved-meal-edit-quantity="${dishId}"]`);
      if (editChoice.checked) {
        if (!Number(input.value)) input.value = "1";
        state.edit.quantities.set(dishId, Math.max(1, Math.floor(Number(input.value) || 1)));
        input.disabled = false;
      } else {
        state.edit.quantities.delete(dishId);
        input.disabled = true;
      }
      updateEditorTotal();
      return;
    }
    const reviewChoice = event.target.closest("[data-saved-meal-review-choice]");
    if (reviewChoice) changeReviewChoice(reviewChoice.dataset.savedMealReviewChoice, reviewChoice.value);
  });

  document.addEventListener("input", event => {
    if (event.target.matches("[data-saved-meal-edit-name]") && state.edit) {
      state.edit.name = event.target.value;
      return;
    }
    const quantityInput = event.target.closest("[data-saved-meal-edit-quantity]");
    if (quantityInput && state.edit) {
      const dishId = Number(quantityInput.dataset.savedMealEditQuantity);
      const quantity = Math.max(1, Math.min(MAX_ITEM_QUANTITY, Math.floor(Number(quantityInput.value) || 1)));
      quantityInput.value = String(quantity);
      state.edit.quantities.set(dishId, quantity);
      updateEditorTotal();
    }
  });

  return { load, render };
}
