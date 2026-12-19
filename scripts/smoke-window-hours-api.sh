#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_ID="$(date +%s)-$$"
PROJECT="window-hours-api-smoke-${RUN_ID}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/window-hours-api-smoke.XXXXXX")"
COMPOSE_FILE="$RUN_DIR/compose.yaml"
SERVICE_PID=""

MYSQL_IMAGE="${WINDOW_HOURS_MYSQL_IMAGE:-mysql:8.0}"
REDIS_IMAGE="${WINDOW_HOURS_REDIS_IMAGE:-redis:7-alpine}"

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
      test: ["CMD-SHELL", "mysqladmin ping -h localhost -p\$\$MYSQL_ROOT_PASSWORD --silent"]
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
    [[ -f "$RUN_DIR/canteen-menu.log" ]] && tail -80 "$RUN_DIR/canteen-menu.log" >&2 || true
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" logs --tail 40 mysql redis >&2 || true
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

cat > "$RUN_DIR/assert_window_hours.py" <<'PY'
import json
import sys

mode, expected_day, expected_open, expected_close, expected_resume = sys.argv[1:]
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

    if mode in ("open", "resumed"):
        assert data["status"] == "OPEN", data
        assert data["acceptingOrders"] is True, data
        assert data["resumeAt"] is None, data
        assert data["pauseReason"] is None, data
    elif mode == "paused":
        assert data["status"] == "PAUSED", data
        assert data["acceptingOrders"] is False, data
        assert data["resumeAt"] == expected_resume, data
        assert data["pauseReason"] == "window-hours API smoke test", data
    else:
        raise AssertionError(f"unknown assertion mode: {mode}")
PY

cat > "$RUN_DIR/make_payloads.py" <<'PY'
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import json
import sys

output_dir = sys.argv[1]
now = datetime.now(ZoneInfo("Asia/Shanghai")).replace(microsecond=0)
minute = now.hour * 60 + now.minute
open_minute = max(0, minute - 5)
close_minute = minute + 15
if close_minute >= 24 * 60:
    close_time = "23:59:59"
else:
    close_time = f"{close_minute // 60:02d}:{close_minute % 60:02d}:00"
open_time = f"{open_minute // 60:02d}:{open_minute % 60:02d}:00"
resume_at = (now + timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%S")
periods = [{
    "dayOfWeek": now.isoweekday(),
    "openTime": open_time,
    "closeTime": close_time,
}]

with open(f"{output_dir}/open.json", "w", encoding="utf-8") as payload:
    json.dump({"weeklyPeriods": periods, "paused": False, "resumeAt": None, "pauseReason": None}, payload)
with open(f"{output_dir}/paused.json", "w", encoding="utf-8") as payload:
    json.dump({
        "weeklyPeriods": periods,
        "paused": True,
        "resumeAt": resume_at,
        "pauseReason": "window-hours API smoke test",
    }, payload)
with open(f"{output_dir}/expectations", "w", encoding="utf-8") as output:
    output.write(f"{now.isoweekday()}\t{open_time}\t{close_time}\t{resume_at}\n")
PY

echo "正在启动隔离的 MySQL、Redis 和真实菜单服务。"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d mysql redis
for attempt in $(seq 1 120); do
  merchant_count="$(docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" mysql -uroot -N -B -e \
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
wait_for_url "$MENU_URL/actuator/health" '菜单服务' "$RUN_DIR/canteen-menu.log" 360

read -r EXPECTED_DAY EXPECTED_OPEN EXPECTED_CLOSE EXPECTED_RESUME \
  < <(python3 "$RUN_DIR/make_payloads.py" "$RUN_DIR" && cat "$RUN_DIR/expectations")

request_url="$MENU_URL/merchants/1/window-hours"
curl -fsS "$request_url" > "$RUN_DIR/unconfigured.json"
python3 "$RUN_DIR/assert_window_hours.py" unconfigured 0 '' '' '' < "$RUN_DIR/unconfigured.json"
echo '未配置窗口状态通过。'

put_window_hours() {
  local payload="$1" output="$2"
  curl -fsS -X PUT "$request_url" \
    -H 'Content-Type: application/json' \
    -H 'X-User-Role: merchant' \
    -H 'X-Merchant-Id: 1' \
    --data-binary "@$payload" > "$output"
}

put_window_hours "$RUN_DIR/open.json" "$RUN_DIR/open.json.response"
python3 "$RUN_DIR/assert_window_hours.py" open "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' \
  < "$RUN_DIR/open.json.response"
curl -fsS "$request_url" > "$RUN_DIR/open.get.json"
python3 "$RUN_DIR/assert_window_hours.py" open "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' \
  < "$RUN_DIR/open.get.json"
echo '保存与读取营业时段通过。'

put_window_hours "$RUN_DIR/paused.json" "$RUN_DIR/paused.json.response"
python3 "$RUN_DIR/assert_window_hours.py" paused "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" "$EXPECTED_RESUME" \
  < "$RUN_DIR/paused.json.response"
curl -fsS "$request_url" > "$RUN_DIR/paused.get.json"
python3 "$RUN_DIR/assert_window_hours.py" paused "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" "$EXPECTED_RESUME" \
  < "$RUN_DIR/paused.get.json"
echo '临时暂停响应与持久化状态通过。'

put_window_hours "$RUN_DIR/open.json" "$RUN_DIR/resumed.json"
python3 "$RUN_DIR/assert_window_hours.py" resumed "$EXPECTED_DAY" "$EXPECTED_OPEN" "$EXPECTED_CLOSE" '' \
  < "$RUN_DIR/resumed.json"
echo '恢复接单通过。'
echo '窗口营业时间 HTTP 冒烟验收通过。'
