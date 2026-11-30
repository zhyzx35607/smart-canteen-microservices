import { demoMode } from "./runtime.js";
import { localApi } from "./demo.js";

/**
 * 智慧食堂 - 共享 JS 库
 * 提供：API 客户端（含 Token 自动刷新）、Toast 通知、登录/登出、工具函数
 */
"use strict";

// ===== 配置 =====
export const API_BASE = (import.meta.env.VITE_API_BASE || "http://localhost:8080").replace(/\/$/, "");
let ACCESS_TOKEN = localStorage.getItem("_tk") || "";
let REFRESH_TOKEN = localStorage.getItem("_rtk") || "";
export const session = { user: null };

// ===== 商户/状态映射 =====
export const MERCHANTS = {
  1: { name: "川味窗口", counter: "C01" },
  2: { name: "粤式窗口", counter: "C02" },
  3: { name: "面食窗口", counter: "C03" }
};

var STATUS_LABELS = {
  CREATED: "待支付", PAID: "已支付", PREPARING: "制作中",
  READY_FOR_PICKUP: "待取餐", COMPLETED: "已取餐", CANCELLED: "已取消", TIMEOUT_CLOSED: "已超时"
};

var ROLE_LABELS = {
  user: "普通用户", merchant: "商家", admin: "系统管理员"
};

function statusLabel(s) {
  return STATUS_LABELS[s] || s;
}

function roleLabel(r) {
  return ROLE_LABELS[r] || r || "普通用户";
}

// ===== Toast 通知 =====
var tc = document.getElementById("toast-container");
if (!tc) {
  // 自动注入 toast 容器
  tc = document.createElement("div");
  tc.id = "toast-container";
  document.body.appendChild(tc);
}

function toast(msg, type) {
  var d = document.createElement("div");
  d.className = "toast " + (type || "ok");
  d.textContent = msg;
  tc.appendChild(d);
  setTimeout(function () {
    d.style.opacity = "0";
    d.style.transition = "opacity .3s";
    setTimeout(function () { d.remove(); }, 300);
  }, 2500);
}

// ===== Token 刷新（防并发） =====
let pendingRefresh;

async function refreshToken() {
  if (!REFRESH_TOKEN) return false;
  try {
    var r = await fetch(API_BASE + "/api/user/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: REFRESH_TOKEN })
    });
    var j = await r.json();
    if (j.code === 0 && j.data) {
      ACCESS_TOKEN = j.data.accessToken;
      REFRESH_TOKEN = j.data.refreshToken;
      localStorage.setItem("_tk", ACCESS_TOKEN);
      localStorage.setItem("_rtk", REFRESH_TOKEN);
      return true;
    }
  } catch (e) {
    console.error("Token refresh failed:", e);
  }
  return false;
}

// ===== API 客户端（含自动刷新） =====
export async function api(url, opts = {}) {
  if (demoMode()) return localApi(url, opts);
  const headers = new Headers(opts.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const send = () => {
    if (ACCESS_TOKEN) headers.set("Authorization", "Bearer " + ACCESS_TOKEN);
    return fetch(API_BASE + url, { ...opts, headers });
  };
  try {
    const originalToken = ACCESS_TOKEN;
    let response = await send();
    if (response.status === 401 && REFRESH_TOKEN && !url.includes("/auth/")) {
      if (ACCESS_TOKEN === originalToken) {
        pendingRefresh ??= refreshToken().finally(() => { pendingRefresh = undefined; });
        await pendingRefresh;
      }
      if (ACCESS_TOKEN !== originalToken) response = await send();
    }
    if (response.status === 401 && !url.includes("/auth/")) {
      if (ACCESS_TOKEN) forceLogout();
      return { code: 401, message: "请重新登录" };
    }
    const payload = await response.json().catch(() => null);
    if (payload && typeof payload.code === "number") return payload;
    if (response.status === 403) return { code: 403, message: "当前账号无权执行此操作" };
    if (response.status === 429) return { code: 429, message: "请求过于频繁，请稍后重试" };
    return { code: -1, message: "服务暂不可用。请重试，或开启离线演示。" };
  } catch {
    return { code: -1, message: "服务暂不可用。请重试，或开启离线演示。" };
  }
}

// ===== 用户状态管理 =====
function updateUserBar() {
  var ub = document.getElementById("user-bar");
  if (!ub) return;
  var unameEl = document.getElementById("uname");
  var btnEl = document.getElementById("btn-login-out");
  if (!unameEl || !btnEl) return;

  if (session.user) {
    unameEl.textContent = session.user.nickname || session.user.phone || "用户";
    btnEl.hidden = demoMode();
    btnEl.textContent = "退出";
    btnEl.onclick = logout;
  } else {
    btnEl.hidden = demoMode();
    unameEl.textContent = demoMode() ? "演示顾客" : "未登录";
    btnEl.textContent = "登录";
    btnEl.onclick = showLogin;
  }
}

function forceLogout() {
  ACCESS_TOKEN = "";
  REFRESH_TOKEN = "";
  localStorage.removeItem("_tk");
  localStorage.removeItem("_rtk");
  session.user = null;
  updateUserBar();
  toast("登录已过期，请重新登录", "er");
  window.onLogout?.();
}

async function logout() {
  // 调用后端登出（fire-and-forget）
  if (ACCESS_TOKEN) {
    try {
      await api("/api/user/auth/logout", { method: "POST" });
    } catch (e) { /* ignore */ }
  }
  ACCESS_TOKEN = "";
  REFRESH_TOKEN = "";
  localStorage.removeItem("_tk");
  localStorage.removeItem("_rtk");
  session.user = null;
  updateUserBar();
  toast("已退出登录");
  window.onLogout?.();
}

// ===== 登录/注册弹窗 =====
var LOGIN_TAB = "login";

function showLogin() {
  var modal = document.getElementById("login-modal");
  if (modal) modal.classList.remove("hidden");
  switchLoginTab("login");
}

function hideLogin() {
  var modal = document.getElementById("login-modal");
  if (modal) modal.classList.add("hidden");
}

function switchLoginTab(t) {
  LOGIN_TAB = t;
  var lb = document.getElementById("ltab-login");
  var rb = document.getElementById("ltab-register");
  if (!lb || !rb) return;
  if (t === "login") {
    lb.style.cssText = "border-radius:20px 0 0 20px;background:var(--p);color:#fff";
    rb.style.cssText = "border-radius:0 20px 20px 0;background:#fff;color:var(--t)";
  } else {
    lb.style.cssText = "border-radius:20px 0 0 20px;background:#fff;color:var(--t)";
    rb.style.cssText = "border-radius:0 20px 20px 0;background:var(--p);color:#fff";
  }
  var loginForm = document.getElementById("login-form");
  var registerForm = document.getElementById("register-form");
  if (loginForm) loginForm.classList.toggle("hidden", t !== "login");
  if (registerForm) registerForm.classList.toggle("hidden", t !== "register");
}

async function doLogin() {
  var phone = document.getElementById("l-phone").value.trim();
  var pass = document.getElementById("l-pass").value.trim();
  if (!phone || !pass) { toast("请填写手机号和密码", "er"); return; }

  var d = await api("/api/user/auth/login", {
    method: "POST",
    body: JSON.stringify({ phone: phone, password: pass, loginType: "password" })
  });
  if (d.code !== 0) { toast(d.message, "er"); return; }

  ACCESS_TOKEN = d.data.accessToken;
  REFRESH_TOKEN = d.data.refreshToken;
  localStorage.setItem("_tk", ACCESS_TOKEN);
  localStorage.setItem("_rtk", REFRESH_TOKEN);

  session.user = { phone: phone };
  updateUserBar();
  hideLogin();
  toast("登录成功！欢迎回来", "ok");

  // 获取用户完整信息
  try {
    var ud = await api("/api/user/users/me");
    if (ud.code === 0 && ud.data) { session.user = ud.data; updateUserBar(); }
  } catch (e) { /* ignore */ }

  // 通知页面登录成功（页面可自定义此函数）
  window.onLoginSuccess?.();
}

async function doRegister() {
  var phone = document.getElementById("r-phone").value.trim();
  var nick = document.getElementById("r-nick").value.trim();
  var pass = document.getElementById("r-pass").value.trim();
  if (!phone || !nick || !pass) { toast("请填写所有字段", "er"); return; }
  if (pass.length < 6) { toast("密码至少6位", "er"); return; }

  var d = await api("/api/user/auth/register", {
    method: "POST",
    body: JSON.stringify({ phone: phone, nickname: nick, password: pass })
  });
  if (d.code !== 0) { toast(d.message, "er"); return; }

  toast("注册成功！请登录", "ok");
  switchLoginTab("login");
  document.getElementById("l-phone").value = phone;
  document.getElementById("l-pass").value = "";
}

// ===== 初始化 =====
async function initAuth() {
  if (demoMode()) {
    session.user = (await api("/api/user/users/me")).data;
    updateUserBar();
    window.onLoginSuccess?.();
    return;
  }
  if (ACCESS_TOKEN) {
    try {
      var ud = await api("/api/user/users/me");
      if (ud.code === 0 && ud.data) {
        session.user = ud.data;
        updateUserBar();
        window.onLoginSuccess?.();
        return;
      }
    } catch (e) { /* ignore */ }
    // Token 无效，清除
    forceLogout();
  }
  updateUserBar();
}


export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

Object.assign(window, { showLogin, hideLogin, switchLoginTab, doLogin, doRegister });
export { initAuth, roleLabel, statusLabel, toast, updateUserBar };
