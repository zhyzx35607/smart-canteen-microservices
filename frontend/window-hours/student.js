import { escapeHtml } from "../common/api.js";

const BANNER_ID = "window-hours-banner";
const DETAIL_ID = "window-hours-detail";

export function formatWindowTime(value) {
  if (!value) return "";
  const text = String(value).trim();
  const dateTime = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2})/);
  if (dateTime) return `${dateTime[1]} ${dateTime[2].padStart(5, "0")}`;
  const time = text.match(/(?:^|T|\s)(\d{1,2}:\d{2})(?::\d{2})?/);
  return time ? time[1].padStart(5, "0") : text;
}

export function windowCanAcceptOrders(status) {
  return status?.status === "OPEN" && status.acceptingOrders === true;
}

export function menuOrderabilityStatus(menu) {
  if (typeof menu?.acceptingOrders !== "boolean"
    || !["OPEN", "CLOSED", "PAUSED", "UNCONFIGURED", "UNAVAILABLE"].includes(menu.orderabilityStatus)) return null;

  const orderabilityMessage = String(menu.orderabilityMessage || "").trim();
  return {
    status: menu.orderabilityStatus,
    acceptingOrders: menu.acceptingOrders,
    orderabilityMessage,
    nextMealAt: menu.nextMealAt ?? null,
    menuOrderability: true
  };
}

function statusPresentation(status) {
  if (!status) {
    return { label: "正在确认营业状态", description: "请稍候", className: "is-unavailable" };
  }
  if (status?.errorMessage) {
    return { label: "营业状态暂不可用", description: status.errorMessage, className: "is-unavailable" };
  }
  if (status?.status === "UNAVAILABLE") {
    return { label: "营业状态暂不可用", description: status.orderabilityMessage || "请稍后刷新重试", className: "is-unavailable" };
  }
  if (status?.status === "UNCONFIGURED") {
    return { label: "暂不可下单 · 未配置营业时段", description: status.orderabilityMessage || "营业时段尚未配置，暂无法确认开餐时间", className: "is-closed" };
  }
  if (status?.status === "PAUSED") {
    return { label: "暂不可下单 · 临时暂停", description: status.orderabilityMessage || "商家暂时停止接单", className: "is-paused" };
  }
  if (status?.status === "OPEN" && status.acceptingOrders) {
    return { label: "当前可下单 · 营业中", description: status.orderabilityMessage || "窗口正在接单", className: "is-open" };
  }
  if (status?.status === "OPEN") {
    return { label: "暂不可下单 · 营业中未接单", description: status.orderabilityMessage || "当前营业时段暂不接单", className: "is-closed" };
  }
  return { label: "暂不可下单 · 未营业", description: status?.orderabilityMessage || "当前不在营业时段", className: "is-closed" };
}

function renderStatus(status, detailed, details) {
  const presentation = statusPresentation(status);
  const matchingDetails = details?.status === status?.status ? details : null;
  const periodSource = status?.menuOrderability ? details : matchingDetails || status;
  const periods = Array.isArray(periodSource?.todayPeriods) ? periodSource.todayPeriods : [];
  const periodText = periods.length
    ? periods.map(period => `${formatWindowTime(period.startTime)}–${formatWindowTime(period.endTime)}`).join("、")
    : !status ? "正在查询今日时段" : status.errorMessage || status.status === "UNAVAILABLE" ? "今日时段暂不可用" : "今日暂无营业时段";
  const usesMenuNextMeal = Object.hasOwn(status || {}, "nextMealAt");
  const nextOpenValue = usesMenuNextMeal ? status.nextMealAt : status?.nextOpenAt ?? matchingDetails?.nextOpenAt;
  const nextOpen = formatWindowTime(nextOpenValue);
  const pausedDetails = status?.status === "PAUSED" ? matchingDetails || status : null;
  const pauseReason = String(pausedDetails?.pauseReason || "").trim();
  const resumeAt = formatWindowTime(pausedDetails?.resumeAt);
  const meta = [];
  if (detailed) meta.push(`今日时段：${periodText}`);
  if (nextOpen) meta.push(`${usesMenuNextMeal ? "下一次开餐" : "下一次营业"}：${nextOpen}`);
  if (pausedDetails && resumeAt) meta.push(`预计恢复：${resumeAt}`);
  if (pausedDetails && pauseReason) meta.push(`暂停说明：${pauseReason}`);

  let html = `<div class="window-hours-status ${presentation.className}">
    <strong class="window-hours-label">${escapeHtml(presentation.label)}</strong>
    <span class="window-hours-description">${escapeHtml(presentation.description)}</span>`;
  if (meta.length) html += `<div class="window-hours-meta">${meta.map(item => `<span>${escapeHtml(item)}</span>`).join("")}</div>`;
  return html + "</div>";
}

export function renderWindowHours(status, details = status) {
  const banner = document.getElementById(BANNER_ID);
  const detail = document.getElementById(DETAIL_ID);
  if (banner) banner.innerHTML = renderStatus(status, false, details);
  if (detail) detail.innerHTML = renderStatus(status, true, details);
  return status;
}

