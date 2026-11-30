import { api, escapeHtml } from "./common/api.js";
import { initDemoControls } from "./common/demo.js";
import { subscribeQueues } from "./common/realtime.js";
import { etaDeadline, formatEta } from "./common/queue.js";

let counter = "C01";
let pollTimer;
let refreshVersion = 0;
let deadline;
const windowNames = { C01: "星云椒香档口", C02: "月湾蒸鲜档口", C03: "银河面食档口" };

function renderScreen(data) {
  if (!data) return;
  document.getElementById("window-name").textContent = windowNames[counter];
  const current = data.currentCalling;
  const number = document.getElementById("cco");
  number.textContent = current?.pickupCode || "---";
  number.classList.toggle("idle", !current);
  document.getElementById("cin").textContent = current
    ? `订单 #${current.orderId} · 请到${windowNames[counter]}取餐`
    : "等待叫号中";
  const waiting = data.waitingList || [];
  document.getElementById("wc").textContent = `(${waiting.length})`;
  document.getElementById("wl").innerHTML = waiting.map(entry =>
    `<div class="qi"><span class="qc">${escapeHtml(entry.pickupCode)}</span><span class="qo">订单 #${Number(entry.orderId)}</span></div>`
  ).join("") || '<div class="qi"><span class="qo">暂无等待</span></div>';
  document.getElementById("hl").innerHTML = (data.historyList || []).slice().reverse().map(entry =>
    `<div class="qi"><span class="qc">${escapeHtml(entry.pickupCode)}</span><span class="qo">订单 #${Number(entry.orderId)}</span></div>`
  ).join("") || '<div class="qi"><span class="qo">暂无记录</span></div>';
}

async function refreshScreen() {
  const version = ++refreshVersion;
  const path = `/api/pickup/queues/${encodeURIComponent(counter)}`;
  const [screen, eta] = await Promise.all([api(path), api(path + "/eta")]);
  if (version !== refreshVersion) return;
  if (screen.code === 0) renderScreen(screen.data);
  if (eta.code === 0 && Array.isArray(eta.data)) {
    const last = eta.data.at(-1);
    deadline = last ? etaDeadline(last) : undefined;
    renderEta();
  }
}

function renderEta() {
  document.getElementById("queue-eta").textContent =
    "当前备餐队列预计完成 " + (deadline === undefined ? "—" : formatEta(deadline));
}

function selectCounter(id) {
  counter = id;
  deadline = undefined;
  renderEta();
  renderScreen({ currentCalling: null, waitingList: [], historyList: [] });
  document.querySelectorAll("[id^=scb-]").forEach(button => {
    button.classList.toggle("ac", button.id === `scb-${id}`);
  });
  refreshScreen();
}

function startClock() {
  const update = () => {
    document.getElementById("clock").textContent =
      new Date().toLocaleTimeString("zh-CN", { hour12: false });
    renderEta();
  };
  update();
  setInterval(update, 1000);
}

Object.assign(window, { selectCounter });
initDemoControls();
startClock();
subscribeQueues(["C01", "C02", "C03"].flatMap(id => [`/topic/screen/${id}`, `/topic/eta/${id}`]), topic => {
  if (!topic || topic.endsWith("/" + counter)) refreshScreen();
}, status => {
  document.getElementById("wsi").textContent = status;
});
refreshScreen();
pollTimer = setInterval(refreshScreen, 3000);
window.addEventListener("beforeunload", () => clearInterval(pollTimer));
