const PAGE_SIZE = 5;

export function createDishReviews(api) {
  const pages = new Map();
  const pending = new Map();
  let cacheVersion = 0;

  function key(dishId, page) {
    return `${Number(dishId)}:${Number(page)}`;
  }

  function peek(dishId, page = 1) {
    return pages.get(key(dishId, page)) || null;
  }

  async function load(dishId, page = 1, { refresh = false } = {}) {
    const cacheKey = key(dishId, page);
    if (!refresh && pages.has(cacheKey)) return pages.get(cacheKey);
    if (!refresh && pending.has(cacheKey)) return pending.get(cacheKey);
    const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    const requestVersion = cacheVersion;
    let request;
    request = api(`/api/order/reviews/dishes/${encodeURIComponent(dishId)}?${query}`)
      .then(result => {
        if (result.code !== 0) return null;
        if (requestVersion === cacheVersion) pages.set(cacheKey, result.data);
        return result.data;
      })
      .finally(() => {
        if (pending.get(cacheKey) === request) pending.delete(cacheKey);
      });
    pending.set(cacheKey, request);
    return request;
  }

  function invalidate(dishId) {
    const prefix = `${Number(dishId)}:`;
    for (const cacheKey of pages.keys()) {
      if (cacheKey.startsWith(prefix)) pages.delete(cacheKey);
    }
  }

  function clear() {
    cacheVersion++;
    pages.clear();
    pending.clear();
  }

  function findOwnReview(dishId, orderItemId) {
    return peek(dishId)?.currentUserReviews?.find(review => Number(review.orderItemId) === Number(orderItemId)) || null;
  }

  async function save(orderId, orderItemId, review, existing = false) {
    const path = `/api/order/reviews/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(orderItemId)}`;
    return api(path, { method: existing ? "PUT" : "POST", body: JSON.stringify(review) });
  }

  async function remove(orderId, orderItemId) {
    const path = `/api/order/reviews/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(orderItemId)}`;
    return api(path, { method: "DELETE" });
  }

  return { load, peek, invalidate, clear, findOwnReview, save, remove };
}

export function reviewSummaryText(summary) {
  if (!summary) return "评价加载中";
  const count = Number(summary.reviewCount) || 0;
  if (!count) return "暂无评价";
  const average = Number(summary.averageRating);
  return `★ ${Number.isFinite(average) ? average.toFixed(1) : "0.0"} · ${count} 条评价`;
}

export function reviewDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : date.toLocaleDateString("zh-CN");
}
