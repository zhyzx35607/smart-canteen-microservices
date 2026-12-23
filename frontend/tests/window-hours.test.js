import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../common/api.js", () => ({
  escapeHtml: value => String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[character]))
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
  it("展示营业中且可接单状态", () => {
    renderWindowHours({
      status: "OPEN",
      acceptingOrders: true,
      todayPeriods: [{ startTime: "11:00", endTime: "14:00" }]
    });

    expect(elements.get("window-hours-banner").innerHTML).toContain("营业中 · 正在接单");
    expect(elements.get("window-hours-detail").innerHTML).toContain("当前可以下单");
    expect(elements.get("window-hours-detail").innerHTML).toContain("今日时段：11:00–14:00");
  });

  it("区分营业中但暂不接单与未营业", () => {
    renderWindowHours({
      status: "OPEN",
      acceptingOrders: false,
      nextOpenAt: "2026-12-10T17:00:00",
      todayPeriods: [{ startTime: "11:00", endTime: "14:00" }]
    });

    const openButNotAccepting = elements.get("window-hours-detail").innerHTML;
    expect(openButNotAccepting).toContain("营业中 · 暂不接单");
    expect(openButNotAccepting).toContain("当前暂时无法下单");
    expect(openButNotAccepting).toContain("下一次可下单时间：2026-12-10 17:00");
    expect(openButNotAccepting).not.toContain("未营业");

    renderWindowHours({
      status: "CLOSED",
      acceptingOrders: false,
      nextOpenAt: "2026-12-10T17:00:00",
      todayPeriods: [{ startTime: "11:00", endTime: "14:00" }]
    });

    const closed = elements.get("window-hours-detail").innerHTML;
    expect(closed).toContain("未营业");
    expect(closed).toContain("当前不在营业时段");
    expect(closed).toContain("下一次可下单时间：2026-12-10 17:00");
  });

  it("明确显示未配置营业时段且不虚构下一次营业时间", () => {
    renderWindowHours({
      status: "UNCONFIGURED",
      acceptingOrders: false,
      todayPeriods: [],
      nextOpenAt: null
    });

    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("尚未配置营业时段");
    expect(detail).toContain("窗口暂未设置营业时间，目前无法下单");
    expect(detail).toContain("今日时段：尚未配置营业时段");
    expect(detail).not.toContain("下一次可下单时间");
  });

  it("展示暂停预计恢复时间、暂停原因和下一次可下单时间", () => {
    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      nextOpenAt: "2026-12-10T13:30:00",
      pauseReason: "设备临时维护",
      todayPeriods: []
    });

    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("预计恢复：2026-12-10 13:30");
    expect(detail).toContain("暂停说明：设备临时维护");
    expect(detail).toContain("下一次可下单时间：2026-12-10 13:30");
  });

  it("转义错误和暂停说明中的 HTML 特殊字符", () => {
    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      errorMessage: "<img src=x onerror='alert(1)'>",
      pauseReason: "<script>alert(1)</script>",
      todayPeriods: [{ startTime: "<11:00", endTime: "14:00&" }]
    });

    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("&lt;img src=x onerror=&#39;alert(1)&#39;&gt;");
    expect(detail).not.toContain("<img");
    expect(detail).not.toContain("<script>");
  });
});

describe("windowCanAcceptOrders", () => {
  it("只允许 OPEN 且 acceptingOrders 严格为 true", () => {
    expect(windowCanAcceptOrders({ status: "OPEN", acceptingOrders: true })).toBe(true);
    expect(windowCanAcceptOrders({ status: "OPEN", acceptingOrders: false })).toBe(false);
    expect(windowCanAcceptOrders({ status: "OPEN", acceptingOrders: 1 })).toBe(false);
    expect(windowCanAcceptOrders({ status: "CLOSED", acceptingOrders: true })).toBe(false);
    expect(windowCanAcceptOrders({ status: "PAUSED", acceptingOrders: true })).toBe(false);
    expect(windowCanAcceptOrders(null)).toBe(false);
  });
});
