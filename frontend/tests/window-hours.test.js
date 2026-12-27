import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../common/api.js", () => ({
  escapeHtml: value => String(value)
}));

import { renderWindowHours, windowCanAcceptOrders } from "../window-hours/student.js";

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

describe("学生端营业状态展示", () => {
  it("展示接口返回的营业中状态与今日营业时段", () => {
    renderWindowHours({
      status: "OPEN",
      acceptingOrders: true,
      todayPeriods: [
        { startTime: "11:00:00", endTime: "14:00:00" },
        { startTime: "17:00:00", endTime: "20:00:00" }
      ]
    });

    expect(elements.get("window-hours-banner").innerHTML).toContain("营业中 · 正在接单");
    expect(elements.get("window-hours-detail").innerHTML).toContain("今日时段：11:00–14:00、17:00–20:00");
    expect(elements.get("window-hours-detail").innerHTML).not.toContain("下一次可下单：");
  });

  it("按接口返回的 OPEN 与 CLOSED 边界数据更新状态和下一次开餐", () => {
    renderWindowHours({
      status: "OPEN",
      acceptingOrders: true,
      todayPeriods: [{ startTime: "11:00:00", endTime: "14:00:00" }]
    });

    expect(elements.get("window-hours-banner").innerHTML).toContain("营业中 · 正在接单");
    expect(elements.get("window-hours-detail").innerHTML).toContain("今日时段：11:00–14:00");
    expect(elements.get("window-hours-detail").innerHTML).not.toContain("下一次可下单：");

    renderWindowHours({
      status: "CLOSED",
      acceptingOrders: false,
      todayPeriods: [
        { startTime: "11:00:00", endTime: "14:00:00" },
        { startTime: "17:00:00", endTime: "20:00:00" }
      ],
      nextOpenAt: "2026-12-10T17:00:00"
    });

    expect(elements.get("window-hours-banner").innerHTML).toContain("未营业");
    expect(elements.get("window-hours-detail").innerHTML).toContain("今日时段：11:00–14:00、17:00–20:00");
    expect(elements.get("window-hours-detail").innerHTML).toContain("下一次可下单：2026-12-10 17:00");
  });

  it("未营业时展示接口返回的下一次开餐时间", () => {
    renderWindowHours({
      status: "CLOSED",
      acceptingOrders: false,
      todayPeriods: [{ startTime: "11:00:00", endTime: "14:00:00" }],
      nextOpenAt: "2026-12-10T11:00:00"
    });

    expect(elements.get("window-hours-banner").innerHTML).toContain("未营业");
    expect(elements.get("window-hours-detail").innerHTML).toContain("下一次可下单：2026-12-10 11:00");
  });

  it("将暂停预计恢复时间与下一次可下单时间分别展示", () => {
    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      todayPeriods: []
    });

    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("预计恢复：2026-12-10 13:30");
    expect(detail).toContain("下一次可下单：暂未安排");
    expect(detail).not.toContain("下一次可下单：2026-12-10 13:30");

    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      nextOpenAt: "2026-12-11T11:00:00",
      todayPeriods: []
    });

    expect(elements.get("window-hours-detail").innerHTML)
      .toContain("下一次可下单：2026-12-11 11:00");
  });

  it.each([
    [{ status: "OPEN", acceptingOrders: true }, "营业中 · 正在接单", "可下单时间：当前可下单", true],
    [{ status: "CLOSED", acceptingOrders: false, nextOpenAt: "2026-12-10T17:00:00" }, "未营业", "下一次可下单：2026-12-10 17:00", false],
    [{ status: "UNCONFIGURED", acceptingOrders: false }, "未配置营业时段", "下一次可下单：暂未安排", false],
    [{ status: "OPEN", acceptingOrders: "true" }, "营业中 · 暂不接单", "下一次可下单：暂未安排", false],
    [{ status: "UNKNOWN", acceptingOrders: true }, "营业状态暂不可用", "下一次可下单：待确认", false],
    [{ status: "OPEN", acceptingOrders: true, errorMessage: "查询失败" }, "营业状态暂不可用", "下一次可下单：待确认", false],
    [null, "正在确认营业状态", "下一次可下单：待确认", false]
  ])("状态 %j 的中文展示与下单开关一致", (status, label, orderTime, accepting) => {
    renderWindowHours(status);
    expect(elements.get("window-hours-banner").innerHTML).toContain(label);
    expect(elements.get("window-hours-detail").innerHTML).toContain(orderTime);
    expect(windowCanAcceptOrders(status)).toBe(accepting);
  });

  it("展示接口返回的今日多时段，不根据浏览器时间推算接单时间", () => {
    renderWindowHours({
      status: "CLOSED",
      acceptingOrders: false,
      todayPeriods: [
        { startTime: "11:00:00", endTime: "13:00:00" },
        { startTime: "17:00:00", endTime: "20:00:00" }
      ],
      nextOpenAt: "2026-12-11T11:00:00"
    });
    expect(elements.get("window-hours-detail").innerHTML)
      .toContain("今日时段：11:00–13:00、17:00–20:00");
    expect(elements.get("window-hours-detail").innerHTML)
      .toContain("下一次可下单：2026-12-11 11:00");
  });

  it("明确区分尚未配置营业时段", () => {
    renderWindowHours({ status: "UNCONFIGURED", acceptingOrders: false, todayPeriods: [] });

    expect(elements.get("window-hours-banner").innerHTML).toContain("未配置营业时段");
    expect(elements.get("window-hours-detail").innerHTML).toContain("今日时段：尚未设置营业时段");
  });
});
