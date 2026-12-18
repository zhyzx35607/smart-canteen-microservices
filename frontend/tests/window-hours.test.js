import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../common/api.js", () => ({
  escapeHtml: value => String(value)
}));

import { menuOrderabilityStatus, renderWindowHours, windowCanAcceptOrders } from "../window-hours/student.js";

let elements;

beforeEach(() => {
  elements = new Map([
    ["window-hours-banner", { innerHTML: "" }],
    ["window-hours-detail", { innerHTML: "" }]
  ]);
  globalThis.document = { getElementById: id => elements.get(id) || null };
});

afterEach(() => {
  delete globalThis.document;
});

describe("菜单接单状态", () => {
  it.each([
    ["OPEN", true, "当前可下单 · 营业中"],
    ["CLOSED", false, "暂不可下单 · 未营业"],
    ["PAUSED", false, "暂不可下单 · 临时暂停"],
    ["UNCONFIGURED", false, "暂不可下单 · 未配置营业时段"],
    ["UNAVAILABLE", false, "营业状态暂不可用"]
  ])("使用菜单的 %s 状态决定可下单状态并展示接口说明", (status, acceptingOrders, label) => {
    const orderability = menuOrderabilityStatus({
      orderabilityStatus: status,
      acceptingOrders,
      orderabilityMessage: "接口提供的接单说明",
      nextMealAt: "2026-12-19T11:00:00"
    });
    expect(windowCanAcceptOrders(orderability)).toBe(acceptingOrders);
    renderWindowHours(orderability);
    const banner = elements.get("window-hours-banner").innerHTML;
    expect(banner).toContain(label);
    expect(banner).toContain("接口提供的接单说明");
    expect(banner).toContain("下一次开餐：2026-12-19 11:00");
  });

  it.each([
    undefined,
    { acceptingOrders: true, orderabilityMessage: "营业中" },
    { orderabilityStatus: "OPEN", orderabilityMessage: "营业中" },
    { orderabilityStatus: "OPEN", acceptingOrders: "true" },
    { orderabilityStatus: "UNKNOWN", acceptingOrders: false }
  ])("缺少有效结构化字段时允许回退营业时段接口：%j", menu => {
    expect(menuOrderabilityStatus(menu)).toBeNull();
  });

  it("不根据说明文案推断状态，且营业中未接单时不能提交", () => {
    const status = menuOrderabilityStatus({
      orderabilityStatus: "OPEN",
      acceptingOrders: false,
      orderabilityMessage: "营业中"
    });
    expect(windowCanAcceptOrders(status)).toBe(false);
    renderWindowHours(status);
    expect(elements.get("window-hours-banner").innerHTML).toContain("暂不可下单 · 营业中未接单");
  });
});

describe("学生端营业状态展示", () => {
  it("优先展示菜单的下一次开餐，并将暂停恢复时间作为独立信息", () => {
    renderWindowHours(menuOrderabilityStatus({
      orderabilityStatus: "PAUSED",
      acceptingOrders: false,
      orderabilityMessage: "商家暂时停止接单",
      nextMealAt: "2026-12-19T11:00:00"
    }), {
      status: "PAUSED",
      nextOpenAt: "2026-12-20T11:00:00",
      resumeAt: "2026-12-18T13:30:00",
      pauseReason: "设备维护",
      todayPeriods: [{ startTime: "11:00", endTime: "14:00" }]
    });
    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("下一次开餐：2026-12-19 11:00");
    expect(detail).toContain("预计恢复：2026-12-18 13:30");
    expect(detail).toContain("暂停说明：设备维护");
    expect(detail).toContain("今日时段：11:00–14:00");
    expect(detail).not.toContain("2026-12-20");
  });

  it("菜单状态变化后不显示旧营业时段状态的暂停说明", () => {
    renderWindowHours(menuOrderabilityStatus({
      orderabilityStatus: "OPEN",
      acceptingOrders: true,
      orderabilityMessage: "当前可下单",
      nextMealAt: null
    }), {
      status: "PAUSED",
      nextOpenAt: "2026-12-19T11:00:00",
      resumeAt: "2026-12-18T13:30:00",
      pauseReason: "旧暂停原因",
      todayPeriods: [{ startTime: "11:00", endTime: "14:00" }]
    });
    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("当前可下单 · 营业中");
    expect(detail).toContain("今日时段：11:00–14:00");
    expect(detail).not.toContain("下一次开餐");
    expect(detail).not.toContain("预计恢复");
    expect(detail).not.toContain("旧暂停原因");
  });

  it("在菜单横幅中明确展示接单状态以及闭店原因和下一次营业时间", () => {
    renderWindowHours({
      status: "OPEN",
      acceptingOrders: true,
      todayPeriods: [{ startTime: "11:00", endTime: "14:00" }]
    });
    expect(elements.get("window-hours-banner").innerHTML).toContain("当前可下单 · 营业中");
    expect(elements.get("window-hours-banner").innerHTML).toContain("窗口正在接单");

    renderWindowHours({
      status: "CLOSED",
      acceptingOrders: false,
      nextOpenAt: "2026-12-11T11:00:00",
      todayPeriods: []
    });
    const banner = elements.get("window-hours-banner").innerHTML;
    expect(banner).toContain("暂不可下单 · 未营业");
    expect(banner).toContain("当前不在营业时段");
    expect(banner).toContain("下一次营业：2026-12-11 11:00");
  });

  it("将暂停预计恢复时间与下一次营业时间分别展示", () => {
    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      pauseReason: "设备临时维护",
      todayPeriods: []
    });

    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("预计恢复：2026-12-10 13:30");
    expect(detail).not.toContain("下一次营业：");
    const pausedBanner = elements.get("window-hours-banner").innerHTML;
    expect(pausedBanner).toContain("暂不可下单 · 临时暂停");
    expect(pausedBanner).toContain("暂停说明：设备临时维护");
    expect(pausedBanner).toContain("预计恢复：2026-12-10 13:30");
    expect(pausedBanner).not.toContain("下一次营业：");

    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      pauseReason: "设备临时维护",
      nextOpenAt: "2026-12-11T11:00:00",
      todayPeriods: []
    });

    expect(elements.get("window-hours-detail").innerHTML).toContain("预计恢复：2026-12-10 13:30");
    expect(elements.get("window-hours-detail").innerHTML).toContain("下一次营业：2026-12-11 11:00");
    expect(elements.get("window-hours-banner").innerHTML).toContain("预计恢复：2026-12-10 13:30");
    expect(elements.get("window-hours-banner").innerHTML).toContain("下一次营业：2026-12-11 11:00");
  });
});
