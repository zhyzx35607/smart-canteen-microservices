#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_ID="$(date +%s)-$$"
PROJECT="menu-availability-smoke-${RUN_ID}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/menu-availability-smoke.XXXXXX")"
COMPOSE_FILE="$RUN_DIR/compose.yaml"
SERVICE_PID=""

cat > "$COMPOSE_FILE" <<'EOF'
services: {}
EOF

cleanup() {
  local status=$? teardown_status=0
  trap - EXIT INT TERM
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

mkdir -p "$RUN_DIR/tmp" "$RUN_DIR/java-tmp"
export TMPDIR="$RUN_DIR/tmp"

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

MYSQL_IMAGE="$(resolve_image "${MENU_AVAILABILITY_MYSQL_IMAGE:-}" mysql:8.0 mariadb)"
REDIS_IMAGE="$(resolve_image "${MENU_AVAILABILITY_REDIS_IMAGE:-}" redis:7-alpine public.ecr.aws/docker/library/redis)"
NACOS_IMAGE="${MENU_AVAILABILITY_NACOS_IMAGE:-nacos/nacos-server:v2.3.2-slim}"
NACOS_ENABLED="${MENU_AVAILABILITY_USE_NACOS:-auto}"
if [[ "$NACOS_ENABLED" == auto ]]; then
  if image_exists "$NACOS_IMAGE"; then
    NACOS_ENABLED=true
  else
    NACOS_ENABLED=false
  fi
fi
MYSQL_PASSWORD="${MYSQL_PASSWORD:-$(openssl rand -hex 24)}"
JWT_SECRET="${JWT_SECRET:-$(openssl rand -base64 48 | tr -d '\n')}"
INTERNAL_TOKEN="${INTERNAL_TOKEN:-$(openssl rand -hex 32)}"
MAVEN_REPO="${MENU_AVAILABILITY_MAVEN_REPO:-$RUN_DIR/maven-repo}"

free_port() {
  python3 -c 'import socket; sock=socket.socket(); sock.bind(("127.0.0.1",0)); print(sock.getsockname()[1]); sock.close()'
}

MYSQL_PORT="$(free_port)"
REDIS_PORT="$(free_port)"
NACOS_HTTP_PORT="$(free_port)"
while ! python3 - "$NACOS_HTTP_PORT" <<'PY'
import socket, sys

sock = socket.socket()
try:
    sock.bind(("127.0.0.1", int(sys.argv[1]) + 1000))
except OSError:
    raise SystemExit(1)
finally:
    sock.close()
PY
do
  NACOS_HTTP_PORT="$(free_port)"
done
NACOS_GRPC_PORT="$((NACOS_HTTP_PORT + 1000))"
MENU_PORT="$(free_port)"
NACOS_ADDR="127.0.0.1:$NACOS_HTTP_PORT"
NACOS_HTTP_BASE="http://$NACOS_ADDR"

cat > "$COMPOSE_FILE" <<EOF
services:
EOF

if [[ "$NACOS_ENABLED" == true ]]; then
  cat >> "$COMPOSE_FILE" <<EOF
  nacos:
    image: ${NACOS_IMAGE}
    container_name: ${PROJECT}-nacos
    environment:
      MODE: standalone
      JVM_XMS: 256m
      JVM_XMX: 512m
    mem_limit: 768m
    ports:
      - "127.0.0.1:${NACOS_HTTP_PORT}:8848"
      - "127.0.0.1:${NACOS_GRPC_PORT}:9848"
    volumes:
      - nacos-data:/home/nacos/data
EOF
fi

cat >> "$COMPOSE_FILE" <<EOF
  mysql:
    image: ${MYSQL_IMAGE}
    container_name: ${PROJECT}-mysql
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
    container_name: ${PROJECT}-redis
    mem_limit: 128m
    ports:
      - "127.0.0.1:${REDIS_PORT}:6379"
    command: ["redis-server", "--maxmemory", "96mb", "--maxmemory-policy", "allkeys-lru"]
volumes:
  mysql-data:
EOF

if [[ "$NACOS_ENABLED" == true ]]; then
  printf '  nacos-data:\n' >> "$COMPOSE_FILE"
else
  printf '未找到本地 Nacos 镜像，使用应用内配置完成真实菜单服务验收。\n'
fi

wait_for_url() {
  local url="$1" label="$2" logfile="${3:-}" max_attempts="${4:-120}" container="${5:-}" attempt
  for attempt in $(seq 1 "$max_attempts"); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      printf '%s 已就绪\n' "$label"
      return 0
    fi
    if [[ -n "$container" && "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null || true)" != true ]]; then
      docker logs --tail 30 "$container" >&2 || true
      printf '%s 容器已退出，无法继续启动服务。\n' "$label" >&2
      return 1
    fi
    sleep 2
  done
  [[ -n "$logfile" ]] && tail -80 "$logfile" >&2 || true
  printf '等待 %s 就绪超时：%s\n' "$label" "$url" >&2
  return 1
}

MYSQL_CONTAINER="${PROJECT}-mysql"
MENU_URL="http://127.0.0.1:$MENU_PORT"

cat > "$RUN_DIR/assert_availability.py" <<'PY'
import json
import sys

mode, expected_merchant, expected_date, expected_from, expected_until = sys.argv[1:6]
body = json.load(sys.stdin)

if mode == "unknown":
    assert body.get("code") == 20005, body
    raise SystemExit(0)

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
elif mode == "ids":
    expected_ids = {int(value) for value in sys.argv[6].split(",") if value}
    assert set(items) == expected_ids, items
    if len(sys.argv) > 7:
        dish_id = int(sys.argv[7])
        expected_item = json.loads(sys.argv[8])
        for key, value in expected_item.items():
            assert items[dish_id].get(key) == value, items[dish_id]
elif mode == "item":
    dish_id = int(sys.argv[6])
    expected_item = json.loads(sys.argv[7])
    assert dish_id in items, items
    for key, value in expected_item.items():
        assert items[dish_id].get(key) == value, items[dish_id]
else:
    raise AssertionError(f"unknown assertion mode: {mode}")
PY

request_availability() {
  local merchant_id="$1" date="$2" from="$3" until="$4"
  curl -sS -G "$MENU_URL/daily/availability" \
    --data-urlencode "merchantId=$merchant_id" \
    --data-urlencode "date=$date" \
    --data-urlencode "from=$from" \
    --data-urlencode "until=$until"
}

assert_availability() {
  local mode="$1" merchant_id="$2" date="$3" from="$4" until="$5"
  shift 5
  request_availability "$merchant_id" "$date" "$from" "$until" \
    | python3 "$RUN_DIR/assert_availability.py" "$mode" "$merchant_id" "$date" "$from" "$until" "$@"
}

put_inventory() {
  local dish_id="$1" endpoint="$2" payload="$3"
  curl -sS -X PUT "$MENU_URL/inventory/$dish_id/$endpoint" \
    -H 'Content-Type: application/json' \
    -H 'X-User-Role: admin' \
    -H 'X-User-Id: 900001' \
    --data "$payload" \
    | python3 -c 'import json,sys; body=json.load(sys.stdin); assert body.get("code") == 0, body'
}

echo "正在启动隔离的 MySQL、Redis、Nacos 和真实菜单服务。"
if [[ "$NACOS_ENABLED" == true ]]; then
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d nacos mysql redis
  wait_for_url "$NACOS_HTTP_BASE/nacos/v1/console/health/readiness" "Nacos 注册中心" "" 360 "$PROJECT-nacos"
else
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d mysql redis
fi
MYSQL_CLIENT=mysql
if ! docker exec "$MYSQL_CONTAINER" sh -c 'command -v mysql >/dev/null 2>&1'; then
  MYSQL_CLIENT=mariadb
fi
if ! docker exec "$MYSQL_CONTAINER" sh -c 'command -v mariadb >/dev/null 2>&1' && [[ "$MYSQL_CLIENT" == mariadb ]]; then
  echo '数据库镜像中缺少 mysql/mariadb 客户端。' >&2
  exit 1
fi
for attempt in $(seq 1 120); do
  if docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot -N -B -e \
    "SELECT COUNT(*) FROM canteen_menu.daily_menu WHERE merchant_id=1;" \
    2>/dev/null | rg -q '^[1-9][0-9]*$'; then
    break
  fi
  sleep 2
done
SEED_ROW="$(docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot -N -B -e \
  "SELECT CONCAT_WS('|', DATE_FORMAT(biz_date, '%Y-%m-%d'), TIME_FORMAT(sell_start, '%H:%i:%s'), TIME_FORMAT(sell_end, '%H:%i:%s')) FROM canteen_menu.daily_menu WHERE merchant_id=1 ORDER BY biz_date DESC LIMIT 1;")"
if [[ -z "$SEED_ROW" ]]; then
  echo "等待 MySQL 初始化演示菜单失败。" >&2
  docker logs --tail 80 "$MYSQL_CONTAINER" >&2 || true
  exit 1
fi
IFS='|' read -r MENU_DATE SELL_START SELL_END <<< "$SEED_ROW"
read -r NO_MENU_DATE INNER_FROM INNER_UNTIL OUTSIDE_UNTIL < <(python3 - "$MENU_DATE" "$SELL_START" "$SELL_END" <<'PY'
from datetime import date, datetime, time, timedelta
import sys

menu_date = date.fromisoformat(sys.argv[1])
start = datetime.combine(menu_date, time.fromisoformat(sys.argv[2]))
end = datetime.combine(menu_date, time.fromisoformat(sys.argv[3]))
duration = end - start
assert duration >= timedelta(minutes=30), (start, end)
inner_from = start + timedelta(minutes=15)
inner_until = end - timedelta(minutes=15)
outside_until = inner_from - timedelta(minutes=1)
print((menu_date + timedelta(days=1)).isoformat(), inner_from.strftime("%H:%M:%S"),
      inner_until.strftime("%H:%M:%S"), outside_until.strftime("%H:%M:%S"))
PY
)
printf '使用 MySQL 菜单日期和时段：%s %s-%s\n' "$MENU_DATE" "$SELL_START" "$SELL_END"

if [[ "$NACOS_ENABLED" == true ]]; then
  curl -fsS -X POST "$NACOS_HTTP_BASE/nacos/v1/cs/configs" \
    --data-urlencode 'dataId=common.yaml' \
    --data-urlencode 'group=DEFAULT_GROUP' \
    --data-urlencode "content@$ROOT/canteen-backend/scripts/common.yaml" >/dev/null
fi

echo "正在构建当前工作区的菜单服务。"
(cd "$ROOT/canteen-backend" && mvn --batch-mode --no-transfer-progress \
  -Dmaven.repo.local="$MAVEN_REPO" -DskipTests package -pl canteen-menu -am)

MENU_JAR="$ROOT/canteen-backend/canteen-menu/target/canteen-menu-1.0.0.jar"
env \
  SERVER_PORT="$MENU_PORT" \
  NACOS_ADDR="$NACOS_ADDR" \
  NACOS_NAMESPACE="" \
  SPRING_CLOUD_NACOS_DISCOVERY_IP="127.0.0.1" \
  MYSQL_HOST=127.0.0.1 MYSQL_PORT="$MYSQL_PORT" MYSQL_USER=root MYSQL_PASSWORD="$MYSQL_PASSWORD" \
  REDIS_HOST=127.0.0.1 REDIS_PORT="$REDIS_PORT" \
  JWT_SECRET="$JWT_SECRET" INTERNAL_TOKEN="$INTERNAL_TOKEN" \
  SPRING_CLOUD_NACOS_CONFIG_ENABLED="$NACOS_ENABLED" \
  SPRING_CLOUD_NACOS_DISCOVERY_ENABLED="$NACOS_ENABLED" \
  SPRING_CLOUD_NACOS_CONFIG_IMPORT_CHECK_ENABLED=false \
  java -Xms64m -Xmx256m -Djava.io.tmpdir="$RUN_DIR/java-tmp" \
    -Dcsp.sentinel.log.dir="$RUN_DIR/sentinel-logs" -jar "$MENU_JAR" >"$RUN_DIR/canteen-menu.log" 2>&1 &
SERVICE_PID="$!"
wait_for_url "$MENU_URL/actuator/health" "菜单服务" "$RUN_DIR/canteen-menu.log" 360

assert_availability ids 1 "$MENU_DATE" "$SELL_START" "$SELL_END" 1,2,3,8,9 1 '{"priceCents":1200,"stockLeft":30,"status":"AVAILABLE","available":true}'
echo "商户与日期查询、价格和初始库存通过。"
assert_availability ids 2 "$MENU_DATE" "$SELL_START" "$SELL_END" 4,5
assert_availability empty 1 "$NO_MENU_DATE" "$SELL_START" "$SELL_END"
echo "商户筛选和无菜单日期通过。"

request_availability 999999 "$MENU_DATE" "$SELL_START" "$SELL_END" \
  | python3 "$RUN_DIR/assert_availability.py" unknown 999999 "$MENU_DATE" "$SELL_START" "$SELL_END"
echo "未知商户错误码通过。"

put_inventory 1 availability "{\"availableFrom\":\"$INNER_FROM\",\"availableUntil\":\"$INNER_UNTIL\",\"reason\":\"菜单可供应时段冒烟验收\"}"
assert_availability ids 1 "$MENU_DATE" "$SELL_START" "$SELL_END" 2,3,8,9
assert_availability ids 1 "$MENU_DATE" "$INNER_FROM" "$INNER_UNTIL" 1,2,3,8,9
assert_availability ids 1 "$MENU_DATE" "$SELL_START" "$OUTSIDE_UNTIL" 2,3,8,9
echo "from/until 完整包含筛选通过。"

put_inventory 1 quantity '{"stockLeft":3,"reason":"低库存状态冒烟验收"}'
assert_availability item 1 "$MENU_DATE" "$INNER_FROM" "$INNER_UNTIL" 1 '{"priceCents":1200,"stockLeft":3,"status":"LOW_STOCK","available":true}'
put_inventory 1 sold-out '{"soldOut":true,"reason":"售罄状态冒烟验收"}'
assert_availability item 1 "$MENU_DATE" "$INNER_FROM" "$INNER_UNTIL" 1 '{"stockLeft":3,"status":"SOLD_OUT","available":false}'
echo "真实库存接口的低库存与售罄状态通过。"
