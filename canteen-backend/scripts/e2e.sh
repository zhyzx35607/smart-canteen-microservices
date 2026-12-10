#!/usr/bin/env bash
set -euo pipefail

# Full API lifecycle smoke against the local demo database and running Java services.
# Usage: MYSQL_PASSWORD=... bash scripts/e2e.sh [BASE_URL]
BASE_URL="${1:-http://localhost:8080}"
MYSQL_CONTAINER="${MYSQL_CONTAINER:-canteen-mysql}"
RUN_ID="$(date +%s%N)"
PASSWORD="Pre-${RUN_ID: -12}"
PHONE="139$(printf '%08d' "$((RUN_ID % 100000000))")"
OTHER_PHONE="138$(printf '%08d' "$((RUN_ID % 100000000))")"
USER_ID=""
USER_TOKEN=""
OTHER_TOKEN=""
MERCHANT_TOKEN=""
READY_ORDER_ID=""
CANCEL_ORDER_ID=""
COMPLETED_ORDER_ID=""
INVENTORY_SMOKE_ORDER_ID=""
INVENTORY_SMOKE_STOCK=""
REVIEW_ORDER_ID=""
REVIEW_ITEM_ID=""
REVIEW_CREATED=0

if [[ -z "${MYSQL_PASSWORD:-}" ]]; then
  echo "MYSQL_PASSWORD must match the local Compose database password" >&2
  exit 1
fi

json_field() {
  python3 -c 'import functools,json,sys; value=json.load(sys.stdin); print(functools.reduce(lambda current,key: current[key],sys.argv[1].split("."),value))' "$2" <<<"$1"
}

api() {
  local method="$1" path="$2" token="${3:-}" body="${4:-}" key="${5:-}"
  local response_with_status
  local args=(-sS -X "$method" -H 'Accept: application/json')
  [[ -n "$token" ]] && args+=(-H "Authorization: Bearer $token")
  [[ -n "$key" ]] && args+=(-H "Idempotency-Key: $key")
  if [[ -n "$body" ]]; then
    args+=(-H 'Content-Type: application/json' --data "$body")
  fi
  response_with_status="$(curl -w $'\n%{http_code}' "${args[@]}" "$BASE_URL$path")"
  LAST_HTTP_CODE="${response_with_status##*$'\n'}"
  LAST_RESPONSE="${response_with_status%$'\n'*}"
}

assert_code() {
  local expected="$1" actual
  actual="$(json_field "$LAST_RESPONSE" code)"
  if [[ "$actual" != "$expected" ]]; then
    echo "Expected API code $expected, got $actual: $LAST_RESPONSE" >&2
    return 1
  fi
}

order_body() {
  python3 -c 'import json,sys; print(json.dumps({"merchantId":1,"pickupWindow":sys.argv[1],"items":[{"dishId":int(sys.argv[2]),"quantity":int(sys.argv[3])}]}))' "$1" "$2" "$3"
}

cleanup() {
  set +e
  for order_id in "$READY_ORDER_ID" "$CANCEL_ORDER_ID" "$INVENTORY_SMOKE_ORDER_ID"; do
    if [[ -n "$order_id" && -n "$USER_TOKEN" ]]; then
      api PUT "/api/order/orders/$order_id/cancel?reason=E2E%20cleanup" "$USER_TOKEN" >/dev/null 2>&1
    fi
  done
  if [[ "$REVIEW_CREATED" == "1" && -n "$REVIEW_ORDER_ID" && -n "$REVIEW_ITEM_ID" && -n "$USER_TOKEN" ]]; then
    api DELETE "/api/order/reviews/orders/$REVIEW_ORDER_ID/items/$REVIEW_ITEM_ID" "$USER_TOKEN" >/dev/null 2>&1
  fi
  if [[ -n "$INVENTORY_SMOKE_STOCK" && -n "$MERCHANT_TOKEN" ]]; then
    api PUT /api/menu/inventory/3/quantity "$MERCHANT_TOKEN" \
      "{\"stockLeft\":$INVENTORY_SMOKE_STOCK,\"reason\":\"E2E cleanup\"}" >/dev/null 2>&1
    api PUT /api/menu/inventory/3/sold-out "$MERCHANT_TOKEN" \
      '{"soldOut":false,"reason":"E2E cleanup"}' >/dev/null 2>&1
  fi
}
trap cleanup EXIT

echo "===== Canteen preorder API E2E ====="
echo "Gateway: $BASE_URL"

REGISTER="$(curl -fsS -X POST "$BASE_URL/api/user/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"phone\":\"$PHONE\",\"password\":\"$PASSWORD\",\"nickname\":\"Preorder E2E\"}")"
USER_TOKEN="$(json_field "$REGISTER" data.accessToken)"
USER_ID="$(json_field "$REGISTER" data.userId)"
if [[ ! "$USER_ID" =~ ^[0-9]+$ ]]; then
  echo "Registration response did not include a numeric user ID." >&2
  exit 1
fi

MENU="$(curl -fsS "$BASE_URL/api/menu/daily?merchantId=1" -H "Authorization: Bearer $USER_TOKEN")"
WINDOWS="$(curl -fsS "$BASE_URL/api/order/orders/pickup-windows?merchantId=1")"
PICKUP_WINDOW="$(python3 -c 'import json,sys; slots=json.load(sys.stdin)["data"]["slots"]; print(next((slot["value"] for slot in slots if slot["remaining"] >= 3), ""))' <<<"$WINDOWS")"
if [[ -z "$PICKUP_WINDOW" ]]; then
  echo "No C01 pickup window has at least three open reservations; use a fresh local demo database." >&2
  exit 1
fi
for dish_id in 1 2 3; do
  MENU_STOCK="$(python3 -c 'import json,sys; items=json.load(sys.stdin)["data"]["items"]; print(next((item["stockLeft"] for item in items if int(item["dishId"]) == int(sys.argv[1])), -1))' "$dish_id" <<<"$MENU")"
  if [[ "$MENU_STOCK" -lt 1 ]]; then
    echo "Seeded C01 dish $dish_id has no stock; use a fresh local demo database." >&2
    exit 1
  fi
done

# The request validator caps an item at 100; the menu stock is independently enforced.
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 1 101)" "e2e-limit-$RUN_ID"
if [[ "$LAST_HTTP_CODE" != "400" || "$(json_field "$LAST_RESPONSE" code)" != "-1" ]]; then
  echo "The API did not enforce the per-item quantity limit: $LAST_RESPONSE" >&2
  exit 1
fi
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 3 31)" "e2e-stock-limit-$RUN_ID"
assert_code 20001

BEFORE_REMAINING="$(python3 -c 'import json,sys; print(next(slot["remaining"] for slot in json.load(sys.stdin)["data"]["slots"] if slot["value"] == sys.argv[1]))' "$PICKUP_WINDOW" <<<"$WINDOWS")"
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 1 2)" "e2e-ready-$RUN_ID"
assert_code 0
READY_ORDER_ID="$(json_field "$LAST_RESPONSE" data.id)"
if [[ "$(json_field "$LAST_RESPONSE" data.pickupWindow)" != "$PICKUP_WINDOW" ]]; then
  echo "The created order did not retain the selected pickup window." >&2
  exit 1
fi
AFTER_REMAINING="$(curl -fsS "$BASE_URL/api/order/orders/pickup-windows?merchantId=1" | python3 -c 'import json,sys; print(next(slot["remaining"] for slot in json.load(sys.stdin)["data"]["slots"] if slot["value"] == sys.argv[1]))' "$PICKUP_WINDOW")"
if (( AFTER_REMAINING != BEFORE_REMAINING - 1 )); then
  echo "Pickup reservation did not consume exactly one window place." >&2
  exit 1
fi

api PUT "/api/order/orders/$READY_ORDER_ID/pay" "$USER_TOKEN"
assert_code 0
docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" mysql -uroot canteen_user \
  -e "UPDATE \`user\` SET role='merchant', merchant_id=1 WHERE id=$USER_ID;"
MERCHANT_LOGIN="$(curl -fsS -X POST "$BASE_URL/api/user/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"phone\":\"$PHONE\",\"password\":\"$PASSWORD\",\"loginType\":\"password\"}")"
MERCHANT_TOKEN="$(json_field "$MERCHANT_LOGIN" data.accessToken)"

api PUT "/api/order/orders/$READY_ORDER_ID/accept" "$MERCHANT_TOKEN"
assert_code 0
api GET "/api/order/orders?page=1&size=100&merchantId=1" "$MERCHANT_TOKEN"
assert_code 0
if ! python3 -c 'import json,sys; rows=json.load(sys.stdin)["data"]["records"]; assert any(str(row["id"]) == sys.argv[1] and row["status"] == "PREPARING" for row in rows)' "$READY_ORDER_ID" <<<"$LAST_RESPONSE"; then
  echo "The merchant queue did not show the paid order as preparing." >&2
  exit 1
fi

api PUT "/api/order/orders/$READY_ORDER_ID/substitute" "$MERCHANT_TOKEN" \
  '{"dishId":1,"substituteDishId":2}'
assert_code 0
if [[ "$(python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["items"][0]["dishId"])' <<<"$LAST_RESPONSE")" != "2" ]]; then
  echo "The merchant substitution was not reflected in the order items." >&2
  exit 1
fi
api PUT "/api/order/orders/$READY_ORDER_ID/ready" "$MERCHANT_TOKEN"
assert_code 0
COMPLETED_ORDER_ID="$READY_ORDER_ID"
PICKUP_CODE="$(json_field "$LAST_RESPONSE" data.pickupCode)"
if [[ "$PICKUP_CODE" != C01* ]]; then
  echo "Ready transition did not return a C01 pickup code." >&2
  exit 1
fi
QUEUE="$(curl -fsS "$BASE_URL/api/pickup/queues/C01" -H "Authorization: Bearer $MERCHANT_TOKEN")"
if ! python3 -c 'import json,sys; data=json.load(sys.stdin)["data"]; assert any(str(entry["orderId"]) == sys.argv[1] and entry["pickupCode"] == sys.argv[2] for entry in data["waitingList"])' "$READY_ORDER_ID" "$PICKUP_CODE" <<<"$QUEUE"; then
  echo "The ready order was not visible in the pickup queue." >&2
  exit 1
fi
VERIFY_BODY="$(python3 -c 'import json,sys; print(json.dumps({"pickupCode":sys.argv[1],"counterId":"C01"}))' "$PICKUP_CODE")"
api POST /api/pickup/pickups/verify "$MERCHANT_TOKEN" "$VERIFY_BODY"
assert_code 0
api GET "/api/order/orders/$READY_ORDER_ID" "$USER_TOKEN"
assert_code 0
if [[ "$(json_field "$LAST_RESPONSE" data.status)" != "COMPLETED" ]]; then
  echo "Pickup verification did not complete the customer order." >&2
  exit 1
fi

COMPLETED_ITEM="$(python3 -c 'import json,sys; item=json.load(sys.stdin)["data"]["items"][0]; print(str(item["id"])+" "+str(item["dishId"]))' <<<"$LAST_RESPONSE")"
read -r REVIEW_ITEM_ID REVIEW_DISH_ID <<<"$COMPLETED_ITEM"
REVIEW_ORDER_ID="$READY_ORDER_ID"

OTHER_PASSWORD="$PASSWORD"
OTHER_REGISTER="$(curl -fsS -X POST "$BASE_URL/api/user/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"phone\":\"$OTHER_PHONE\",\"password\":\"$OTHER_PASSWORD\",\"nickname\":\"评价查看用户\"}")"
OTHER_TOKEN="$(json_field "$OTHER_REGISTER" data.accessToken)"

api GET "/api/order/reviews/dishes/$REVIEW_DISH_ID?page=1&pageSize=5" "$OTHER_TOKEN"
assert_code 0
REVIEW_BASELINE="$(python3 -c 'import json,sys; data=json.load(sys.stdin)["data"]; print(data["reviewCount"], data["averageRating"])' <<<"$LAST_RESPONSE")"
read -r REVIEW_BASELINE_COUNT REVIEW_BASELINE_AVERAGE <<<"$REVIEW_BASELINE"

REVIEW_CREATED=1
api POST "/api/order/reviews/orders/$REVIEW_ORDER_ID/items/$REVIEW_ITEM_ID" "$USER_TOKEN" \
  '{"rating":5,"content":"份量适中，味道不错。"}'
assert_code 0

api GET "/api/order/reviews/dishes/$REVIEW_DISH_ID?page=1&pageSize=5" "$USER_TOKEN"
assert_code 0
if ! python3 -c 'import json,sys; data=json.load(sys.stdin)["data"]; review=data["currentUserReview"]; assert review is not None and review["rating"] == 5 and review["content"] == "份量适中，味道不错。"' <<<"$LAST_RESPONSE"; then
  echo "评价人无法查看本人可编辑的评价。" >&2
  exit 1
fi

api GET "/api/order/reviews/dishes/$REVIEW_DISH_ID?page=1&pageSize=5" "$OTHER_TOKEN"
assert_code 0
if ! python3 -c 'import json,math,sys; data=json.load(sys.stdin)["data"]; count=int(sys.argv[1]); average=float(sys.argv[2]); expected=(average*count+5)/(count+1); assert data["reviewCount"] == count+1 and abs(float(data["averageRating"])-expected) <= 0.06 and data["currentUserReview"] is None' "$REVIEW_BASELINE_COUNT" "$REVIEW_BASELINE_AVERAGE" <<<"$LAST_RESPONSE"; then
  echo "另一用户未看到新评分汇总，或错误显示了本人编辑入口。" >&2
  exit 1
fi

api PUT "/api/order/reviews/orders/$REVIEW_ORDER_ID/items/$REVIEW_ITEM_ID" "$USER_TOKEN" \
  '{"rating":4,"content":"口感不错，味道清淡。"}'
assert_code 0
api GET "/api/order/reviews/dishes/$REVIEW_DISH_ID?page=1&pageSize=5" "$OTHER_TOKEN"
assert_code 0
if ! python3 -c 'import json,sys; data=json.load(sys.stdin)["data"]; count=int(sys.argv[1]); average=float(sys.argv[2]); expected=(average*count+4)/(count+1); assert data["reviewCount"] == count+1 and abs(float(data["averageRating"])-expected) <= 0.06 and data["currentUserReview"] is None' "$REVIEW_BASELINE_COUNT" "$REVIEW_BASELINE_AVERAGE" <<<"$LAST_RESPONSE"; then
  echo "修改评价后，公开评分汇总未同步更新。" >&2
  exit 1
fi

api DELETE "/api/order/reviews/orders/$REVIEW_ORDER_ID/items/$REVIEW_ITEM_ID" "$USER_TOKEN"
assert_code 0
api GET "/api/order/reviews/dishes/$REVIEW_DISH_ID?page=1&pageSize=5" "$OTHER_TOKEN"
assert_code 0
if ! python3 -c 'import json,math,sys; data=json.load(sys.stdin)["data"]; assert data["reviewCount"] == int(sys.argv[1]) and math.isclose(float(data["averageRating"]), float(sys.argv[2]), abs_tol=0.06) and data["currentUserReview"] is None' "$REVIEW_BASELINE_COUNT" "$REVIEW_BASELINE_AVERAGE" <<<"$LAST_RESPONSE"; then
  echo "删除评价后，菜品评分汇总未恢复。" >&2
  exit 1
fi
REVIEW_CREATED=0

api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 1 1)" "e2e-cancel-$RUN_ID"
assert_code 0
CANCEL_ORDER_ID="$(json_field "$LAST_RESPONSE" data.id)"
api PUT "/api/order/orders/$CANCEL_ORDER_ID/pay" "$USER_TOKEN"
assert_code 0
api PUT "/api/order/orders/$CANCEL_ORDER_ID/cancel?reason=Merchant%20stockout" "$MERCHANT_TOKEN"
assert_code 0
if [[ "$(json_field "$LAST_RESPONSE" data.status)" != "CANCELLED" ]]; then
  echo "Merchant cancellation did not close the order." >&2
  exit 1
fi
CANCEL_ORDER_ID=""
AFTER_CANCEL_REMAINING="$(curl -fsS "$BASE_URL/api/order/orders/pickup-windows?merchantId=1" | python3 -c 'import json,sys; print(next(slot["remaining"] for slot in json.load(sys.stdin)["data"]["slots"] if slot["value"] == sys.argv[1]))' "$PICKUP_WINDOW")"
if (( AFTER_CANCEL_REMAINING != AFTER_REMAINING )); then
  echo "Merchant cancellation did not release the pickup-window reservation." >&2
  exit 1
fi

INVENTORY_SMOKE_STOCK="$(curl -fsS "$BASE_URL/api/menu/inventory/3" -H "Authorization: Bearer $MERCHANT_TOKEN" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["stockLeft"])')"
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 3 1)" "e2e-inventory-before-$RUN_ID"
assert_code 0
INVENTORY_SMOKE_ORDER_ID="$(json_field "$LAST_RESPONSE" data.id)"
api PUT /api/menu/inventory/3/sold-out "$MERCHANT_TOKEN" \
  '{"soldOut":true,"reason":"E2E service stockout"}'
assert_code 0
api GET /api/menu/inventory/3/history "$MERCHANT_TOKEN"
assert_code 0
if ! python3 -c 'import json,sys; data=json.load(sys.stdin)["data"]; row=next(row for row in data["records"] if row["reason"] == "E2E service stockout"); assert str(row["operatorId"]) == sys.argv[1] and row["stockLeft"] == 0 and (row.get("createdAt") or row.get("timestamp"))' "$USER_ID" <<<"$LAST_RESPONSE"; then
  echo "The inventory history did not record the operator, timestamp, reason, and remaining stock." >&2
  exit 1
fi
api GET /api/menu/daily?merchantId=1 "$USER_TOKEN"
assert_code 0
if ! python3 -c 'import json,sys; item=next(item for item in json.load(sys.stdin)["data"]["items"] if int(item["dishId"]) == 3); assert item["stockLeft"] == 0 and item["available"] is False' <<<"$LAST_RESPONSE"; then
  echo "The customer menu did not reflect the merchant sold-out adjustment." >&2
  exit 1
fi
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 3 1)" "e2e-soldout-retry-$RUN_ID"
if [[ "$(json_field "$LAST_RESPONSE" code)" == "0" ]]; then
  echo "A new order was accepted after the merchant marked dish 3 sold out." >&2
  exit 1
fi
api GET "/api/order/orders/$INVENTORY_SMOKE_ORDER_ID" "$USER_TOKEN"
assert_code 0
if [[ "$(json_field "$LAST_RESPONSE" data.status)" != "CREATED" ]]; then
  echo "The sold-out adjustment changed an order created before the adjustment." >&2
  exit 1
fi
api GET "/api/order/orders/$COMPLETED_ORDER_ID" "$USER_TOKEN"
assert_code 0
if [[ "$(json_field "$LAST_RESPONSE" data.status)" != "COMPLETED" ]]; then
  echo "The inventory adjustment changed a previously completed order." >&2
  exit 1
fi
api PUT "/api/order/orders/$INVENTORY_SMOKE_ORDER_ID/cancel?reason=E2E%20cleanup" "$USER_TOKEN"
assert_code 0
INVENTORY_SMOKE_ORDER_ID=""
api PUT /api/menu/inventory/3/quantity "$MERCHANT_TOKEN" \
  "{\"stockLeft\":$INVENTORY_SMOKE_STOCK,\"reason\":\"E2E cleanup\"}"
assert_code 0
api PUT /api/menu/inventory/3/sold-out "$MERCHANT_TOKEN" \
  '{"soldOut":false,"reason":"E2E cleanup"}'
assert_code 0
INVENTORY_SMOKE_STOCK=""

echo "Placed, limited, substituted, queued, readied, and collected order #$READY_ORDER_ID ($PICKUP_CODE)."
echo "已创建、修改并删除菜品 $REVIEW_DISH_ID 的评价，另一用户的评分汇总校验通过。"
echo "A merchant sold-out adjustment refreshed the customer menu, rejected a new order, and preserved earlier orders."
