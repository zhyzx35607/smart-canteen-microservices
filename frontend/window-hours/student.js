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
  return !status?.errorMessage && status?.status === "OPEN" && status.acceptingOrders === true;
}

function statusPresentation(status) {
  if (!status) {
    return { label: "正在确认营业状态", description: "请稍候", className: "is-unavailable" };
  }
  if (status?.errorMessage) {
    return { label: "营业状态暂不可用", description: status.errorMessage, className: "is-unavailable" };
  }
  if (status?.status === "PAUSED") {
    return { label: "临时暂停", description: "商家暂时停止接单", className: "is-paused" };
  }
  if (windowCanAcceptOrders(status)) {
    return { label: "营业中 · 正在接单", description: "当前可以下单", className: "is-open" };
  }
  if (status?.status === "OPEN") {
    return { label: "营业中 · 暂不接单", description: "当前暂时无法下单", className: "is-closed" };
  }
  if (status?.status === "UNCONFIGURED") {
    return { label: "未配置营业时段", description: "商家尚未设置营业时段，暂不接单", className: "is-closed" };
  }
  if (status?.status === "CLOSED") {
    return { label: "未营业", description: "当前不在营业时段", className: "is-closed" };
  }
  return { label: "营业状态暂不可用", description: "请稍后刷新重试", className: "is-unavailable" };
}

function renderStatus(status, detailed) {
  const presentation = statusPresentation(status);
  const periods = Array.isArray(status?.todayPeriods) ? status.todayPeriods : [];
  const periodText = periods.length
    ? periods.map(period => `${formatWindowTime(period.startTime)}–${formatWindowTime(period.endTime)}`).join("、")
    : !status ? "正在查询今日时段"
      : status.errorMessage ? "今日时段暂不可用"
        : status.status === "UNCONFIGURED" ? "尚未设置营业时段" : "今日暂无营业时段";
  const nextOpen = formatWindowTime(status?.nextOpenAt);
  const pauseReason = String(status?.pauseReason || "").trim();
  const resumeAt = formatWindowTime(status?.resumeAt);

  let html = `<div class="window-hours-status ${presentation.className}">
    <strong class="window-hours-label">${escapeHtml(presentation.label)}</strong>
    <span class="window-hours-description">${escapeHtml(presentation.description)}</span>`;
  if (detailed) {
    html += `<div class="window-hours-meta"><span>今日时段：${escapeHtml(periodText)}</span>`;
    if (windowCanAcceptOrders(status)) {
      html += "<span>可下单时间：当前可下单</span>";
    } else {
      const nextOrderTime = !status || presentation.className === "is-unavailable"
        ? "待确认" : nextOpen || "暂未安排";
      html += `<span>下一次可下单：${escapeHtml(nextOrderTime)}</span>`;
    }
    if (status?.status === "PAUSED" && resumeAt) html += `<span>预计恢复：${escapeHtml(resumeAt)}</span>`;
    if (status?.status === "PAUSED" && pauseReason) html += `<span>暂停说明：${escapeHtml(pauseReason)}</span>`;
    html += "</div>";
  }
  return html + "</div>";
}

export function renderWindowHours(status) {
  const banner = document.getElementById(BANNER_ID);
  const detail = document.getElementById(DETAIL_ID);
  if (banner) banner.innerHTML = renderStatus(status, false);
  if (detail) detail.innerHTML = renderStatus(status, true);
  return status;
}

