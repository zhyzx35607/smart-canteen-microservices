#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
用法：bash scripts/smoke_allergen_menu_filter.sh

调用真实网关的 GET /api/menu/daily 接口，对比未筛选菜单和排除过敏原后的菜单。

环境变量：
  SMOKE_API_BASE_URL       网关地址，默认使用 E2E_API_BASE_URL 或 http://127.0.0.1:8080
  SMOKE_MERCHANT_ID        商户 ID，默认 1
  SMOKE_EXCLUDED_ALLERGENS 要排除的过敏原，默认 花生
  SMOKE_CURL_TIMEOUT       单次 curl 超时秒数，默认 15
  SMOKE_OUTPUT_DIR         可选证据目录；保存 original.json、filtered.json 和 assertions.log
EOF
}

case "${1:-}" in
  -h|--help)
    usage
    exit 0
    ;;
  "")
    ;;
  *)
    printf '未知选项：%s\n' "$1" >&2
    usage >&2
    exit 2
    ;;
esac

API_BASE_URL="${SMOKE_API_BASE_URL:-${E2E_API_BASE_URL:-http://127.0.0.1:8080}}"
API_BASE_URL="${API_BASE_URL%/}"
MERCHANT_ID="${SMOKE_MERCHANT_ID:-1}"
EXCLUDED_ALLERGENS="${SMOKE_EXCLUDED_ALLERGENS:-${SMOKE_EXCLUDED_ALLERGEN:-花生}}"
CURL_TIMEOUT="${SMOKE_CURL_TIMEOUT:-15}"
ENDPOINT="$API_BASE_URL/api/menu/daily"
KEEP_OUTPUT=0
if [[ -n "${SMOKE_OUTPUT_DIR:-}" ]]; then
  RUN_DIR="$SMOKE_OUTPUT_DIR"
  mkdir -p "$RUN_DIR"
  KEEP_OUTPUT=1
else
  RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/allergen-menu-filter-smoke.XXXXXX")"
fi
ORIGINAL_JSON="$RUN_DIR/original.json"
FILTERED_JSON="$RUN_DIR/filtered.json"
ASSERTIONS_LOG="$RUN_DIR/assertions.log"

cleanup() {
  if [[ "$KEEP_OUTPUT" -eq 0 ]]; then
    rm -rf "$RUN_DIR"
  fi
}
trap cleanup EXIT

if [[ "$KEEP_OUTPUT" -eq 1 ]]; then
  exec > >(tee "$ASSERTIONS_LOG") 2>&1
fi

if [[ -z "$EXCLUDED_ALLERGENS" ]]; then
  echo "SMOKE_EXCLUDED_ALLERGENS 不能为空。" >&2
  exit 2
fi

if ! [[ "$MERCHANT_ID" =~ ^[1-9][0-9]*$ ]]; then
  echo "SMOKE_MERCHANT_ID 必须是正整数：$MERCHANT_ID" >&2
  exit 2
fi

if ! [[ "$CURL_TIMEOUT" =~ ^[1-9][0-9]*$ ]]; then
  echo "SMOKE_CURL_TIMEOUT 必须是正整数：$CURL_TIMEOUT" >&2
  exit 2
fi

echo "请求真实未筛选菜单：$ENDPOINT?merchantId=$MERCHANT_ID"
curl -fsS --max-time "$CURL_TIMEOUT" --get "$ENDPOINT" \
  --data-urlencode "merchantId=$MERCHANT_ID" >"$ORIGINAL_JSON"

echo "请求真实过敏原筛选菜单：$ENDPOINT?merchantId=$MERCHANT_ID&excludedAllergens=$EXCLUDED_ALLERGENS&includeUnknownAllergens=false"
curl -fsS --max-time "$CURL_TIMEOUT" --get "$ENDPOINT" \
  --data-urlencode "merchantId=$MERCHANT_ID" \
  --data-urlencode "excludedAllergens=$EXCLUDED_ALLERGENS" \
  --data-urlencode 'includeUnknownAllergens=false' >"$FILTERED_JSON"

python3 - "$ORIGINAL_JSON" "$FILTERED_JSON" "$EXCLUDED_ALLERGENS" "$MERCHANT_ID" <<'PY'
import json
import re
import sys
from pathlib import Path


original_path, filtered_path, excluded_text, merchant_id = sys.argv[1:]


def load_response(path, label):
    try:
        body = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AssertionError(f"{label}接口没有返回有效 JSON：{exc}") from exc
    if not isinstance(body, dict) or body.get("code") != 0:
        raise AssertionError(f"{label}接口返回失败：{body!r}")
    data = body.get("data")
    if not isinstance(data, dict):
        raise AssertionError(f"{label}接口 data 不是对象：{data!r}")
    items = data.get("items")
    if not isinstance(items, list):
        raise AssertionError(f"{label}接口 data.items 不是数组：{items!r}")
    return items


def item_id(item, label):
    if not isinstance(item, dict) or item.get("dishId") is None:
        raise AssertionError(f"{label}接口包含没有 dishId 的菜单项：{item!r}")
    try:
        return int(item["dishId"])
    except (TypeError, ValueError) as exc:
        raise AssertionError(f"{label}接口包含非法 dishId：{item!r}") from exc


def labels(value):
    if value is None:
        return []
    if isinstance(value, list):
        values = value
    else:
        values = re.split(r"[,，、;；|]", str(value))
    return [str(label).strip().casefold() for label in values if str(label).strip()]


def aliases_for(label):
    aliases = {
        "花生": {"花生", "peanut"},
        "牛奶": {"牛奶", "乳制品", "奶制品", "milk", "dairy"},
        "鸡蛋": {"鸡蛋", "蛋类", "egg"},
        "麸质": {"麸质", "含麸质", "小麦", "gluten", "wheat"},
        "大豆": {"大豆", "黄豆", "soy", "soya", "soybean"},
        "甲壳类": {"甲壳类", "虾", "蟹", "shellfish", "crustacean", "shrimp", "prawn", "crab"},
    }
    return aliases.get(label, {label})


def contains_excluded(item, excluded_labels):
    declared = labels(item.get("allergens"))
    return any(
        alias in declared_label
        for label in excluded_labels
        for alias in aliases_for(label)
        for declared_label in declared
    )


original = load_response(original_path, "未筛选菜单")
filtered = load_response(filtered_path, "过敏原筛选菜单")
if not original:
    raise AssertionError(
        f"商户 {merchant_id} 的未筛选今日菜单为空；请先准备真实当日菜单 fixture（例如运行完整菜单冒烟）。"
    )
if not filtered:
    raise AssertionError(
        f"排除 {excluded_text!r} 后菜单为空；请确认真实 fixture 同时包含安全菜品和至少一道待排除菜品。"
    )

original_ids = {item_id(item, "未筛选菜单") for item in original}
filtered_ids = {item_id(item, "过敏原筛选菜单") for item in filtered}
if not filtered_ids <= original_ids:
    raise AssertionError(
        f"筛选结果包含未筛选结果中不存在的 dishId：{sorted(filtered_ids - original_ids)}"
    )

excluded_labels = labels(excluded_text)
violations = []
for item in filtered:
    item_name = item.get("dishName") or f"dishId={item.get('dishId')}"
    if item.get("allergenInfoProvided") is not True:
        violations.append(f"{item_name} 未提供过敏原信息")
    if contains_excluded(item, excluded_labels):
        violations.append(f"{item_name} 声明含有排除项：{item.get('allergens')!r}")
if violations:
    raise AssertionError("筛选结果仍包含不应出现的菜单项：" + "；".join(violations))

removed_ids = original_ids - filtered_ids
if not removed_ids:
    raise AssertionError(
        f"排除 {excluded_text!r} 后结果与原菜单完全相同；请确认当日真实菜单包含对应过敏原菜品。"
    )

declared_original = [item for item in original if contains_excluded(item, excluded_labels)]
if not declared_original:
    raise AssertionError(
        f"未筛选菜单没有声明含 {excluded_text!r} 的菜品，无法证明服务端筛选实际生效。"
    )

print(
    "过敏原菜单接口真实冒烟通过："
    f"原菜单 {len(original)} 项，筛选后 {len(filtered)} 项，移除 {len(removed_ids)} 项；"
    f"排除项={excluded_text}，merchantId={merchant_id}。"
)
PY

if [[ "$KEEP_OUTPUT" -eq 1 ]]; then
  echo "未筛选菜单 JSON 已保存：$ORIGINAL_JSON"
  echo "过敏原筛选菜单 JSON 已保存：$FILTERED_JSON"
  echo "完整断言输出已保存：$ASSERTIONS_LOG"
fi
