const LEGACY_STATUSES = {
  PLACED: "CREATED",
  ACCEPTED: "PAID",
  WAITING_PICKUP: "READY_FOR_PICKUP",
  PICKED_UP: "COMPLETED",
  CANCELED: "CANCELLED"
};
const ACTIVE_STATUSES = new Set(["CREATED", "PAID", "PREPARING", "READY_FOR_PICKUP"]);
const CLOSED_STATUSES = new Set(["CANCELLED", "TIMEOUT_CLOSED"]);
const ORDER_STATUSES = new Set([
  ...ACTIVE_STATUSES, "COMPLETED", ...CLOSED_STATUSES
]);

function normalizeDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return value;
}

function placedDate(order) {
  if (typeof order?.placedAt !== "string") return null;
  return normalizeDate(order.placedAt.slice(0, 10));
}

function matchesStatus(order, selectedStatus) {
  if (!selectedStatus || selectedStatus === "ALL") return true;
  const orderStatus = normalizeStatus(order?.status);
  if (selectedStatus === "ACTIVE") return ACTIVE_STATUSES.has(orderStatus);
  if (selectedStatus === "CLOSED") return CLOSED_STATUSES.has(orderStatus);
  return ORDER_STATUSES.has(selectedStatus) && orderStatus === selectedStatus;
}

function normalizeStatus(status) {
  const value = String(status || "").trim().toUpperCase();
  return LEGACY_STATUSES[value] || value;
}

export function filterOrderHistory(orders, { status = "ALL", startDate = "", endDate = "" } = {}) {
  if (!Array.isArray(orders)) return [];

  const selectedStatus = String(status || "ALL").trim().toUpperCase();
  const start = startDate ? normalizeDate(startDate) : null;
  const end = endDate ? normalizeDate(endDate) : null;
  if ((startDate && !start) || (endDate && !end)) return [];

  return orders.filter(order => {
    if (!matchesStatus(order, selectedStatus)) return false;
    if (!start && !end) return true;

    const date = placedDate(order);
    if (!date) return false;
    return (!start || date >= start) && (!end || date <= end);
  });
}
