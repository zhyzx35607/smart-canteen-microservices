#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LAUNCHER="$ROOT/scripts/smoke-dietary-menu.sh"

if [[ -z "${MENU_API_BASE_URL:-}" ]]; then
  echo "启动隔离的本地样例服务并检查真实菜单价格筛选 API。"
  SMOKE_API_CHECK_SCRIPT="$ROOT/scripts/smoke_menu_price_filter.sh" \
    SMOKE_SKIP_FRONTEND=1 SMOKE_VERIFY_DIETARY=0 bash "$LAUNCHER"
  exit $?
fi

BASE_URL="${MENU_API_BASE_URL%/}"
MERCHANT_ID=1
MAX_PRICE_CENTS=1500
CURL_TIMEOUT="${SMOKE_CURL_TIMEOUT:-10}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/menu-price-filter-smoke.XXXXXX")"
trap 'rm -rf "$RUN_DIR"' EXIT

request_menu() {
  local output_file="$1"
  shift
  curl --fail --silent --show-error --max-time "$CURL_TIMEOUT" \
    --get "$BASE_URL/api/menu/daily" \
    --data-urlencode "merchantId=$MERCHANT_ID" \
    "$@" > "$output_file"
}

request_menu "$RUN_DIR/baseline.json"
request_menu "$RUN_DIR/filtered.json" \
  --data-urlencode "maxPriceCents=$MAX_PRICE_CENTS"

python3 - "$RUN_DIR/baseline.json" "$RUN_DIR/filtered.json" "$MERCHANT_ID" "$MAX_PRICE_CENTS" <<'PY'
import json
import sys
from pathlib import Path

baseline_path, filtered_path, merchant_id, max_price_cents = sys.argv[1:]
merchant_id = int(merchant_id)
max_price_cents = int(max_price_cents)


def menu(path):
    body = json.loads(Path(path).read_text(encoding="utf-8"))
    assert body.get("code") == 0, f"API returned an error: {body}"
    data = body.get("data")
    assert isinstance(data, dict), f"API returned no menu data: {body}"
    assert int(data.get("merchantId", -1)) == merchant_id, data
    items = data.get("items")
    assert isinstance(items, list), f"API returned no menu items: {data}"
    result = {}
    for item in items:
        dish_id = int(item["dishId"])
        assert dish_id not in result, f"duplicate dish in API response: {dish_id}"
        price = item.get("priceCents")
        assert isinstance(price, int) and price >= 0, item
        result[dish_id] = item
    return result


baseline = menu(baseline_path)
filtered = menu(filtered_path)

# The isolated database is seeded from scripts/init-db.sql. These three dishes
# exercise below-limit, at-limit, and above-limit behavior at 1500 cents.
expected_fixture_prices = {1: 1200, 2: 1800, 9: 1500}
for dish_id, expected_price in expected_fixture_prices.items():
    assert dish_id in baseline, f"sample dish {dish_id} is missing from today's menu"
    actual_price = baseline[dish_id].get("priceCents")
    assert actual_price == expected_price, (
        f"sample dish {dish_id} price changed: expected {expected_price}, got {actual_price}"
    )

expected_filtered_ids = {
    dish_id for dish_id, item in baseline.items()
    if item["priceCents"] <= max_price_cents
}
assert set(filtered) == expected_filtered_ids, (
    f"price filter mismatch: expected {sorted(expected_filtered_ids)}, got {sorted(filtered)}"
)
assert 1 in filtered, "price filter excluded the below-limit dish"
assert 9 in filtered, "price filter excluded the dish priced exactly at the limit"
assert 2 not in filtered, "price filter retained the above-limit dish"
for dish_id, item in filtered.items():
    assert item["priceCents"] <= max_price_cents, item
    assert item["priceCents"] == baseline[dish_id]["priceCents"], (
        f"price filter changed dish {dish_id}'s displayed price"
    )

selected_quantities = {1: 2, 9: 1}
line_totals = {
    dish_id: filtered[dish_id]["priceCents"] * quantity
    for dish_id, quantity in selected_quantities.items()
}
expected_line_totals = {1: 2400, 9: 1500}
assert line_totals == expected_line_totals, line_totals
selected_total_cents = sum(line_totals.values())
assert selected_total_cents == 3900, selected_total_cents

money = lambda cents: f"¥{cents / 100:.2f}"
print(
    "Price filter API smoke passed: "
    f"{len(filtered)} dish(es) at or below {money(max_price_cents)}; "
    "the 1200-cent and 1500-cent dishes are included, and the 1800-cent dish is excluded."
)
for dish_id, quantity in selected_quantities.items():
    item = filtered[dish_id]
    print(
        f"Sample cart line: {item.get('dishName', f'dish {dish_id}')} × {quantity} "
        f"= {money(line_totals[dish_id])} ({item['priceCents']} cents each)."
    )
print(f"Sample cart total: {money(selected_total_cents)} ({selected_total_cents} cents).")
PY
