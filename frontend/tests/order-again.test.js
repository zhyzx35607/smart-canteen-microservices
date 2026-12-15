import { afterEach, describe, expect, it, vi } from "vitest";
import { createOrderAgain } from "../reorder/index.js";

afterEach(() => vi.unstubAllGlobals());

function createReview() {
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
      code: 0, data: {
        sourceOrderId: 42,
        merchantId: 2,
        originalTotalCents: 5000,
        date: "2026-12-20",
        pickupWindow: "11:00-11:30",
        previewTotalCents: 2400,
        items: [{
          ...dish,
          originalPriceCents: 1000,
          priceChanged: true,
          availabilityStatus: "LOW_STOCK",
          originalQuantity: 2,
          selectedQuantity: 2
        }]
      }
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
  const formValues = { date: "2026-12-20", from: "11:00", until: "11:30" };
  const form = {
    closest: selector => selector === "[data-again-form]" ? form : null,
    querySelector: selector => ({ value: formValues[selector.match(/name="([^"]+)"/)[1]] })
  };
  const submit = () => listeners.submit({
    target: form,
    preventDefault: vi.fn()
  });
  const confirm = () => listeners.click({ target: { closest: selector => selector === "[data-again-confirm]" } });
  return { ...options, dish, root, cart, confirm, submit, formValues, orderAgain, clear: orderAgain.clear };
}

async function openReview() {
  const review = createReview();
  await review.orderAgain.openReview(42);
  await review.submit();
  return review;
}

describe("历史订单复购确认", () => {
  it("提交日期和时段后展示原总额、复购估算、原数量、状态和当前价格", async () => {
    const review = createReview();
    await review.orderAgain.openReview(42);
    expect(review.root.innerHTML).toContain('data-again-form');
    expect(review.api).not.toHaveBeenCalled();

    await review.submit();

    const [path] = review.api.mock.calls[0];
    const query = new URLSearchParams(path.split("?")[1]);
    expect(path).toMatch(/^\/api\/order\/orders\/42\/again\?/);
    expect(query.get("date")).toBe("2026-12-20");
    expect(query.get("pickupWindow")).toBe("11:00-11:30");
    expect(review.root.innerHTML).toContain("预览时段：2026-12-20 · 11:00–11:30");
    expect(review.root.innerHTML).toContain("原订单总额：<strong>¥50.00</strong>");
    expect(review.root.innerHTML).toContain("当前复购预估：<strong id=\"order-again-total-value\">¥24.00</strong>");
    expect(review.root.innerHTML).toContain("原订单购买 2 份");
    expect(review.root.innerHTML).toContain("库存较少");
    expect(review.root.innerHTML).toContain("当前价 ¥12.00 / 份");
    expect(review.root.innerHTML).toContain("原价 ¥10.00");
    expect(review.root.innerHTML).toContain("不会创建订单或支付");
  });

  it("无原订单总额时显示不可用而不是零元", async () => {
    const review = createReview();
    review.api.mockResolvedValueOnce({
      code: 0,
      data: {
        merchantId: 2,
        items: [{ ...review.dish, originalQuantity: 1, selectedQuantity: 1 }]
      }
    });
    await review.orderAgain.openReview(42);
    await review.submit();

    expect(review.root.innerHTML).toContain("原订单总额：<strong>暂不可用</strong>");
  });

  it("关闭面板后使等待中的预览请求失效", async () => {
    const review = createReview();
    let resolvePreview;
    review.api.mockReturnValueOnce(new Promise(resolve => { resolvePreview = resolve; }));
    await review.orderAgain.openReview(42);
    const preview = review.submit();
    review.clear();
    resolvePreview({
      code: 0,
      data: { merchantId: 2, items: [{ ...review.dish, originalQuantity: 2 }] }
    });
    await preview;

    expect(review.root.innerHTML).toBe("");
    expect(review.root.classList.add).toHaveBeenCalledWith("hidden");
  });

  it("拒绝结束时间早于开始时间", async () => {
    const review = createReview();
    await review.orderAgain.openReview(42);
    review.formValues.until = "10:30";
    await review.submit();

    expect(review.api).not.toHaveBeenCalled();
    expect(review.root.innerHTML).toContain("取餐开始时间必须早于结束时间");
  });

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
    expect(review.root.innerHTML).toContain("当前复购预估：<strong id=\"order-again-total-value\">¥13.00");
    expect(review.addCart).not.toHaveBeenCalled();
  });
});
