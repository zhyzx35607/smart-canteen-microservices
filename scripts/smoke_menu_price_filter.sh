#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LAUNCHER="$ROOT/scripts/smoke-dietary-menu.sh"
SPEC="$ROOT/frontend/e2e/menu-price-filter.spec.js"
TEST_TITLE="学生按单价上限筛选真实菜单并核对购物车金额"

if [[ -z "${MENU_API_BASE_URL:-}" ]]; then
  if [[ ! -f "$SPEC" ]]; then
    echo "缺少价格筛选真实服务用例：$SPEC" >&2
    exit 1
  fi

  python3 - "$SPEC" "$TEST_TITLE" <<'PY'
import re
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_text(encoding="utf-8")
needle = sys.argv[2]
titles = re.findall(r"\btest\s*\(\s*(['\"])(.*?)\1", source, flags=re.S)
if not any(needle in title for _, title in titles):
    print(f"价格筛选冒烟 spec 中没有标题包含“{needle}”的 Playwright 测试。", file=sys.stderr)
    raise SystemExit(1)
PY

  if ! grep -Fq 'docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down -v --remove-orphans' "$LAUNCHER"; then
    echo "隔离启动器未配置按项目清理 Compose 环境，拒绝启动价格筛选冒烟。" >&2
    exit 1
  fi

  echo "正在启动隔离的真实服务环境，检查多个最高价边界、购物车明细与合计，并在结束时清理本次 Compose 环境。"
  SMOKE_API_CHECK_SCRIPT="$ROOT/scripts/smoke_menu_price_filter.sh" \
  SMOKE_E2E_GREP="$TEST_TITLE" \
  SMOKE_VERIFY_DIETARY=0 \
  SMOKE_FORCE_BUILD=1 \
  CI=1 \
    exec bash "$LAUNCHER"
fi

BASE_URL="${MENU_API_BASE_URL%/}"
MERCHANT_ID="${SMOKE_MERCHANT_ID:-1}"
REQUEST_TIMEOUT="${SMOKE_CURL_TIMEOUT:-10}"

python3 - "$BASE_URL" "$MERCHANT_ID" "$REQUEST_TIMEOUT" <<'PY'
import json
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

base_url, merchant_id, timeout = sys.argv[1:]
timeout = float(timeout)
seed_prices = {1: 1200, 9: 1500, 2: 1800, 8: 1900, 3: 2500}
limits = (0, 1199, 1200, 1499, 1500, 1799, 1800, 1899, 1900, 2499, 2500)


def request_menu(max_price_cents=None):
    params = {"merchantId": merchant_id}
    if max_price_cents is not None:
        params["maxPriceCents"] = str(max_price_cents)
    url = f"{base_url}/api/menu/daily?{urlencode(params)}"
    try:
        with urlopen(url, timeout=timeout) as response:
            body = json.load(response)
    except (HTTPError, URLError, TimeoutError) as error:
        raise AssertionError(f"menu API request failed for maxPriceCents={max_price_cents}: {error}") from error
    assert body.get("code") == 0, f"menu API returned an error for maxPriceCents={max_price_cents}: {body}"
    data = body.get("data")
    assert isinstance(data, dict), f"menu API returned no menu data: {body}"
    assert str(data.get("merchantId")) == merchant_id, data
    items = data.get("items")
    assert isinstance(items, list), f"menu API returned no menu items: {data}"
    result = {}
    for item in items:
        dish_id = int(item["dishId"])
        price_cents = item.get("priceCents")
        assert isinstance(price_cents, int) and price_cents >= 0, item
        assert dish_id not in result, f"duplicate dish {dish_id} in menu response"
        result[dish_id] = price_cents
    return result


baseline = request_menu()
for dish_id, expected_price in seed_prices.items():
    assert baseline.get(dish_id) == expected_price, (
        f"sample dish {dish_id} expected price {expected_price} cents, got {baseline.get(dish_id)}"
    )

for limit in limits:
    returned = request_menu(limit)
    expected = {dish_id: price for dish_id, price in baseline.items() if price <= limit}
    assert returned == expected, (
        f"maxPriceCents={limit} returned {returned}, expected all and only dishes priced at or below the limit {expected}"
    )

selected_quantities = {1: 2, 9: 1}
line_totals = {
    dish_id: baseline[dish_id] * quantity
    for dish_id, quantity in selected_quantities.items()
}
assert line_totals == {1: 2400, 9: 1500}, line_totals
selected_total_cents = sum(line_totals.values())
assert selected_total_cents == 3900, selected_total_cents

print(
    "Menu price API smoke passed: "
    f"{len(baseline)} baseline dish(es), {len(limits)} limits including exact-price boundaries."
)
for dish_id, quantity in selected_quantities.items():
    print(
        f"Sample cart line: dish {dish_id} × {quantity} = "
        f"¥{line_totals[dish_id] / 100:.2f} ({baseline[dish_id]} cents each)."
    )
print(f"Sample cart total: ¥{selected_total_cents / 100:.2f} ({selected_total_cents} cents).")
PY
