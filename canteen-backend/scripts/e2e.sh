#!/usr/bin/env bash
set -euo pipefail

# Full local API flow, including the kitchen role promotion in the disposable demo DB.
# Usage: MYSQL_PASSWORD=... bash scripts/e2e.sh [BASE_URL]
BASE_URL="${1:-http://localhost:8080}"
MYSQL_CONTAINER="${MYSQL_CONTAINER:-canteen-mysql}"
PASSWORD="Meal$(date +%s)"
RUN_ID="$(date +%s)"
PHONE="139$(printf '%08d' "$((RUN_ID % 100000000))")"

if [[ -z "${MYSQL_PASSWORD:-}" ]]; then
  echo "MYSQL_PASSWORD must match the local Compose database password" >&2
  exit 1
fi

json_field() {
  python3 -c 'import functools,json,sys; value=json.load(sys.stdin); print(functools.reduce(lambda current,key: current[key],sys.argv[1].split("."),value))' "$2" <<<"$1"
}

echo "===== Canteen preorder API E2E ====="
echo "Gateway: $BASE_URL"

REGISTER=$(curl -fsS -X POST "$BASE_URL/api/user/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"phone\":\"$PHONE\",\"password\":\"$PASSWORD\",\"nickname\":\"Preorder E2E\"}")
TOKEN=$(json_field "$REGISTER" 'data.accessToken')
USER_ID=$(json_field "$REGISTER" 'data.userId')

MENU=$(curl -fsS "$BASE_URL/api/menu/daily?merchantId=1" -H "Authorization: Bearer $TOKEN")
MENU_ITEMS=$(json_field "$MENU" 'data.items')
if [[ "$MENU_ITEMS" == "None" || "$MENU_ITEMS" == "[]" ]]; then
  echo "No C01 menu is published for today. Start with a fresh demo database or publish today's menu from the merchant page." >&2
  exit 1
fi

WINDOWS=$(curl -fsS "$BASE_URL/api/order/orders/pickup-windows?merchantId=1")
PICKUP_WINDOW=$(python3 -c 'import json,sys; slots=json.load(sys.stdin)["data"]["slots"]; print(next((slot["value"] for slot in slots if slot["remaining"] > 0), ""))' <<<"$WINDOWS")
if [[ -z "$PICKUP_WINDOW" ]]; then
  echo "No C01 pickup windows have remaining capacity today." >&2
  exit 1
fi

ORDER_BODY=$(python3 -c 'import json,sys; print(json.dumps({"merchantId":1,"pickupWindow":sys.argv[1],"items":[{"dishId":1,"quantity":2}]}))' "$PICKUP_WINDOW")
ORDER=$(curl -fsS -X POST "$BASE_URL/api/order/orders" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: preorder-e2e-$RUN_ID" \
  -H 'Content-Type: application/json' -d "$ORDER_BODY")
ORDER_ID=$(json_field "$ORDER" 'data.id')
TOTAL=$(json_field "$ORDER" 'data.totalCents')
echo "Placed order #$ORDER_ID for $((TOTAL / 100)).$((TOTAL % 100)) at $PICKUP_WINDOW"

curl -fsS -X PUT "$BASE_URL/api/order/orders/$ORDER_ID/pay" \
  -H "Authorization: Bearer $TOKEN" >/dev/null

if [[ ! "$USER_ID" =~ ^[0-9]+$ ]]; then
  echo "Registration response did not include a numeric user ID." >&2
  exit 1
fi
docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" mysql -uroot canteen_user \
  -e "UPDATE \`user\` SET role='merchant', merchant_id=1 WHERE id=$USER_ID;"

LOGIN=$(curl -fsS -X POST "$BASE_URL/api/user/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"phone\":\"$PHONE\",\"password\":\"$PASSWORD\",\"loginType\":\"password\"}")
KITCHEN_TOKEN=$(json_field "$LOGIN" 'data.accessToken')
curl -fsS -X PUT "$BASE_URL/api/order/orders/$ORDER_ID/accept" \
  -H "Authorization: Bearer $KITCHEN_TOKEN" >/dev/null
READY=$(curl -fsS -X PUT "$BASE_URL/api/order/orders/$ORDER_ID/ready" \
  -H "Authorization: Bearer $KITCHEN_TOKEN")
PICKUP_CODE=$(json_field "$READY" 'data.pickupCode')
echo "Kitchen marked order Ready. Pickup code: $PICKUP_CODE"

VERIFICATION=$(python3 -c 'import json,sys; print(json.dumps({"pickupCode":sys.argv[1],"counterId":"C01"}))' "$PICKUP_CODE")
curl -fsS -X POST "$BASE_URL/api/pickup/pickups/verify" \
  -H "Authorization: Bearer $KITCHEN_TOKEN" \
  -H 'Content-Type: application/json' -d "$VERIFICATION" >/dev/null
FINAL=$(curl -fsS "$BASE_URL/api/order/orders/$ORDER_ID" \
  -H "Authorization: Bearer $KITCHEN_TOKEN")
STATUS=$(json_field "$FINAL" 'data.status')
if [[ "$STATUS" != "COMPLETED" ]]; then
  echo "Expected customer-visible status COMPLETED, got $STATUS" >&2
  exit 1
fi

echo "Collected order #$ORDER_ID with $PICKUP_CODE; customer status: $STATUS"
