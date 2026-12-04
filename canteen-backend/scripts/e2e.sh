#!/usr/bin/env bash
set -euo pipefail

# Full API lifecycle smoke against the local demo database and running Java services.
# Usage: MYSQL_PASSWORD=... bash scripts/e2e.sh [BASE_URL]
BASE_URL="${1:-http://localhost:8080}"
MYSQL_CONTAINER="${MYSQL_CONTAINER:-canteen-mysql}"
RUN_ID="$(date +%s%N)"
PASSWORD="Pre-${RUN_ID: -12}"
PHONE="139$(printf '%08d' "$((RUN_ID % 100000000))")"
USER_ID=""
USER_TOKEN=""
MERCHANT_TOKEN=""
READY_ORDER_ID=""
CANCEL_ORDER_ID=""
SELL_OUT_ORDER_ID=""
COMPLETED_ORDER_ID=""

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
  for order_id in "$READY_ORDER_ID" "$CANCEL_ORDER_ID" "$SELL_OUT_ORDER_ID"; do
    if [[ -n "$order_id" && -n "$USER_TOKEN" ]]; then
      api PUT "/api/order/orders/$order_id/cancel?reason=E2E%20cleanup" "$USER_TOKEN" >/dev/null 2>&1
    fi
  done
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

SELL_OUT_STOCK="$(python3 -c 'import json,sys; print(next(item["stockLeft"] for item in json.load(sys.stdin)["data"]["items"] if int(item["dishId"]) == 3))' <<<"$MENU")"
if (( SELL_OUT_STOCK > 100 )); then
  echo "Seeded dish 3 has more than 100 units; cannot sell it out within the order quantity limit." >&2
  exit 1
fi
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 3 "$SELL_OUT_STOCK")" "e2e-sellout-$RUN_ID"
assert_code 0
SELL_OUT_ORDER_ID="$(json_field "$LAST_RESPONSE" data.id)"
api POST /api/order/orders "$USER_TOKEN" "$(order_body "$PICKUP_WINDOW" 3 1)" "e2e-soldout-retry-$RUN_ID"
assert_code 20001
api GET "/api/order/orders/$SELL_OUT_ORDER_ID" "$USER_TOKEN"
assert_code 0
if [[ "$(json_field "$LAST_RESPONSE" data.status)" != "CREATED" ]]; then
  echo "A failed sell-out retry changed the existing order." >&2
  exit 1
fi
api GET "/api/order/orders/$COMPLETED_ORDER_ID" "$USER_TOKEN"
assert_code 0
if [[ "$(json_field "$LAST_RESPONSE" data.status)" != "COMPLETED" ]]; then
  echo "A stock sell-out changed the previously completed order." >&2
  exit 1
fi
api PUT "/api/order/orders/$SELL_OUT_ORDER_ID/cancel?reason=E2E%20cleanup" "$USER_TOKEN"
assert_code 0
SELL_OUT_ORDER_ID=""

echo "Placed, limited, substituted, queued, readied, and collected order #$READY_ORDER_ID ($PICKUP_CODE)."
echo "Merchant cancellation released its window; selling out dish 3 left existing orders intact."
