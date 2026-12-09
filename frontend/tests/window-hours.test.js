import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../common/api.js", () => ({
  escapeHtml: value => String(value)
}));

import { renderWindowHours } from "../window-hours/student.js";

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
  it("将暂停预计恢复时间与下一次营业时间分别展示", () => {
    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      todayPeriods: []
    });

    const detail = elements.get("window-hours-detail").innerHTML;
    expect(detail).toContain("预计恢复：2026-12-10 13:30");
    expect(detail).not.toContain("下一次营业：");

    renderWindowHours({
      status: "PAUSED",
      acceptingOrders: false,
      resumeAt: "2026-12-10T13:30:00",
      nextOpenAt: "2026-12-11T11:00:00",
      todayPeriods: []
    });

    expect(elements.get("window-hours-detail").innerHTML)
      .toContain("下一次营业：2026-12-11 11:00");
  });
});
