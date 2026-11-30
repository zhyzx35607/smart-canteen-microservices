export function etaDeadline(estimate, now = Date.now()) {
  const timestamp = Date.parse(estimate.estimatedReadyAt);
  return Number.isFinite(timestamp) ? timestamp : now + (Number(estimate.etaSeconds) || 0) * 1000;
}

export function formatEta(deadline, now = Date.now()) {
  if (!Number.isFinite(deadline)) return "等待估算";
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  if (!seconds) return "即将出餐";
  const minutes = Math.floor(seconds / 60);
  return [minutes ? `${minutes} 分` : "", `${seconds % 60} 秒`].join(" ").trim();
}

export function formatQueueEta(estimates, now = Date.now()) {
  return estimates.length ? formatEta(etaDeadline(estimates.at(-1), now), now) : "—";
}
