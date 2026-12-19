import { afterEach, describe, expect, it, vi } from "vitest";
import { createOrderAgain } from "../reorder/index.js";

afterEach(() => vi.unstubAllGlobals());

async function openReview() {
  const quantityInput = { value: "", max: "" };
  const lineControls = {
    "[data-again-qty]": quantityInput,
    "[data-again-subtotal]": { textContent: "" },
    '[data-again-step="-1"]': { disabled: false },
    '[data-again-step="1"]': { disabled: false },
    "[data-again-remove]": { disabled: false, textContent: "" }
  };
  const line = { querySelector: selector => lineControls[selector] };
  const confirmButton = { disabled: false };
  const root = {
    classList: { add: vi.fn(), remove: vi.fn() },
    scrollIntoView: vi.fn(),
    querySelector: selector => selector === "#order-again-total-value" ? total : selector === "[data-again-confirm]" ? confirmButton : selector.startsWith('[data-again-item="') ? line : null
  };
  const total = { textContent: "" };
  const listeners = {};
  vi.stubGlobal("document", {
    getElementById: () => root,
    addEventListener: (name, listener) => { listeners[name] = listener; }
  });
  const dish = { dishId: 17, dishName: "红烧鱼", available: true, stockLeft: 6, currentPriceCents: 1200 };
  const cart = { 17: 1 };
  const options = {
    api: vi.fn().mockResolvedValue({
      code: 0, data: { sourceOrderId: 42, merchantId: 2, items: [{ ...dish, originalQuantity: 2 }] }
    }),
    toast: vi.fn(),
    hasUser: () => true,
    getCart: () => cart,
    getMerchant: () => 2,
    prepareMerchant: vi.fn().mockResolvedValue([dish]),
    canAcceptOrders: vi.fn().mockResolvedValue(true),
    addCart: vi.fn((id, quantity) => {
      cart[id] += quantity;
      return quantity;
    }),
    onCartAdded: vi.fn()
  };
  const orderAgain = createOrderAgain(options);
  await orderAgain.openReview(42);
  const confirm = () => listeners.click({ target: { closest: selector => selector === "[data-again-confirm]" } });
  return { ...options, dish, root, cart, confirm, clear: orderAgain.clear, listeners, quantityInput, lineControls, orderAgain };
}

describe("历史订单复购确认", () => {
  it("窗口暂停时保留购物车，恢复接单后可重新确认", async () => {
    const review = await openReview();
    review.canAcceptOrders.mockResolvedValueOnce(false);
    await review.confirm();

    expect(review.prepareMerchant).toHaveBeenCalledBefore(review.canAcceptOrders);
    expect(review.toast).toHaveBeenCalledWith(expect.stringContaining("暂不能接单"), "er");
    expect(review.addCart).not.toHaveBeenCalled();
    expect(review.onCartAdded).not.toHaveBeenCalled();
    expect(review.cart).toEqual({ 17: 1 });
    expect(review.root.innerHTML).toMatch(/data-again-confirm\s*>确认加入购物车/);

    await review.confirm();
    expect(review.cart).toEqual({ 17: 3 });
  });

  it("刷新菜单时立即禁用确认，连续点击仅加购一次", async () => {
    const review = await openReview();
    const first = review.confirm();
    expect(review.root.innerHTML).toContain("data-again-confirm disabled>正在加入购物车…");
    await Promise.all([first, review.confirm()]);
    await review.confirm();

    expect(review.prepareMerchant).toHaveBeenCalledTimes(1);
    expect(review.canAcceptOrders).toHaveBeenCalledTimes(1);
    expect(review.addCart).toHaveBeenCalledTimes(1);
    expect(review.cart).toEqual({ 17: 3 });
    expect(review.onCartAdded).toHaveBeenCalledTimes(1);
  });

  it("核对窗口状态期间关闭面板不会继续加购", async () => {
    const review = await openReview();
    review.canAcceptOrders.mockImplementationOnce(async () => {
      review.clear();
      return true;
    });
    await review.confirm();
    expect(review.addCart).not.toHaveBeenCalled();
    expect(review.root.innerHTML).toBe("");
  });

  it("价格和库存同时变化时同时显示两项提醒", async () => {
    const review = await openReview();
    review.prepareMerchant.mockResolvedValueOnce([{ ...review.dish, stockLeft: 2, priceCents: 1300 }]);

    await review.confirm();

    expect(review.root.innerHTML).toContain("当前价格已从 ¥12.00 更新为 ¥13.00，请核对新价格");
    expect(review.root.innerHTML).toContain("库存或购物车数量已变化，当前仅能加入 1 份");
    expect(review.root.innerHTML).toContain("按当前数量估算：<strong id=\"order-again-total-value\">¥13.00");
    expect(review.addCart).not.toHaveBeenCalled();
  });

  it("数量输入会同步更新菜品小计和复购总计", async () => {
    const review = await openReview();
    expect(review.root.innerHTML).toContain("当前小计 ¥24.00");

    review.quantityInput.value = "3";
    review.listeners.input({ target: { closest: selector => selector === "[data-again-qty]" ? { ...review.quantityInput, dataset: { againQty: "17" } } : null } });

    expect(review.lineControls["[data-again-subtotal]"].textContent).toBe("当前小计 ¥36.00");
    expect(review.root.querySelector("#order-again-total-value").textContent).toBe("¥36.00");

    const stepButton = { dataset: { againLine: "17", againStep: "1" } };
    review.listeners.click({ target: { closest: selector => selector === "[data-again-step]" ? stepButton : null } });
    expect(review.root.innerHTML).toContain("当前小计 ¥48.00");

    const removeButton = { dataset: { againRemove: "17" } };
    review.listeners.click({ target: { closest: selector => selector === "[data-again-remove]" ? removeButton : null } });
    expect(review.root.innerHTML).toContain("当前小计 ¥0.00");
    expect(review.root.innerHTML).toContain("按当前数量估算：<strong id=\"order-again-total-value\">¥0.00");
  });

  it("全部菜品不可购买时提供返回菜单入口且不加购", async () => {
    const root = { classList: { add: vi.fn(), remove: vi.fn() }, innerHTML: "", scrollIntoView: vi.fn() };
    const listeners = {};
    const addCart = vi.fn();
    const onReturnToMenu = vi.fn();
    vi.stubGlobal("document", {
      getElementById: () => root,
      addEventListener: (name, listener) => { listeners[name] = listener; }
    });
    const orderAgain = createOrderAgain({
      api: vi.fn().mockResolvedValue({
        code: 0,
        data: {
          sourceOrderId: 77,
          merchantId: 2,
          items: [{ dishId: 17, dishName: "红烧鱼", originalQuantity: 2, available: false, stockLeft: 0, reason: "今日已售罄" }]
        }
      }),
      toast: vi.fn(),
      hasUser: () => true,
      getCart: () => ({}),
      getMerchant: () => 2,
      prepareMerchant: vi.fn(),
      canAcceptOrders: vi.fn(),
      addCart,
      onCartAdded: vi.fn(),
      onReturnToMenu
    });

    await orderAgain.openReview(77);

    expect(root.innerHTML).toContain("本订单中的菜品目前均不可购买");
    expect(root.innerHTML).toContain('data-again-back-menu');
    expect(root.innerHTML).toMatch(/data-again-confirm disabled>/);
    listeners.click({ target: { closest: selector => selector === "[data-again-back-menu]" ? {} : null } });

    expect(root.innerHTML).toBe("");
    expect(onReturnToMenu).toHaveBeenCalledTimes(1);
    expect(addCart).not.toHaveBeenCalled();
  });

  it("移除可购菜品后仍禁用确认，但不显示全部不可购提示", async () => {
    const review = await openReview();
    const removeButton = { dataset: { againRemove: "17" } };

    review.listeners.click({ target: { closest: selector => selector === "[data-again-remove]" ? removeButton : null } });

    expect(review.root.innerHTML).not.toContain("本订单中的菜品目前均不可购买");
    expect(review.root.innerHTML).not.toContain("data-again-back-menu");
    expect(review.root.innerHTML).toMatch(/data-again-confirm disabled>/);
  });

  it("较早的预览请求不会覆盖最新打开的订单", async () => {
    const root = { classList: { add: vi.fn(), remove: vi.fn() }, scrollIntoView: vi.fn() };
    vi.stubGlobal("document", { getElementById: () => root, addEventListener: vi.fn() });
    let resolveFirst;
    let resolveSecond;
    const api = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
    const orderAgain = createOrderAgain({
      api, toast: vi.fn(), hasUser: () => true, getCart: () => ({}), getMerchant: () => 2,
      prepareMerchant: vi.fn(), canAcceptOrders: vi.fn(), addCart: vi.fn(), onCartAdded: vi.fn()
    });
    const first = orderAgain.openReview(42);
    const second = orderAgain.openReview(43);
    const response = sourceOrderId => ({ code: 0, data: { sourceOrderId, merchantId: 2, items: [] } });

    resolveSecond(response(43));
    await second;
    resolveFirst(response(42));
    await first;

    expect(root.innerHTML).toContain("订单 #43");
    expect(root.innerHTML).not.toContain("订单 #42");
  });
});
