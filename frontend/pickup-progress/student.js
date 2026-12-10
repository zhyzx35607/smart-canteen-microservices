const ORDER_STEPS = [
  ["CREATED", "已下单"],
  ["PAID", "已支付"],
  ["PREPARING", "制作中"],
  ["READY_FOR_PICKUP", "可取餐"],
  ["COMPLETED", "已领取"]
];

const CLOSED_STATUSES = new Set(["CANCELLED", "CANCELED", "TIMEOUT_CLOSED"]);

export function studentStatusLabel(status, fallback) {
  if (status === "READY_FOR_PICKUP" || status === "WAITING_PICKUP") return "可取餐";
  if (status === "COMPLETED" || status === "PICKED_UP") return "已领取";
  if (status === "CANCELED") return "已取消";
  return fallback(status);
}

export function renderStudentOrderProgress(status) {
  if (CLOSED_STATUSES.has(status)) {
    return `<p class="order-closed">${status === "CANCELLED" || status === "CANCELED" ? "订单已取消" : "订单已超时关闭"}</p>`;
  }

  const currentStatus = status === "WAITING_PICKUP" ? "READY_FOR_PICKUP"
    : status === "PICKED_UP" ? "COMPLETED" : status;
  const current = ORDER_STEPS.findIndex(([value]) => value === currentStatus);
  if (current < 0) return '<p class="order-closed">订单状态更新中</p>';

  return '<div class="order-progress" aria-label="出餐进度">' + ORDER_STEPS.map(([value, label], index) =>
    `<span class="step ${index <= current ? "done" : ""}"><span class="dot">${index <= current ? "✓" : index + 1}</span><span>${label}</span></span>`
  ).join("") + "</div>";
}

export function renderStudentPickupCode(order, escapeHtml) {
  if (CLOSED_STATUSES.has(order.status)) return "";
  if (order.pickupCode) {
    const code = escapeHtml(order.pickupCode);
    const pickupHint = order.status === "READY_FOR_PICKUP" || order.status === "WAITING_PICKUP"
      ? " · 请前往窗口取餐"
      : "";
    return `<p class="pickup-code-card">取餐码 <span class="pc">${code}</span><button class="pickup-copy" type="button" data-pickup-code="${code}" aria-label="复制取餐码 ${code}" onclick="copyPickupCode(this)">复制</button>${pickupHint}</p>`;
  }

  if (["CREATED", "PAID", "PREPARING"].includes(order.status)) {
    return '<p class="pickup-code-card">可取餐时将显示取餐码</p>';
  }
  if (order.status === "READY_FOR_PICKUP" || order.status === "WAITING_PICKUP") {
    return '<p class="pickup-code-card" role="status">取餐码暂未更新，请刷新订单</p>';
  }
  return "";
}
