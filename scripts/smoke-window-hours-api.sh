#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_PID=""
SERVICE_LOG=""

MYSQL_IMAGE="${WINDOW_HOURS_MYSQL_IMAGE:-mysql:8.0}"
REDIS_IMAGE="${WINDOW_HOURS_REDIS_IMAGE:-redis:7-alpine}"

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
MYSQL_IMAGE="$(resolve_image "${WINDOW_HOURS_MYSQL_IMAGE:-}" mysql:8.0 mariadb)"
REDIS_IMAGE="$(resolve_image "${WINDOW_HOURS_REDIS_IMAGE:-}" redis:7-alpine public.ecr.aws/docker/library/redis)"
RUN_ID="$(date +%s)-$$"
PROJECT="window-hours-api-smoke-${RUN_ID}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/window-hours-api-smoke.XXXXXX")"
COMPOSE_FILE="$RUN_DIR/compose.yaml"
MYSQL_PASSWORD="${MYSQL_PASSWORD:-$(openssl rand -hex 24)}"
JWT_SECRET="${JWT_SECRET:-$(openssl rand -base64 48 | tr -d '\n')}"
INTERNAL_TOKEN="${INTERNAL_TOKEN:-$(openssl rand -hex 32)}"
MAVEN_REPO="${WINDOW_HOURS_MAVEN_REPO:-${HOME:-$(python3 -c 'from pathlib import Path; print(Path.home())')}/.m2/repository}"

free_port() {
  python3 -c 'import socket; sock=socket.socket(); sock.bind(("127.0.0.1",0)); print(sock.getsockname()[1]); sock.close()'
}

MYSQL_PORT="$(free_port)"
REDIS_PORT="$(free_port)"
MENU_PORT="$(free_port)"
MYSQL_CONTAINER="${PROJECT}-mysql"
MENU_URL="http://127.0.0.1:$MENU_PORT"
EVIDENCE_DIR="${WINDOW_HOURS_EVIDENCE_DIR:-${TMPDIR:-/tmp}/window-hours-api-smoke-evidence}"
mkdir -p "$EVIDENCE_DIR"
BUILD_LOG="$EVIDENCE_DIR/build.log"
HTTP_EVIDENCE="$RUN_DIR/http-requests.tsv"
printf 'method\turl\tpayload\tstatus\tresponse\n' > "$HTTP_EVIDENCE"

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
    container_name: ${PROJECT}-redis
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
  if [[ -n "$SERVICE_PID" ]]; then
    kill "$SERVICE_PID" 2>/dev/null || true
    wait "$SERVICE_PID" 2>/dev/null || true
  fi
  if [[ "$status" != 0 ]]; then
    [[ -n "$SERVICE_LOG" && -f "$SERVICE_LOG" ]] && tail -80 "$SERVICE_LOG" >&2 || true
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" logs --tail 40 mysql redis >&2 || true
  fi
  if [[ -f "$BUILD_LOG" ]]; then
    cp "$BUILD_LOG" "$RUN_DIR/build.log"
  fi
  # Service logs are created under RUN_DIR already. Copying them to the same
  # path makes `cp` fail and, with `set -e`, can skip evidence archival and
  # Compose teardown.
  if [[ -d "$EVIDENCE_DIR" ]]; then
    find "$RUN_DIR" -maxdepth 1 -type f \
      ! -name 'compose.yaml' ! -name 'assert_*.py' \
      -exec cp -f {} "$EVIDENCE_DIR/" \;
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

mkdir -p "$RUN_DIR/java-tmp"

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

stop_menu_service() {
  if [[ -n "$SERVICE_PID" ]]; then
    kill "$SERVICE_PID" 2>/dev/null || true
    wait "$SERVICE_PID" 2>/dev/null || true
    SERVICE_PID=""
  fi
}

start_menu_service() {
  local fixed_at="$1" logfile="$2"
  stop_menu_service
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
}

request_get() {
  local url="$1" output="$2" status
  status="$(curl -sS -o "$output" -w '%{http_code}' "$url")"
  printf 'GET\t%s\t-\t%s\t%s\n' "$url" "$status" "$(basename "$output")" >> "$HTTP_EVIDENCE"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]]; then
    cat "$output" >&2
    return 1
  fi
}

request_put() {
  local url="$1" payload="$2" output="$3" status
  status="$(curl -sS -o "$output" -w '%{http_code}' -X PUT "$url" \
    -H 'Content-Type: application/json' \
    -H 'X-User-Role: merchant' \
    -H 'X-Merchant-Id: 1' \
    --data-binary "@$payload")"
  printf 'PUT\t%s\t%s\t%s\t%s\n' "$url" "$(basename "$payload")" "$status" "$(basename "$output")" >> "$HTTP_EVIDENCE"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]]; then
    cat "$output" >&2
    return 1
  fi
}

cat > "$RUN_DIR/assert_window_hours.py" <<'PY'
import json
import sys

mode, expected_day, expected_open, expected_close, expected_resume, expected_next_open = sys.argv[1:]
body = json.load(sys.stdin)
assert body.get("code") == 0, body
data = body.get("data")
assert data, body

if mode == "unconfigured":
    assert data["status"] == "UNCONFIGURED", data
    assert data["acceptingOrders"] is False, data
    assert data["todayPeriods"] == [], data
    assert data["weeklyPeriods"] == [], data
    assert data["nextOpenAt"] is None, data
    assert data["resumeAt"] is None, data
    assert data["pauseReason"] is None, data
else:
    expected_weekly = [{
        "dayOfWeek": int(expected_day),
        "openTime": expected_open,
        "closeTime": expected_close,
    }]
    expected_today = [{"startTime": expected_open, "endTime": expected_close}]
    assert data["weeklyPeriods"] == expected_weekly, data
    assert data["todayPeriods"] == expected_today, data

    if mode == "closed":
        assert data["status"] == "CLOSED", data
        assert data["acceptingOrders"] is False, data
        assert data["nextOpenAt"] == expected_next_open, data
        assert data["resumeAt"] is None, data
        assert data["pauseReason"] is None, data
    elif mode in ("open", "resumed"):
        assert data["status"] == "OPEN", data
        assert data["acceptingOrders"] is True, data
        assert data["nextOpenAt"] is None, data
        assert data["resumeAt"] is None, data
        assert data["pauseReason"] is None, data
    elif mode == "paused":
        assert data["status"] == "PAUSED", data
        assert data["acceptingOrders"] is False, data
        assert data["resumeAt"] == expected_resume, data
        assert data["pauseReason"] == "window-hours API smoke test", data
        assert data["nextOpenAt"] == expected_next_open, data
    else:
        raise AssertionError(f"unknown assertion mode: {mode}")
PY

echo "正在启动隔离的 MySQL、Redis 和真实菜单服务。"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d mysql redis
MYSQL_CLIENT="mysql"
if ! docker exec "$MYSQL_CONTAINER" sh -c "command -v $MYSQL_CLIENT" >/dev/null 2>&1; then
  MYSQL_CLIENT="mariadb"
fi
if ! docker exec "$MYSQL_CONTAINER" sh -c "command -v $MYSQL_CLIENT" >/dev/null 2>&1; then
  echo 'MySQL 容器缺少 mysql 或 mariadb 客户端。' >&2
  exit 1
fi
for attempt in $(seq 1 120); do
  merchant_count="$(docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot -N -B -e \
    "SELECT COUNT(*) FROM canteen_menu.merchant WHERE id=1;" 2>/dev/null || true)"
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

echo '正在构建当前工作区的菜单服务。'
if ! (cd "$ROOT/canteen-backend" && mvn --batch-mode --no-transfer-progress \
  -Dmaven.repo.local="$MAVEN_REPO" -DskipTests package -pl canteen-menu -am) >"$BUILD_LOG" 2>&1; then
  cat "$BUILD_LOG" >&2
  exit 1
fi
cat "$BUILD_LOG"

MENU_JAR="$ROOT/canteen-backend/canteen-menu/target/canteen-menu-1.0.0.jar"
EXPECTED_DAY=2
EXPECTED_OPEN=11:00:00
EXPECTED_CLOSE=13:00:00
EXPECTED_RESUME=2026-12-08T11:30:00
MENU_TEST_DATE=2026-12-08

cat > "$RUN_DIR/commands.txt" <<EOF
构建命令（工作目录：canteen-backend）：
mvn --batch-mode --no-transfer-progress -Dmaven.repo.local=<MAVEN_REPO> -DskipTests package -pl canteen-menu -am

真实菜单服务启动命令（每次以隔离端口启动；自动生成的密钥值已省略）：
env SERVER_ADDRESS=127.0.0.1 SERVER_PORT=$MENU_PORT SPRING_PROFILES_ACTIVE=smoke MYSQL_HOST=127.0.0.1 MYSQL_PORT=$MYSQL_PORT MYSQL_USER=root MYSQL_PASSWORD=<已省略> REDIS_HOST=127.0.0.1 REDIS_PORT=$REDIS_PORT JWT_SECRET=<已省略> INTERNAL_TOKEN=<已省略> SPRING_CLOUD_NACOS_CONFIG_ENABLED=false SPRING_CLOUD_NACOS_DISCOVERY_ENABLED=false SPRING_CLOUD_NACOS_CONFIG_IMPORT_CHECK_ENABLED=false java -Xms64m -Xmx256m -Djava.io.tmpdir=<isolated-temp> -Dcsp.sentinel.log.dir=<isolated-temp>/sentinel-logs -jar canteen-backend/canteen-menu/target/canteen-menu-1.0.0.jar --canteen.clock.fixed-at=${MENU_TEST_DATE}T10:59:00
脚本会重启服务，固定时钟依次为 ${MENU_TEST_DATE}T10:59:00、${MENU_TEST_DATE}T11:00:00 与 $EXPECTED_RESUME；请求方法、URL、HTTP 状态及响应文件见 http-requests.tsv。

服务就绪探测：
GET $MENU_URL/actuator/health

菜单与营业状态请求：
实际请求和 HTTP 状态详见 http-requests.tsv；对应响应文件保留完整 JSON。
固定日期菜单请求：GET $MENU_URL/daily?merchantId=1（服务端固定时钟 ${MENU_TEST_DATE}T11:00:00）

冒烟入口：
python3 scripts/smoke_canteen_current_head_recovery.py --output-dir <evidence-dir>

断言：日期=$MENU_TEST_DATE，菜名=麻婆豆腐，价格=1200 分，库存=30，available=true；营业状态=OPEN，acceptingOrders=true。
EOF

docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" "$MYSQL_CLIENT" -uroot -e \
  "INSERT IGNORE INTO canteen_menu.daily_menu (merchant_id, biz_date, sell_start, sell_end) VALUES (1, '$MENU_TEST_DATE', '$EXPECTED_OPEN', '$EXPECTED_CLOSE');
   INSERT IGNORE INTO canteen_menu.daily_menu_item (daily_menu_id, dish_id, stock_init, stock_left, availability_from, availability_until)
   SELECT id, 1, 30, 30, '$EXPECTED_OPEN', '$EXPECTED_CLOSE'
   FROM canteen_menu.daily_menu WHERE merchant_id = 1 AND biz_date = '$MENU_TEST_DATE';"

cat > "$RUN_DIR/assert_daily_menu.py" <<'PY'
import json
import sys

expected_date = sys.argv[1]
body = json.load(sys.stdin)
assert body.get("code") == 0, body
menu = body.get("data")
assert menu, body
assert menu["merchantId"] == 1, menu
assert menu["bizDate"] == expected_date, menu
items = menu.get("items")
assert isinstance(items, list) and len(items) == 1, menu
item = items[0]
assert item["dishId"] == 1, item
assert item["dishName"] == "麻婆豆腐", item
assert item["priceCents"] == 1200, item
assert item["stockLeft"] == 30, item
assert item["available"] is True, item
PY

cat > "$RUN_DIR/open.json" <<'JSON'
{"weeklyPeriods":[{"dayOfWeek":2,"openTime":"11:00","closeTime":"13:00"}],"paused":false,"resumeAt":null,"pauseReason":null}
JSON
cat > "$RUN_DIR/paused.json" <<'JSON'
{"weeklyPeriods":[{"dayOfWeek":2,"openTime":"11:00","closeTime":"13:00"}],"paused":true,"resumeAt":"2026-12-08T11:30:00","pauseReason":"window-hours API smoke test"}
JSON

start_menu_service 2026-12-08T10:59:00 "$RUN_DIR/canteen-menu-before-open.log"

request_url="$MENU_URL/merchants/1/window-hours"
request_get "$request_url" "$RUN_DIR/unconfigured.json"
python3 "$RUN_DIR/assert_window_hours.py" unconfigured 0 '' '' '' '' < "$RUN_DIR/unconfigured.json"
echo '未配置窗口状态通过。'

put_window_hours() {
  local payload="$1" output="$2"
  request_put "$request_url" "$payload" "$output"
}

put_window_hours "$RUN_DIR/open.json" "$RUN_DIR/open.json.response"
python3 "$RUN_DIR/assert_window_hours.py" closed "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' 2026-12-08T11:00:00 \
  < "$RUN_DIR/open.json.response"
request_get "$request_url" "$RUN_DIR/open.get.json"
python3 "$RUN_DIR/assert_window_hours.py" closed "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' 2026-12-08T11:00:00 \
  < "$RUN_DIR/open.get.json"
echo '关闭时段、下一营业时间及配置读取通过。'

start_menu_service 2026-12-08T11:00:00 "$RUN_DIR/canteen-menu-open.log"
request_get "$request_url" "$RUN_DIR/open-at-start.json"
python3 "$RUN_DIR/assert_window_hours.py" open "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' '' \
  < "$RUN_DIR/open-at-start.json"
request_get "$MENU_URL/daily?merchantId=1" "$RUN_DIR/daily-menu.json"
python3 "$RUN_DIR/assert_daily_menu.py" "$MENU_TEST_DATE" < "$RUN_DIR/daily-menu.json"
echo '可控时钟到达开门时刻后接单通过。'
echo '真实今日菜单 HTTP 查询及菜品数据通过。'

put_window_hours "$RUN_DIR/paused.json" "$RUN_DIR/paused.json.response"
python3 "$RUN_DIR/assert_window_hours.py" paused "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" "$EXPECTED_RESUME" "$EXPECTED_RESUME" \
  < "$RUN_DIR/paused.json.response"
request_get "$request_url" "$RUN_DIR/paused.get.json"
python3 "$RUN_DIR/assert_window_hours.py" paused "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" "$EXPECTED_RESUME" "$EXPECTED_RESUME" \
  < "$RUN_DIR/paused.get.json"
echo '临时暂停响应与持久化状态通过。'

start_menu_service "$EXPECTED_RESUME" "$RUN_DIR/canteen-menu-resumed.log"
request_get "$request_url" "$RUN_DIR/resumed.json"
python3 "$RUN_DIR/assert_window_hours.py" resumed "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' '' \
  < "$RUN_DIR/resumed.json"
echo '可控时钟到达恢复时刻后自动接单通过。'
echo '窗口营业时间 HTTP 冒烟验收通过。'
