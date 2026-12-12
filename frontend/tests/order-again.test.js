import { afterEach, describe, expect, it, vi } from "vitest";
import { createOrderAgain } from "../reorder/index.js";

afterEach(() => vi.unstubAllGlobals());

async function openReview() {
  const root = { classList: { add: vi.fn(), remove: vi.fn() }, scrollIntoView: vi.fn() };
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
  return { ...options, dish, root, cart, confirm, clear: orderAgain.clear };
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
});
