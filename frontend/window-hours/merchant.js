import { api, escapeHtml, MERCHANTS, session, toast } from "../common/api.js";
import { demoMode } from "../common/runtime.js";

const WEEKDAYS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
let requestVersion = 0;
let saving = false;
let config = { weeklyPeriods: [], paused: false, resumeAt: null, pauseReason: null };

function merchantId() {
  if (demoMode()) {
    const counter = localStorage.getItem("_counter") || "C01";
    return Object.keys(MERCHANTS).find(id => MERCHANTS[id].counter === counter) || null;
  }
  return session.user?.role === "merchant" && session.user.merchantId
    ? String(session.user.merchantId) : null;
}

function timeValue(value) {
  return String(value || "").slice(0, 5);
}

function renderPeriod(day, period = {}) {
  const label = WEEKDAYS[day - 1];
  const openTime = timeValue(period.openTime ?? period.startTime);
  const closeTime = timeValue(period.closeTime ?? period.endTime);
  return `<div class="wh-period" data-day="${day}">
    <input type="time" value="${escapeHtml(openTime)}" aria-label="${label}开始时间">
    <span>至</span>
    <input type="time" value="${escapeHtml(closeTime)}" aria-label="${label}结束时间">
    <button class="wh-remove" type="button" onclick="removeWindowPeriod(this)" aria-label="删除${label}营业时段">删除</button>
  </div>`;
}

function renderWeek(periods = []) {
  const grouped = Array.from({ length: 7 }, () => []);
  (Array.isArray(periods) ? periods : []).forEach(period => {
    const day = Number(period.dayOfWeek ?? period.day);
    if (day >= 1 && day <= 7) grouped[day - 1].push(period);
  });
  document.getElementById("window-hours-weekly").innerHTML = grouped.map((dayPeriods, index) => {
    const day = index + 1;
    const rows = dayPeriods.length ? dayPeriods.map(period => renderPeriod(day, period)).join("") : renderPeriod(day);
    return `<section class="wh-day" data-day="${day}">
      <div class="wh-day-head"><strong>${WEEKDAYS[index]}</strong>
        <button class="bt bt-o bt-sm wh-add" type="button" onclick="addWindowPeriod(${day})">+ 添加时段</button>
      </div>
      <div class="wh-periods">${rows}</div>
    </section>`;
  }).join("");
}

function renderSummary(value = {}) {
  const paused = value.paused === true || value.status === "PAUSED";
  const details = [];
  if (paused) {
    details.push("临时暂停接单");
    if (value.resumeAt) details.push(`预计恢复：${String(value.resumeAt).replace("T", " ").slice(0, 16)}`);
    if (value.pauseReason) details.push(`说明：${value.pauseReason}`);
  } else if (value.status === "OPEN") {
    details.push(value.acceptingOrders === false ? "当前营业时段暂不接单" : "当前营业中，正在接单");
  } else if (value.status === "CLOSED") {
    details.push("当前未营业");
  } else {
    details.push("当前未暂停接单，学生端会按当日时段显示营业状态。");
  }
  if (value.nextOpenAt) details.push(`下一次营业：${String(value.nextOpenAt).replace("T", " ").slice(0, 16)}`);
  document.getElementById("window-hours-summary").textContent = details.join(" · ");
  document.getElementById("window-hours-pause-button").classList.toggle("hidden", paused);
  document.getElementById("window-hours-resume-button").classList.toggle("hidden", !paused);
  document.getElementById("window-hours-resume-at").value = value.resumeAt ? String(value.resumeAt).slice(0, 16) : "";
  document.getElementById("window-hours-pause-reason").value = value.pauseReason || "";
}

export async function loadWindowHoursSettings() {
  const request = ++requestVersion;
  const notice = document.getElementById("window-hours-notice");
  const id = merchantId();
  if (!id) {
    notice.textContent = session.user
      ? "当前账号不是商家账号，请使用商家账号登录后管理营业时间。"
      : "请先使用商家账号登录后管理营业时间。";
    document.getElementById("window-hours-summary").textContent = "";
    document.getElementById("window-hours-weekly").replaceChildren();
    return;
  }

  notice.textContent = "正在读取窗口设置…";
  const result = await api(`/api/menu/merchants/${encodeURIComponent(id)}/window-hours`);
  if (request !== requestVersion || document.getElementById("tab-window-hours").classList.contains("hidden")) return;
  if (result?.code !== 0 || !result.data) {
    notice.textContent = `营业时间加载失败：${result?.message || "请稍后刷新重试"}`;
    return;
  }

  config = { weeklyPeriods: [], paused: false, ...result.data };
  notice.textContent = `已加载${MERCHANTS[id]?.name || `窗口 #${id}`}设置。修改时段后请保存；临时暂停会立即影响新订单。`;
  renderWeek(config.weeklyPeriods);
  renderSummary(config);
}

export function addWindowPeriod(day) {
  const periods = document.querySelector(`.wh-day[data-day="${day}"] .wh-periods`);
  if (periods) periods.insertAdjacentHTML("beforeend", renderPeriod(day));
}

export function removeWindowPeriod(button) {
  const row = button.closest(".wh-period");
  if (!row) return;
  const day = Number(row.dataset.day);
  const periods = row.parentElement;
  row.remove();
  if (!periods.children.length) periods.insertAdjacentHTML("beforeend", renderPeriod(day));
}

function readPeriods() {
  const periods = [];
  for (const row of document.querySelectorAll("#window-hours-weekly .wh-period")) {
    const [openInput, closeInput] = row.querySelectorAll('input[type="time"]');
    const openTime = openInput.value;
    const closeTime = closeInput.value;
    if (!openTime && !closeTime) continue;
    const dayOfWeek = Number(row.dataset.day);
    if (!openTime || !closeTime) {
      toast(`${WEEKDAYS[dayOfWeek - 1]}请同时填写开始和结束时间`, "er");
      return null;
    }
    if (openTime >= closeTime) {
      toast(`${WEEKDAYS[dayOfWeek - 1]}的结束时间必须晚于开始时间`, "er");
      return null;
    }
    periods.push({ dayOfWeek, openTime, closeTime });
  }
  periods.sort((left, right) => left.dayOfWeek - right.dayOfWeek || left.openTime.localeCompare(right.openTime));
  for (let index = 1; index < periods.length; index++) {
    const previous = periods[index - 1];
    const current = periods[index];
    if (previous.dayOfWeek === current.dayOfWeek && current.openTime < previous.closeTime) {
      toast(`${WEEKDAYS[current.dayOfWeek - 1]}的营业时段不能重叠`, "er");
      return null;
    }
  }
  return periods;
}

async function putConfig(payload, successMessage, { renderPeriods = true } = {}) {
  const id = merchantId();
  if (!id) {
    toast("请使用商家账号登录后再操作", "er");
    return false;
  }
  if (saving) return false;

  saving = true;
  document.querySelectorAll("#tab-window-hours button, #tab-window-hours input, #tab-window-hours textarea")
    .forEach(element => { element.disabled = true; });
  let result;
  try {
    result = await api(`/api/menu/merchants/${encodeURIComponent(id)}/window-hours`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  } finally {
    saving = false;
    document.querySelectorAll("#tab-window-hours button, #tab-window-hours input, #tab-window-hours textarea")
      .forEach(element => { element.disabled = false; });
  }

  if (result?.code !== 0) {
    toast(result?.message || "保存失败，请稍后重试", "er");
    return false;
  }
  config = { ...payload, ...(result.data && typeof result.data === "object" ? result.data : {}) };
  if (renderPeriods) renderWeek(config.weeklyPeriods || []);
  renderSummary(config);
  document.getElementById("window-hours-notice").textContent = successMessage;
  toast(successMessage, "ok");
  return true;
}

export async function saveWindowHours() {
  const weeklyPeriods = readPeriods();
  if (!weeklyPeriods) return;
  const paused = config.paused === true || config.status === "PAUSED";
  const resumeAt = paused ? document.getElementById("window-hours-resume-at").value || config.resumeAt || null : null;
  const pauseReason = paused ? document.getElementById("window-hours-pause-reason").value.trim() || config.pauseReason || null : null;
  await putConfig({ weeklyPeriods, paused, resumeAt, pauseReason }, "每周营业时段已保存");
}

export async function setWindowPaused(paused) {
  let resumeAt = null;
  let pauseReason = null;
  if (paused) {
    resumeAt = document.getElementById("window-hours-resume-at").value;
    pauseReason = document.getElementById("window-hours-pause-reason").value.trim();
    if (!resumeAt || new Date(resumeAt).getTime() <= Date.now()) {
      toast("请填写未来的预计恢复时间", "er");
      return;
    }
    if (!pauseReason) {
      toast("请填写临时暂停说明", "er");
      return;
    }
  }
  // 暂停和恢复只切换接单状态，使用最近一次保存的时段，避免半成品编辑阻止操作或被意外提交。
  await putConfig({
    weeklyPeriods: config.weeklyPeriods || [],
    paused,
    resumeAt,
    pauseReason
  }, paused ? "窗口已暂停接单" : "窗口已恢复接单", { renderPeriods: false });
}

export function resetWindowHoursSettings() {
  ++requestVersion;
  config = { weeklyPeriods: [], paused: false, resumeAt: null, pauseReason: null };
  document.getElementById("window-hours-notice").textContent = "请先使用商家账号登录后管理营业时间。";
  document.getElementById("window-hours-summary").textContent = "";
  document.getElementById("window-hours-weekly").replaceChildren();
}
