#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LAUNCHER="$ROOT/scripts/smoke-dietary-menu.sh"

if [[ "${SMOKE_ALLERGEN_API_ONLY:-0}" != 1 ]]; then
  echo "启动隔离的本地样例服务并检查真实菜单 API。"
  SMOKE_MENU_API_ONLY=1 SMOKE_API_CHECK_SCRIPT="$ROOT/scripts/smoke_allergen_menu_filter.sh" \
    SMOKE_SKIP_FRONTEND=1 SMOKE_VERIFY_DIETARY=0 bash "$LAUNCHER"
  exit $?
fi

BASE_URL="${MENU_API_BASE_URL:?隔离启动器未提供 MENU_API_BASE_URL}"
BASE_URL="${BASE_URL%/}"
MERCHANT_ID="${SMOKE_MERCHANT_ID:-1}"
PEANUT_DISH_ID="${SMOKE_PEANUT_DISH_ID:-8}"
CLEAR_DISH_ID="${SMOKE_CLEAR_DISH_ID:-1}"
CURL_TIMEOUT="${SMOKE_CURL_TIMEOUT:-10}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/allergen-menu-filter-smoke.XXXXXX")"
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
request_menu "$RUN_DIR/peanut.json" \
  --data-urlencode 'excludedAllergens=花生' \
  --data-urlencode 'includeUnknownAllergens=true'
request_menu "$RUN_DIR/soy.json" \
  --data-urlencode 'excludedAllergens=大豆' \
  --data-urlencode 'includeUnknownAllergens=true'

python3 - "$RUN_DIR/baseline.json" "$RUN_DIR/peanut.json" "$RUN_DIR/soy.json" "$MERCHANT_ID" "$PEANUT_DISH_ID" "$CLEAR_DISH_ID" <<'PY'
import json
import sys
from pathlib import Path

baseline_path, peanut_path, soy_path, merchant_id, peanut_dish_id, clear_dish_id = sys.argv[1:]


def menu(path):
    body = json.loads(Path(path).read_text(encoding="utf-8"))
    assert body.get("code") == 0, f"API returned an error: {body}"
    data = body.get("data")
    assert isinstance(data, dict), f"API returned no menu data: {body}"
    assert str(data.get("merchantId")) == merchant_id, data
    items = data.get("items")
    assert isinstance(items, list), f"API returned no menu items: {data}"
    return {int(item["dishId"]): item for item in items}


baseline = menu(baseline_path)
peanut = menu(peanut_path)
soy = menu(soy_path)
peanut_dish_id = int(peanut_dish_id)
clear_dish_id = int(clear_dish_id)

assert peanut_dish_id in baseline, f"sample peanut dish {peanut_dish_id} is missing from today's menu"
peanut_dish = baseline[peanut_dish_id]
assert peanut_dish.get("available") is True, f"sample peanut dish {peanut_dish_id} is not currently available"
assert peanut_dish.get("allergenInfoProvided") is True, peanut_dish
assert "花生" in str(peanut_dish.get("allergens", "")), peanut_dish
assert clear_dish_id in baseline, f"sample non-peanut dish {clear_dish_id} is missing from today's menu"
clear_dish = baseline[clear_dish_id]
assert clear_dish.get("available") is True, f"sample non-peanut dish {clear_dish_id} is not currently available"
assert clear_dish.get("allergenInfoProvided") is True, clear_dish
assert "花生" not in str(clear_dish.get("allergens", "")), clear_dish

available_baseline_ids = {
    dish_id for dish_id, item in baseline.items() if item.get("available") is True
}
assert available_baseline_ids, "sample menu has no currently available dishes"
assert set(peanut).issubset(available_baseline_ids), (
    "peanut-filtered menu contains a dish that is not currently available"
)
peanut_matches = {
    dish_id for dish_id in available_baseline_ids
    if "花生" in str(baseline[dish_id].get("allergens", ""))
}
assert peanut_matches, "sample menu has no currently available peanut dishes"
assert not (set(peanut) & peanut_matches), (
    f"peanut filter returned peanut dishes: {sorted(set(peanut) & peanut_matches)}"
)
assert peanut_dish_id not in peanut, (
    f"peanut filter did not exclude sample dish {peanut_dish_id}; returned={sorted(peanut)}"
)
assert clear_dish_id in peanut, (
    f"peanut filter excluded sample non-peanut dish {clear_dish_id}; returned={sorted(peanut)}"
)

assert soy == {}, (
    "the sample merchant's currently available dishes all declare soy, so the soy filter "
    f"should return no dishes; returned={sorted(soy)}"
)

print(
    "Allergen menu API smoke passed: "
    f"peanut filter excluded {len(peanut_matches)} peanut dish(es) and retained dish {clear_dish_id}; "
    "soy filter returned no dishes."
)
PY
