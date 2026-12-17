#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_ID="$(date +%s)-$$"
PROJECT="canteen-opening-hours-smoke-${RUN_ID}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/canteen-opening-hours-smoke.XXXXXX")"
COMPOSE_FILE="$RUN_DIR/compose.yaml"
SERVICE_PID=""

mkdir -p "$RUN_DIR/tmp" "$RUN_DIR/java-tmp"
export TMPDIR="$RUN_DIR/tmp"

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
    printf 'Compose cleanup failed; temporary config remains at %s\n' "$COMPOSE_FILE" >&2
    printf 'Retry with: docker compose -p %q -f %q down -v --remove-orphans\n' \
      "$PROJECT" "$COMPOSE_FILE" >&2
    if [[ "$status" == 0 ]]; then
      status="$teardown_status"
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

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
  elif image_exists "$preferred"; then
    printf '%s' "$preferred"
  elif [[ -n "$fallback_repository" ]] && fallback="$(local_image_id "$fallback_repository")" && [[ -n "$fallback" ]]; then
    printf '%s' "$fallback"
  else
    printf '%s' "$preferred"
  fi
}

MYSQL_IMAGE="$(resolve_image "${CANTEEN_OPENING_HOURS_MYSQL_IMAGE:-}" mysql:8.0 mariadb)"
REDIS_IMAGE="$(resolve_image "${CANTEEN_OPENING_HOURS_REDIS_IMAGE:-}" redis:7-alpine public.ecr.aws/docker/library/redis)"
MYSQL_PASSWORD="${MYSQL_PASSWORD:-$(openssl rand -hex 24)}"
JWT_SECRET="${JWT_SECRET:-$(openssl rand -base64 48 | tr -d '\n')}"
INTERNAL_TOKEN="${INTERNAL_TOKEN:-$(openssl rand -hex 32)}"
MAVEN_REPO="${CANTEEN_OPENING_HOURS_MAVEN_REPO:-$RUN_DIR/maven-repo}"

read -r MYSQL_PORT REDIS_PORT MENU_PORT < <(python3 - <<'PY'
import socket

sockets = []
for _ in range(3):
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sockets.append(sock)
print(*(sock.getsockname()[1] for sock in sockets))
for sock in sockets:
    sock.close()
PY
)

cat > "$COMPOSE_FILE" <<EOF
services:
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
      test: ["CMD-SHELL", "if command -v mysqladmin >/dev/null 2>&1; then mysqladmin ping -h localhost -p\$\$MYSQL_ROOT_PASSWORD --silent; elif command -v mariadb-admin >/dev/null 2>&1; then mariadb-admin ping -h localhost -p\$\$MYSQL_ROOT_PASSWORD --silent; else exit 1; fi"]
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

wait_for_url() {
  local url="$1" label="$2" logfile="${3:-}" max_attempts="${4:-120}" attempt
  for attempt in $(seq 1 "$max_attempts"); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      printf '%s 已就绪\n' "$label"
      return 0
    fi
    if [[ -n "$logfile" && "$(kill -0 "$SERVICE_PID" 2>/dev/null && echo running || true)" != running ]]; then
      tail -80 "$logfile" >&2 || true
      printf '%s 进程在就绪前退出\n' "$label" >&2
      return 1
    fi
    sleep 2
  done
  [[ -n "$logfile" ]] && tail -80 "$logfile" >&2 || true
  printf '等待 %s 就绪超时：%s\n' "$label" "$url" >&2
  return 1
}

MENU_URL="http://127.0.0.1:$MENU_PORT"
MYSQL_CONTAINER="${PROJECT}-mysql"
REDIS_CONTAINER="${PROJECT}-redis"

echo '启动隔离的 MySQL、Redis 和真实菜单服务。'
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d mysql redis

mysql_query() {
  local query="$1"
  docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" sh -ec '
    if command -v mysql >/dev/null 2>&1; then
      client=mysql
    else
      client=mariadb
    fi
    exec "$client" -uroot -N -B -e "$1"
  ' sh "$query"
}

for attempt in $(seq 1 120); do
  if mysql_query 'SELECT COUNT(*) FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE();' \
    2>/dev/null | rg -q '^[1-9][0-9]*$'; then
    break
  fi
  sleep 2
done
if ! mysql_query 'SELECT COUNT(*) FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE();' \
  2>/dev/null | rg -q '^[1-9][0-9]*$'; then
  echo '等待 MySQL 中的样例商家菜单失败。' >&2
  docker logs --tail 80 "$MYSQL_CONTAINER" >&2 || true
  exit 1
fi

for attempt in $(seq 1 60); do
  if [[ "$(docker exec "$REDIS_CONTAINER" redis-cli ping 2>/dev/null || true)" == PONG ]]; then
    break
  fi
  sleep 1
done
if [[ "$(docker exec "$REDIS_CONTAINER" redis-cli ping 2>/dev/null || true)" != PONG ]]; then
  echo 'Redis 未能就绪。' >&2
  docker logs --tail 80 "$REDIS_CONTAINER" >&2 || true
  exit 1
fi

echo '构建当前版本的菜单服务。'
(cd "$ROOT/canteen-backend" && mvn --batch-mode --no-transfer-progress \
  -Dmaven.repo.local="$MAVEN_REPO" -DskipTests package -pl canteen-menu -am)

MENU_JAR="$ROOT/canteen-backend/canteen-menu/target/canteen-menu-1.0.0.jar"
env \
  SERVER_PORT="$MENU_PORT" \
  MYSQL_HOST=127.0.0.1 MYSQL_PORT="$MYSQL_PORT" MYSQL_USER=root MYSQL_PASSWORD="$MYSQL_PASSWORD" \
  REDIS_HOST=127.0.0.1 REDIS_PORT="$REDIS_PORT" \
  JWT_SECRET="$JWT_SECRET" INTERNAL_TOKEN="$INTERNAL_TOKEN" \
  SPRING_CLOUD_NACOS_CONFIG_ENABLED=false \
  SPRING_CLOUD_NACOS_DISCOVERY_ENABLED=false \
  SPRING_CLOUD_NACOS_CONFIG_IMPORT_CHECK_ENABLED=false \
  java -Xms64m -Xmx256m -Djava.io.tmpdir="$RUN_DIR/java-tmp" \
    -Dcsp.sentinel.log.dir="$RUN_DIR/sentinel-logs" -jar "$MENU_JAR" >"$RUN_DIR/canteen-menu.log" 2>&1 &
SERVICE_PID="$!"
wait_for_url "$MENU_URL/actuator/health" 'Menu service' "$RUN_DIR/canteen-menu.log" 360

assert_status() {
  local expected="$1"
  curl -fsS "$MENU_URL/merchants/1/window-hours" \
    | python3 -c 'import json,sys; body=json.load(sys.stdin); assert body.get("code") == 0, body; data=body.get("data") or {}; expected=sys.argv[1]; assert data.get("status") == expected, data; assert data.get("acceptingOrders") is (expected == "OPEN"), data' "$expected"
}

assert_next_open_at() {
  local expected="$1"
  curl -fsS "$MENU_URL/merchants/1/window-hours" \
    | python3 -c 'import datetime,json,sys; body=json.load(sys.stdin); assert body.get("code") == 0, body; data=body.get("data") or {}; actual=data.get("nextOpenAt"); expected=datetime.datetime.fromisoformat(sys.argv[1]); actual=datetime.datetime(*actual[:6]) if isinstance(actual,list) else datetime.datetime.fromisoformat(actual) if actual else None; assert actual == expected, {"expectedNextOpenAt": expected.isoformat(), "actualNextOpenAt": data.get("nextOpenAt"), "status": data.get("status")}' "$expected"
}

put_schedule() {
  local payload="$1" expected="$2"
  curl -fsS -X PUT "$MENU_URL/merchants/1/window-hours" \
    -H 'Content-Type: application/json' \
    -H 'X-User-Role: merchant' \
    -H 'X-Merchant-Id: 1' \
    --data "$payload" \
    | python3 -c 'import json,sys; body=json.load(sys.stdin); assert body.get("code") == 0, body; data=body.get("data") or {}; expected=sys.argv[1]; assert data.get("status") == expected, data; assert data.get("acceptingOrders") is (expected == "OPEN"), data' "$expected"
}

assert_status CLOSED
echo '无营业时段的样例窗口返回 CLOSED。'

read -r REST_SCHEDULE EXPECTED_NEXT_OPEN < <(python3 - <<'PY'
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

now = datetime.now(ZoneInfo("Asia/Shanghai"))
opening = now.replace(second=0, microsecond=0) + timedelta(minutes=16)
if opening.date() != now.date() or opening.hour == 23 and opening.minute > 54:
    opening = (now + timedelta(days=1)).replace(hour=10, minute=15, second=0, microsecond=0)
closing = opening + timedelta(minutes=5)
schedule = json.dumps({
    "weeklyPeriods": [{
        "dayOfWeek": opening.isoweekday(),
        "openTime": opening.strftime("%H:%M:%S"),
        "closeTime": closing.strftime("%H:%M:%S"),
    }],
    "paused": False,
}, separators=(",", ":"))
print(schedule, opening.strftime("%Y-%m-%dT%H:%M:%S"))
PY
)
put_schedule "$REST_SCHEDULE" CLOSED
assert_status CLOSED
assert_next_open_at "$EXPECTED_NEXT_OPEN"
echo "样例窗口处于营业间隙时返回 CLOSED，下一营业时间为 $EXPECTED_NEXT_OPEN。"

OPEN_SCHEDULE="$(python3 - <<'PY'
import json

print(json.dumps({
    "weeklyPeriods": [
        {"dayOfWeek": day, "openTime": "00:00:00", "closeTime": "23:59:59"}
        for day in range(1, 8)
    ],
    "paused": False,
}))
PY
)"
put_schedule "$OPEN_SCHEDULE" OPEN
assert_status OPEN
echo '保存全天营业时段后窗口返回 OPEN 并接单。'

RESUME_AT="$(TZ=Asia/Shanghai date -d '+15 minutes' '+%Y-%m-%dT%H:%M:%S')"
PAUSED_SCHEDULE="$(python3 - "$RESUME_AT" <<'PY'
import json
import sys

print(json.dumps({
    "weeklyPeriods": [
        {"dayOfWeek": day, "openTime": "00:00:00", "closeTime": "23:59:59"}
        for day in range(1, 8)
    ],
    "paused": True,
    "resumeAt": sys.argv[1],
    "pauseReason": "冒烟验收临时暂停",
}))
PY
)"
put_schedule "$PAUSED_SCHEDULE" PAUSED
curl -fsS "$MENU_URL/merchants/1/window-hours" \
  | python3 -c 'import json,sys; body=json.load(sys.stdin); assert body.get("code") == 0, body; data=body.get("data") or {}; assert data.get("pauseReason") == "冒烟验收临时暂停", data; assert data.get("resumeAt"), data'
echo '临时暂停接口返回 PAUSED、预计恢复时间并停止接单。'

put_schedule "$OPEN_SCHEDULE" OPEN
assert_status OPEN
echo '恢复营业时段后窗口重新返回 OPEN 并接单。'

put_schedule '{"weeklyPeriods":[],"paused":false}' CLOSED
assert_status CLOSED
echo '移除营业时段后窗口重新返回 CLOSED。'

curl -fsS "$MENU_URL/daily?merchantId=1" \
  | python3 -c 'import json,sys; body=json.load(sys.stdin); assert body.get("code") == 0, body; data=body.get("data"); assert data and int(data["merchantId"]) == 1, data; assert data.get("id") and data.get("bizDate") and data.get("items"), data; ids={int(item["dishId"]) for item in data["items"]}; assert {1,2,3,8,9}.issubset(ids), ids'
echo '现有每日菜单接口通过 HTTP 返回样例商家的菜单内容。'
