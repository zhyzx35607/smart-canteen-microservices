#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_PID=""
SERVICE_LOG=""

for command in curl docker java mvn openssl python3; do
  if ! command -v "$command" >/dev/null 2>&1; then
    printf '缺少运行依赖：%s\n' "$command" >&2
    exit 1
  fi
done
if ! docker compose version >/dev/null 2>&1; then
  echo '需要 Docker Compose v2。' >&2
  exit 1
fi

image_exists() {
  docker image inspect "$1" >/dev/null 2>&1
}

local_image_id() {
  docker image ls --no-trunc --format '{{.ID}}' "$1" | head -1
}

resolve_image() {
  local override="$1" preferred="$2" fallback_repository="${3:-}" fallback
  if [[ -n "$override" ]]; then
    printf '%s' "$override"
    return
  fi
  if image_exists "$preferred"; then
    printf '%s' "$preferred"
    return
  fi
  if [[ -n "$fallback_repository" ]]; then
    fallback="$(local_image_id "$fallback_repository")"
    if [[ -n "$fallback" ]]; then
      printf '%s' "$fallback"
      return
    fi
  fi
  printf '%s' "$preferred"
}

RUN_ID="$(date +%s)-$$"
PROJECT="canteen-budget-menu-smoke-${RUN_ID}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/canteen-budget-menu-smoke.XXXXXX")"
COMPOSE_FILE="$RUN_DIR/compose.yaml"
MYSQL_PASSWORD="${CANTEEN_BUDGET_MYSQL_PASSWORD:-$(openssl rand -hex 24)}"
JWT_SECRET="${CANTEEN_BUDGET_JWT_SECRET:-$(openssl rand -base64 48 | tr -d '\n')}"
INTERNAL_TOKEN="${CANTEEN_BUDGET_INTERNAL_TOKEN:-$(openssl rand -hex 32)}"
MAVEN_REPO="${CANTEEN_BUDGET_MAVEN_REPO:-$RUN_DIR/maven-repo}"
MYSQL_IMAGE="$(resolve_image "${CANTEEN_BUDGET_MYSQL_IMAGE:-}" mysql:8.0 mariadb)"
REDIS_IMAGE="$(resolve_image "${CANTEEN_BUDGET_REDIS_IMAGE:-}" redis:7-alpine public.ecr.aws/docker/library/redis)"

free_port() {
  python3 -c 'import socket; sock=socket.socket(); sock.bind(("127.0.0.1",0)); print(sock.getsockname()[1]); sock.close()'
}

MYSQL_PORT="$(free_port)"
REDIS_PORT="$(free_port)"
MENU_PORT="$(free_port)"
MYSQL_CONTAINER="${PROJECT}-mysql"
REDIS_CONTAINER="${PROJECT}-redis"
MENU_URL="http://127.0.0.1:$MENU_PORT"

cat > "$COMPOSE_FILE" <<EOF
services:
  mysql:
    image: ${MYSQL_IMAGE}
    container_name: ${MYSQL_CONTAINER}
    environment:
      MYSQL_ROOT_PASSWORD: ${MYSQL_PASSWORD}
      MYSQL_CHARSET: utf8mb4
      MYSQL_COLLATION: utf8mb4_unicode_ci
    mem_limit: 512m
    ports:
      - "127.0.0.1:${MYSQL_PORT}:3306"
    volumes:
      - mysql-data:/var/lib/mysql
      - "${ROOT}/canteen-backend/scripts/init-db.sql:/docker-entrypoint-initdb.d/init.sql:ro"
    command: --default-time-zone=+08:00 --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci --innodb-buffer-pool-size=192M --performance-schema=OFF
    healthcheck:
      test: ["CMD-SHELL", "if command -v mysqladmin >/dev/null 2>&1; then mysqladmin ping -h localhost -p\$\$MYSQL_ROOT_PASSWORD --silent; else mariadb-admin ping -h localhost -p\$\$MYSQL_ROOT_PASSWORD --silent; fi"]
      interval: 3s
      timeout: 3s
      retries: 60
  redis:
    image: ${REDIS_IMAGE}
    container_name: ${REDIS_CONTAINER}
    mem_limit: 128m
    ports:
      - "127.0.0.1:${REDIS_PORT}:6379"
    command: ["redis-server", "--maxmemory", "96mb", "--maxmemory-policy", "allkeys-lru"]
volumes:
  mysql-data:
EOF

cleanup() {
  local status=$? teardown_status=0
  trap - EXIT INT TERM
  if [[ "$status" != 0 ]]; then
    [[ -n "$SERVICE_LOG" && -f "$SERVICE_LOG" ]] && tail -80 "$SERVICE_LOG" >&2 || true
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" logs --tail 40 mysql redis >&2 || true
  fi
  if [[ -n "$SERVICE_PID" ]]; then
    kill "$SERVICE_PID" 2>/dev/null || true
    wait "$SERVICE_PID" 2>/dev/null || true
  fi
  if docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down -v --remove-orphans >/dev/null; then
    rm -rf "$RUN_DIR"
  else
    teardown_status=$?
    printf 'Compose 清理失败，临时配置已保留：%s\n' "$COMPOSE_FILE" >&2
    printf '可重试：docker compose -p %q -f %q down -v --remove-orphans\n' "$PROJECT" "$COMPOSE_FILE" >&2
    if [[ "$status" == 0 ]]; then
      status="$teardown_status"
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$RUN_DIR/java-tmp" "$RUN_DIR/sentinel-logs"

wait_for_url() {
  local url="$1" label="$2" logfile="$3" max_attempts="${4:-120}" attempt
  for attempt in $(seq 1 "$max_attempts"); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      printf '%s 已就绪\n' "$label"
      return 0
    fi
    if [[ -n "$SERVICE_PID" ]] && ! kill -0 "$SERVICE_PID" 2>/dev/null; then
      tail -80 "$logfile" >&2 || true
      printf '%s 进程已退出，无法继续冒烟。\n' "$label" >&2
      return 1
    fi
    sleep 2
  done
  tail -80 "$logfile" >&2 || true
  printf '等待 %s 就绪超时：%s\n' "$label" "$url" >&2
  return 1
}

start_menu_service() {
  local fixed_at="$1" logfile="$2"
  SERVICE_LOG="$logfile"
  env \
    SERVER_ADDRESS=127.0.0.1 \
    SERVER_PORT="$MENU_PORT" \
    SPRING_PROFILES_ACTIVE=smoke \
    MYSQL_HOST=127.0.0.1 MYSQL_PORT="$MYSQL_PORT" MYSQL_USER=root MYSQL_PASSWORD="$MYSQL_PASSWORD" \
    REDIS_HOST=127.0.0.1 REDIS_PORT="$REDIS_PORT" \
    JWT_SECRET="$JWT_SECRET" INTERNAL_TOKEN="$INTERNAL_TOKEN" \
    SPRING_CLOUD_NACOS_CONFIG_ENABLED=false \
    SPRING_CLOUD_NACOS_DISCOVERY_ENABLED=false \
    SPRING_CLOUD_NACOS_CONFIG_IMPORT_CHECK_ENABLED=false \
    java -Xms64m -Xmx256m -Djava.io.tmpdir="$RUN_DIR/java-tmp" \
      -Dcsp.sentinel.log.dir="$RUN_DIR/sentinel-logs" -jar "$MENU_JAR" \
      --canteen.clock.fixed-at="$fixed_at" >"$logfile" 2>&1 &
  SERVICE_PID="$!"
  wait_for_url "$MENU_URL/actuator/health" '菜单服务' "$logfile" 360
  printf '菜单服务启动日志摘要：\n' >&2
  grep -E 'Tomcat (initialized|started)|Started ' "$logfile" | tail -n 8 >&2 || true
}

cat > "$RUN_DIR/assert_availability.py" <<'PY'
import json
import sys

mode, expected_merchant, expected_date, expected_from, expected_until = sys.argv[1:6]
body = json.load(sys.stdin)

assert body.get("code") == 0, body
data = body.get("data")
assert data, body
assert int(data["merchantId"]) == int(expected_merchant), data
assert data["date"] == expected_date, data
assert data["from"] == expected_from, data
assert data["until"] == expected_until, data
items = {int(item["dishId"]): item for item in data["items"]}

if mode == "empty":
    assert not items, items
elif mode == "exact":
    expected_file = sys.argv[6]
    with open(expected_file, encoding="utf-8") as stream:
        expected = {int(key): value for key, value in json.load(stream).items()}
    assert set(items) == set(expected), {"expected": expected, "actual": items}
    for dish_id, expected_item in expected.items():
        for key, value in expected_item.items():
            assert items[dish_id].get(key) == value, {
                "dishId": dish_id,
                "expected": expected_item,
                "actual": items[dish_id],
            }
else:
    raise AssertionError(f"unknown assertion mode: {mode}")
PY

cat > "$RUN_DIR/assert_daily.py" <<'PY'
import json
import sys

expected_date, expected_ids, expected_available_ids = sys.argv[1:4]
body = json.load(sys.stdin)

assert body.get("code") == 0, body
data = body.get("data")
assert data, body
assert int(data["merchantId"]) == 1, data
assert data["bizDate"] == expected_date, data
items = {int(item["dishId"]): item for item in data.get("items", [])}
expected = {int(value) for value in expected_ids.split(",") if value}
assert set(items) == expected, {"expected": expected, "actual": items}

available = {int(value) for value in expected_available_ids.split(",") if value}
for dish_id in available:
    assert items[dish_id].get("available") is True, items[dish_id]
PY

cat > "$RUN_DIR/expected_full.json" <<'JSON'
{
  "101": {"name": "budget-normal", "priceCents": 800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "102": {"name": "budget-low", "priceCents": 1200, "stockLeft": 3, "status": "LOW_STOCK", "available": true},
  "103": {"name": "budget-over", "priceCents": 1800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "104": {"name": "budget-sold-out", "priceCents": 1000, "stockLeft": 0, "status": "SOLD_OUT", "available": false},
  "105": {"name": "budget-delisted", "priceCents": 1100, "stockLeft": 30, "status": "UNAVAILABLE", "available": false},
  "999999": {"name": "", "priceCents": 0, "stockLeft": 30, "status": "UNAVAILABLE", "available": false}
}
JSON

cat > "$RUN_DIR/expected_inner.json" <<'JSON'
{
  "101": {"name": "budget-normal", "priceCents": 800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "102": {"name": "budget-low", "priceCents": 1200, "stockLeft": 3, "status": "LOW_STOCK", "available": true},
  "103": {"name": "budget-over", "priceCents": 1800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "104": {"name": "budget-sold-out", "priceCents": 1000, "stockLeft": 0, "status": "SOLD_OUT", "available": false},
  "105": {"name": "budget-delisted", "priceCents": 1100, "stockLeft": 30, "status": "UNAVAILABLE", "available": false},
  "106": {"name": "budget-narrow", "priceCents": 900, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "999999": {"name": "", "priceCents": 0, "stockLeft": 30, "status": "UNAVAILABLE", "available": false}
}
JSON

cat > "$RUN_DIR/expected_budget.json" <<'JSON'
{
  "101": {"name": "budget-normal", "priceCents": 800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "102": {"name": "budget-low", "priceCents": 1200, "stockLeft": 3, "status": "LOW_STOCK", "available": true}
}
JSON

cat > "$RUN_DIR/expected_next_date.json" <<'JSON'
{
  "107": {"name": "budget-next-date", "priceCents": 700, "stockLeft": 30, "status": "AVAILABLE", "available": true}
}
JSON

request_availability() {
  local merchant_id="$1" date="$2" from="$3" until="$4" max_price="${5:-}"
  local query_text="merchantId=$merchant_id&date=$date&from=$from&until=$until"
  local -a query=(
    --data-urlencode "merchantId=$merchant_id"
    --data-urlencode "date=$date"
    --data-urlencode "from=$from"
    --data-urlencode "until=$until"
  )
  if [[ -n "$max_price" ]]; then
    query+=(--data-urlencode "maxPriceCents=$max_price")
  fi
  if [[ -n "$max_price" ]]; then
    query_text+="&maxPriceCents=$max_price"
  fi
  local response
  response="$(curl -fsS -G "$MENU_URL/daily/availability" "${query[@]}")"
  printf '[真实请求] GET /daily/availability?%s\n' "$query_text" >&2
  printf '[真实响应] %s\n' "$response" >&2
  printf '%s\n' "$response"
}

request_daily() {
  local max_price="${1:-}"
  local query_text='merchantId=1'
  local -a query=(--data-urlencode 'merchantId=1')
  if [[ -n "$max_price" ]]; then
    query+=(--data-urlencode "maxPriceCents=$max_price")
    query_text+="&maxPriceCents=$max_price"
  fi
  local response
  response="$(curl -fsS -G "$MENU_URL/daily" "${query[@]}")"
  printf '[真实请求] GET /daily?%s\n' "$query_text" >&2
  printf '[真实响应] %s\n' "$response" >&2
  printf '%s\n' "$response"
}

assert_daily() {
  local expected_date="$1" expected_ids="$2" expected_available_ids="$3" max_price="${4:-}"
  request_daily "$max_price" \
    | python3 "$RUN_DIR/assert_daily.py" "$expected_date" "$expected_ids" "$expected_available_ids"
}

assert_availability() {
  local mode="$1" merchant_id="$2" date="$3" from="$4" until="$5"
  local max_price="" expected_file=""
  shift 5
  case "$mode" in
    exact)
      if [[ "$#" == 1 ]]; then
        expected_file="$1"
      elif [[ "$#" == 2 ]]; then
        max_price="$1"
        expected_file="$2"
      else
        echo 'exact 断言需要 fixture，或预算和 fixture。' >&2
        return 2
      fi
      ;;
    empty)
      if [[ "$#" == 1 ]]; then
        max_price="$1"
      elif [[ "$#" != 0 ]]; then
        echo 'empty 断言只接受可选预算。' >&2
        return 2
      fi
      ;;
    *)
      echo "未知断言模式：$mode" >&2
      return 2
      ;;
  esac

  local -a assertion=(python3 "$RUN_DIR/assert_availability.py" "$mode" "$merchant_id" "$date" "$from" "$until")
  if [[ "$mode" == exact ]]; then
    assertion+=("$expected_file")
  fi
  request_availability "$merchant_id" "$date" "$from" "$until" "$max_price" \
    | "${assertion[@]}"
}

echo '正在启动隔离的 MySQL、Redis 和真实菜单服务。'
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d mysql redis

MYSQL_CLIENT=mysql
if ! docker exec "$MYSQL_CONTAINER" sh -c "command -v $MYSQL_CLIENT" >/dev/null 2>&1; then
  MYSQL_CLIENT=mariadb
fi
if ! docker exec "$MYSQL_CONTAINER" sh -c "command -v $MYSQL_CLIENT" >/dev/null 2>&1; then
  echo 'MySQL 容器缺少 mysql 或 mariadb 客户端。' >&2
  exit 1
fi

for attempt in $(seq 1 120); do
  merchant_count="$(docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot -N -B -e \
    'SELECT COUNT(*) FROM canteen_menu.merchant WHERE id=1;' 2>/dev/null || true)"
  if [[ "$merchant_count" == 1 ]]; then
    break
  fi
  if [[ "$attempt" == 120 ]]; then
    docker logs --tail 80 "$MYSQL_CONTAINER" >&2 || true
    echo '等待演示商户和 MySQL 初始化失败。' >&2
    exit 1
  fi
  sleep 2
done

SEED_ROW="$(docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot -N -B -e \
  "SELECT CONCAT_WS('|', DATE_FORMAT(biz_date, '%Y-%m-%d'), TIME_FORMAT(sell_start, '%H:%i:%s'), TIME_FORMAT(sell_end, '%H:%i:%s')) FROM canteen_menu.daily_menu WHERE merchant_id=1 ORDER BY biz_date DESC LIMIT 1;")"
if [[ -z "$SEED_ROW" ]]; then
  echo '等待 MySQL 初始化演示菜单失败。' >&2
  docker logs --tail 80 "$MYSQL_CONTAINER" >&2 || true
  exit 1
fi
IFS='|' read -r MENU_DATE SELL_START SELL_END <<< "$SEED_ROW"
read -r NEXT_DATE INNER_FROM INNER_UNTIL BEFORE_NARROW_UNTIL < <(python3 - "$MENU_DATE" "$SELL_START" "$SELL_END" <<'PY'
from datetime import date, datetime, time, timedelta
import sys

menu_date = date.fromisoformat(sys.argv[1])
start = datetime.combine(menu_date, time.fromisoformat(sys.argv[2]))
end = datetime.combine(menu_date, time.fromisoformat(sys.argv[3]))
duration = end - start
assert duration > timedelta(minutes=30), (start, end)
inner_from = start + timedelta(minutes=15)
inner_until = end - timedelta(minutes=15)
before_narrow_until = inner_from - timedelta(seconds=1)
print((menu_date + timedelta(days=1)).isoformat(), inner_from.strftime('%H:%M:%S'),
      inner_until.strftime('%H:%M:%S'), before_narrow_until.strftime('%H:%M:%S'))
PY
)
FIXED_AT="${MENU_DATE}T${SELL_START}"
printf '使用 MySQL 菜单日期和时段：%s %s-%s\n' "$MENU_DATE" "$SELL_START" "$SELL_END"

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot <<SQL
USE canteen_menu;
DELETE FROM daily_menu_item
WHERE daily_menu_id IN (
    SELECT id FROM daily_menu
    WHERE merchant_id = 1 AND biz_date IN ('$MENU_DATE', '$NEXT_DATE')
);
DELETE FROM daily_menu
WHERE merchant_id = 1 AND biz_date = '$NEXT_DATE';
DELETE FROM dish WHERE id IN (101, 102, 103, 104, 105, 106, 107);
INSERT INTO dish (id, merchant_id, name, price_cents, on_shelf, threshold)
VALUES
    (101, 1, 'budget-normal', 800, 1, 5),
    (102, 1, 'budget-low', 1200, 1, 5),
    (103, 1, 'budget-over', 1800, 1, 5),
    (104, 1, 'budget-sold-out', 1000, 1, 5),
    (105, 1, 'budget-delisted', 1100, 0, 5),
    (106, 1, 'budget-narrow', 900, 1, 5),
    (107, 1, 'budget-next-date', 700, 1, 5);
INSERT INTO daily_menu (merchant_id, biz_date, sell_start, sell_end)
VALUES (1, '$NEXT_DATE', '$SELL_START', '$SELL_END');
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 101, 30, 30, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 102, 3, 3, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 103, 30, 30, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 104, 30, 0, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 105, 30, 30, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 106, 30, 30, 0, '$INNER_FROM', '$INNER_UNTIL'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 999999, 30, 30, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_DATE';
INSERT INTO daily_menu_item
    (daily_menu_id, dish_id, stock_init, stock_left, sold_out, availability_from, availability_until)
SELECT id, 107, 30, 30, 0, '$SELL_START', '$SELL_END'
FROM daily_menu WHERE merchant_id = 1 AND biz_date = '$NEXT_DATE';
SQL

echo '正在构建当前工作区的菜单服务。'
(cd "$ROOT/canteen-backend" && mvn --batch-mode --no-transfer-progress \
  -Dmaven.repo.local="$MAVEN_REPO" -DskipTests package -pl canteen-menu -am)

MENU_JAR="$ROOT/canteen-backend/canteen-menu/target/canteen-menu-1.0.0.jar"
start_menu_service "$FIXED_AT" "$RUN_DIR/canteen-menu.log"

assert_daily "$MENU_DATE" '101,102,103,104,105,106,999999' ''
echo '无预算今日菜单保留完整菜品集合通过。'

assert_daily "$MENU_DATE" '101,102' '101,102' 1200
echo '今日菜单 maxPriceCents 边界筛选通过。'

assert_daily "$MENU_DATE" '' '' 799
echo '今日菜单低于最低价格的预算返回空列表通过。'

assert_availability exact 1 "$MENU_DATE" "$SELL_START" "$SELL_END" "$RUN_DIR/expected_full.json"
echo '完整菜单时段的价格、库存、状态和可用性通过。'

assert_availability exact 1 "$MENU_DATE" "$SELL_START" "$SELL_END" 1200 "$RUN_DIR/expected_budget.json"
echo 'maxPriceCents 边界保留和不可售/超预算排除通过。'

assert_availability empty 1 "$MENU_DATE" "$SELL_START" "$SELL_END" 799
echo '低于最低价格的预算返回空列表通过。'

assert_availability exact 1 "$MENU_DATE" "$INNER_FROM" "$INNER_UNTIL" "$RUN_DIR/expected_inner.json"
echo '完整覆盖的内层供应时段查询通过。'

cat > "$RUN_DIR/expected_before_narrow.json" <<'JSON'
{
  "101": {"name": "budget-normal", "priceCents": 800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "102": {"name": "budget-low", "priceCents": 1200, "stockLeft": 3, "status": "LOW_STOCK", "available": true},
  "103": {"name": "budget-over", "priceCents": 1800, "stockLeft": 30, "status": "AVAILABLE", "available": true},
  "104": {"name": "budget-sold-out", "priceCents": 1000, "stockLeft": 0, "status": "SOLD_OUT", "available": false},
  "105": {"name": "budget-delisted", "priceCents": 1100, "stockLeft": 30, "status": "UNAVAILABLE", "available": false},
  "999999": {"name": "", "priceCents": 0, "stockLeft": 30, "status": "UNAVAILABLE", "available": false}
}
JSON
assert_availability exact 1 "$MENU_DATE" "$SELL_START" "$BEFORE_NARROW_UNTIL" "$RUN_DIR/expected_before_narrow.json"
echo '供应时段完整覆盖和窄时段排除通过。'

assert_availability exact 1 "$NEXT_DATE" "$SELL_START" "$SELL_END" "$RUN_DIR/expected_next_date.json"
echo '日期隔离查询通过。'

echo 'canteen 菜单预算筛选真实服务烟测通过。'
