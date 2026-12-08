import { api, escapeHtml } from "../common/api.js";
import { subscribeQueues } from "../common/realtime.js";

const COUNTERS = {
  C01: "川味窗口",
  C02: "粤式窗口",
  C03: "面食窗口"
};

let selectedCounter = new URLSearchParams(window.location.search).get("counter") || "C01";
let selectedPickupWindow = "";
let refreshTimer;
let requestVersion = 0;

function windowLabel(value) {
  return String(value || "").replace("-", "–");
}

function renderPickupWindows(entries) {
  const select = document.getElementById("pickup-window-filter");
  const current = selectedPickupWindow;
  const windows = [...new Set(entries.map(entry => entry.pickupWindow).filter(Boolean))].sort();
  select.innerHTML = '<option value="">全部取餐时段</option>' + windows.map(value =>
    `<option value="${escapeHtml(value)}">${escapeHtml(windowLabel(value))}</option>`
  ).join("");
  selectedPickupWindow = windows.includes(current) ? current : "";
  select.value = selectedPickupWindow;
}

function renderBoard(entries, currentCalling) {
  renderPickupWindows(entries);
  const visible = entries.filter(entry => !selectedPickupWindow || entry.pickupWindow === selectedPickupWindow);
  const currentCode = currentCalling?.pickupCode;
  const prominentCode = currentCode && visible.some(entry => entry.pickupCode === currentCode) ? currentCode : "";
  const list = document.getElementById("pickup-code-list");
  document.getElementById("window-name").textContent = `${COUNTERS[selectedCounter] || selectedCounter} · ${selectedCounter}`;
  document.getElementById("ready-count").textContent = String(visible.length);
  const current = document.getElementById("current-pickup-code");
  current.textContent = prominentCode || "暂无叫号";
  current.classList.toggle("idle", !prominentCode);
  const waiting = prominentCode ? visible.filter(entry => entry.pickupCode !== prominentCode) : visible;
  list.innerHTML = waiting.length
    ? waiting.map(entry => `<article class="pickup-board-code"><strong>${escapeHtml(entry.pickupCode || "—")}</strong><span>${escapeHtml(windowLabel(entry.pickupWindow))}</span></article>`).join("")
    : `<p class="pickup-board-empty">${visible.length ? "暂无其他待取号码" : "当前没有可取餐号码"}</p>`;
  document.getElementById("board-updated-at").textContent = `更新于 ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`;
}

async function refreshBoard() {
  const version = ++requestVersion;
  const [result, queue] = await Promise.all([
    api(`/api/order/orders/pickup-board?counterId=${encodeURIComponent(selectedCounter)}`),
    api(`/api/pickup/queues/${encodeURIComponent(selectedCounter)}`)
  ]);
  if (version !== requestVersion) return;
  if (result.code !== 0) {
    renderBoard([], null);
    document.getElementById("board-updated-at").textContent = result.message || "取餐号码暂时无法加载";
    return;
  }
  const currentCalling = queue.code === 0 ? queue.data?.currentCalling : null;
  renderBoard(Array.isArray(result.data) ? result.data : [], currentCalling);
}

function selectCounter(counter) {
  if (!COUNTERS[counter]) return;
  selectedCounter = counter;
  selectedPickupWindow = "";
  history.replaceState(null, "", `?counter=${encodeURIComponent(counter)}`);
  document.querySelectorAll("[data-counter]").forEach(button => {
    button.classList.toggle("ac", button.dataset.counter === counter);
  });
  refreshBoard();
}

function selectPickupWindow(event) {
  selectedPickupWindow = event.currentTarget.value;
  refreshBoard();
}

function startClock() {
  const clock = document.getElementById("clock");
  const update = () => { clock.textContent = new Date().toLocaleTimeString("zh-CN", { hour12: false }); };
  update();
  window.setInterval(update, 1000);
}

export function initPickupBoard() {
  if (!COUNTERS[selectedCounter]) selectedCounter = "C01";
  document.querySelectorAll("[data-counter]").forEach(button => {
    button.classList.toggle("ac", button.dataset.counter === selectedCounter);
  });
  document.getElementById("pickup-window-filter").addEventListener("change", selectPickupWindow);
  startClock();
  const unsubscribe = subscribeQueues(Object.keys(COUNTERS).map(counter => `/topic/screen/${counter}`), topic => {
    if (!topic || topic.endsWith(`/${selectedCounter}`)) refreshBoard();
  }, status => {
    document.getElementById("connection-status").textContent = status;
  });
  refreshBoard();
  refreshTimer = window.setInterval(refreshBoard, 5000);
  window.addEventListener("beforeunload", () => {
    window.clearInterval(refreshTimer);
    unsubscribe();
  }, { once: true });
  window.selectCounter = selectCounter;
}
