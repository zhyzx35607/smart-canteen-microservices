#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_ID="$(date +%s)-$$"
PROJECT="dietary-menu-smoke-${RUN_ID}"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dietary-menu-smoke.XXXXXX")"
TMPDIR="$RUN_DIR/tmp"
COMPOSE_FILE="$RUN_DIR/compose.yaml"
FRONTEND_DIR="$RUN_DIR/frontend"
SMOKE_API_RUNNER="${SMOKE_API_RUNNER:-}"
SMOKE_EVIDENCE_DIR="${SMOKE_EVIDENCE_DIR:-}"
JAVA_BIN="${SMOKE_JAVA_BIN:-java}"
SERVICE_PIDS=()
MENU_PID=""

if [[ -n "$SMOKE_API_RUNNER" ]]; then
  unset DIETARY_NACOS_ADDR DIETARY_ROCKETMQ_NAMESRV
fi

cat > "$COMPOSE_FILE" <<'EOF'
services: {}
EOF

cleanup() {
  local status=$? teardown_status=0 evidence_status=0 run_dir_removed=false
  trap - EXIT INT TERM
  for pid in "${SERVICE_PIDS[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  for pid in "${SERVICE_PIDS[@]}"; do
    wait "$pid" 2>/dev/null || true
  done

  if [[ -n "$SMOKE_EVIDENCE_DIR" ]]; then
    mkdir -p "$SMOKE_EVIDENCE_DIR/startup-logs"
    for source in "$RUN_DIR"/canteen-*.log; do
      [[ -f "$source" ]] || continue
      destination="$SMOKE_EVIDENCE_DIR/startup-logs/$(basename "$source")"
      if ! python3 - "$source" "$destination" <<'PY'
import os
import sys
from pathlib import Path

content = Path(sys.argv[1]).read_text(encoding="utf-8", errors="replace")
for name in ("MYSQL_PASSWORD", "JWT_SECRET", "INTERNAL_TOKEN"):
    secret = os.environ.get(name)
    if secret:
        content = content.replace(secret, "[REDACTED]")
Path(sys.argv[2]).write_text(content, encoding="utf-8")
PY
      then
        evidence_status=1
        printf '无法保存启动日志：%s\n' "$source" >&2
      fi
    done
  fi

  if ! command -v docker >/dev/null 2>&1; then
    teardown_status=127
  elif docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down -v --remove-orphans >/dev/null; then
    run_dir_removed=true
  else
    teardown_status=$?
  fi

  if [[ "$teardown_status" == 0 ]]; then
    rm -rf "$RUN_DIR"
  else
    printf 'Compose 清理失败，临时配置已保留：%s\n' "$COMPOSE_FILE" >&2
    printf '可重试：docker compose -p %q -f %q down -v --remove-orphans\n' "$PROJECT" "$COMPOSE_FILE" >&2
    if [[ "$status" == 0 ]]; then
      status="$teardown_status"
    fi
  fi

  if [[ "$evidence_status" != 0 && "$status" == 0 ]]; then
    status="$evidence_status"
  fi
  if [[ -n "$SMOKE_EVIDENCE_DIR" ]]; then
    mkdir -p "$SMOKE_EVIDENCE_DIR"
    printf 'exit_status=%s\ncompose_cleanup=%s\nrun_dir_removed=%s\n' \
      "$status" "$([[ "$teardown_status" == 0 ]] && echo success || echo failed)" \
      "$run_dir_removed" >"$SMOKE_EVIDENCE_DIR/cleanup-result.txt"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$TMPDIR"
export TMPDIR
for command_name in docker mvn python3 curl openssl; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "缺少运行依赖：$command_name" >&2
    exit 127
  fi
done
if ! command -v "$JAVA_BIN" >/dev/null 2>&1; then
  echo "缺少 Java 启动命令：$JAVA_BIN" >&2
  exit 127
fi
SMOKE_E2E_GREP="${SMOKE_E2E_GREP:-商家标注经忌口筛选进入购物车并完成下单取餐}"
SMOKE_VERIFY_DIETARY="${SMOKE_VERIFY_DIETARY:-1}"
SMOKE_MAVEN_REPO="${SMOKE_MAVEN_REPO:-$RUN_DIR/maven-repo}"
NACOS_IMAGE="${DIETARY_NACOS_IMAGE:-nacos/nacos-server:v2.3.2-slim}"
MYSQL_IMAGE="${DIETARY_MYSQL_IMAGE:-mysql:8.0}"
REDIS_IMAGE="${DIETARY_REDIS_IMAGE:-redis:7-alpine}"
ROCKETMQ_IMAGE="${DIETARY_ROCKETMQ_IMAGE:-apache/rocketmq:5.1.4}"
SERVICE_PIDS=()
MENU_PID=""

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
do NACOS_HTTP_PORT="$(free_port)"; done
NACOS_GRPC_PORT="$((NACOS_HTTP_PORT + 1000))"
NAMESRV_PORT="$(free_port)"
BROKER_PORT="$(free_port)"
EXTERNAL_NACOS_ADDR="${DIETARY_NACOS_ADDR:-}"
EXTERNAL_ROCKETMQ_NAMESRV="${DIETARY_ROCKETMQ_NAMESRV:-}"
NACOS_ADDR="${EXTERNAL_NACOS_ADDR:-127.0.0.1:$NACOS_HTTP_PORT}"
NACOS_HTTP_BASE="http://$NACOS_ADDR"
ROCKETMQ_NAMESRV="${EXTERNAL_ROCKETMQ_NAMESRV:-127.0.0.1:$NAMESRV_PORT}"
USE_EXTERNAL_NACOS=0
USE_EXTERNAL_ROCKETMQ=0
[[ -n "$EXTERNAL_NACOS_ADDR" ]] && USE_EXTERNAL_NACOS=1
[[ -n "$EXTERNAL_ROCKETMQ_NAMESRV" ]] && USE_EXTERNAL_ROCKETMQ=1
GATEWAY_PORT="$(free_port)"
USER_PORT="$(free_port)"
MENU_PORT="$(free_port)"
ORDER_PORT="$(free_port)"
PICKUP_PORT="$(free_port)"
WEB_PORT="$(free_port)"
export MYSQL_PORT REDIS_PORT NACOS_HTTP_PORT NACOS_GRPC_PORT NAMESRV_PORT BROKER_PORT
export MYSQL_PASSWORD="${MYSQL_PASSWORD:-$(openssl rand -hex 24)}"
export JWT_SECRET="${JWT_SECRET:-$(openssl rand -base64 48 | tr -d '\n')}"
export INTERNAL_TOKEN="${INTERNAL_TOKEN:-$(openssl rand -hex 32)}"
export ROOT

cat > "$RUN_DIR/broker.conf" <<EOF
brokerClusterName = DefaultCluster
brokerName = broker-a
brokerId = 0
deleteWhen = 04
fileReservedTime = 48
brokerRole = ASYNC_MASTER
flushDiskType = ASYNC_FLUSH
brokerIP1 = 127.0.0.1
listenPort = $BROKER_PORT
EOF

cat > "$COMPOSE_FILE" <<EOF
services:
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
  rocketmq-namesrv:
    image: ${ROCKETMQ_IMAGE}
    container_name: ${PROJECT}-rocketmq-namesrv
    mem_limit: 384m
    environment:
      JAVA_OPT_EXT: "-Xms128m -Xmx256m -Xmn64m -XX:MaxDirectMemorySize=64m"
    ports:
      - "127.0.0.1:${NAMESRV_PORT}:9876"
    command: sh mqnamesrv
  rocketmq-broker:
    image: ${ROCKETMQ_IMAGE}
    container_name: ${PROJECT}-rocketmq-broker
    mem_limit: 768m
    environment:
      NAMESRV_ADDR: rocketmq-namesrv:9876
      JAVA_OPT_EXT: "-Xms256m -Xmx512m -Xmn128m -XX:MaxDirectMemorySize=128m -XX:-AlwaysPreTouch"
    ports:
      - "127.0.0.1:${BROKER_PORT}:${BROKER_PORT}"
    volumes:
      - "$RUN_DIR/broker.conf:/home/rocketmq/rocketmq-5.1.4/conf/broker.conf:ro"
    command: sh mqbroker -n rocketmq-namesrv:9876 -c /home/rocketmq/rocketmq-5.1.4/conf/broker.conf
    depends_on:
      - rocketmq-namesrv
volumes:
  nacos-data:
  mysql-data:
EOF

wait_for_url() {
  local url="$1" label="$2" logfile="${3:-}" max_attempts="${4:-120}" container="${5:-}" pid="${6:-}" attempt child_status
  for attempt in $(seq 1 "$max_attempts"); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      echo "$label 已就绪"
      return 0
    fi
    if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
      child_status=0
      wait "$pid" || child_status=$?
      [[ -n "$logfile" ]] && tail -80 "$logfile" >&2 || true
      echo "$label 进程已提前退出，退出码：$child_status。" >&2
      return 1
    fi
    if [[ -n "$container" && "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null || true)" != true ]]; then
      docker logs --tail 30 "$container" >&2 || true
      echo "$label 容器已退出，无法继续启动服务。" >&2
      return 1
    fi
    sleep 2
  done
  [[ -n "$logfile" ]] && tail -80 "$logfile" >&2 || true
  echo "等待 $label 就绪超时：$url" >&2
  return 1
}

start_service() {
  local module="$1" port="$2" label
  case "$module" in
    canteen-user) label="用户服务" ;;
    canteen-menu) label="菜单服务" ;;
    canteen-order) label="订单服务" ;;
    canteen-pickup) label="取餐服务" ;;
    canteen-gateway) label="网关服务" ;;
  esac
  local jar="$ROOT/canteen-backend/$module/target/$module-1.0.0.jar"
  if [[ ! -f "$jar" ]]; then
    echo "缺少已打包的服务：$jar" >&2
    return 1
  fi
  env \
    SERVER_PORT="$port" \
    NACOS_ADDR="$NACOS_ADDR" \
    NACOS_NAMESPACE="" \
    SPRING_CLOUD_NACOS_DISCOVERY_IP="127.0.0.1" \
    MYSQL_HOST=127.0.0.1 MYSQL_PORT="$MYSQL_PORT" MYSQL_USER=root MYSQL_PASSWORD="$MYSQL_PASSWORD" \
    REDIS_HOST=127.0.0.1 REDIS_PORT="$REDIS_PORT" \
    ROCKETMQ_NAMESRV="$ROCKETMQ_NAMESRV" \
    JWT_SECRET="$JWT_SECRET" INTERNAL_TOKEN="$INTERNAL_TOKEN" \
    "$JAVA_BIN" -Xms64m -Xmx256m -Djava.io.tmpdir="$RUN_DIR/java-tmp" \
      -Dcsp.sentinel.log.dir="$RUN_DIR/sentinel-logs" -jar "$jar" >"$RUN_DIR/$module.log" 2>&1 &
  local service_pid=$!
  SERVICE_PIDS+=("$service_pid")
  if [[ "$module" == "canteen-menu" ]]; then MENU_PID="${SERVICE_PIDS[${#SERVICE_PIDS[@]}-1]}"; fi
  wait_for_url "http://127.0.0.1:$port/actuator/health" "$label" "$RUN_DIR/$module.log" 360 "" "$service_pid"
}

stop_menu_service() {
  [[ -n "$MENU_PID" ]] || return 0
  kill "$MENU_PID" 2>/dev/null || true
  wait "$MENU_PID" 2>/dev/null || true
  local remaining=() pid
  for pid in "${SERVICE_PIDS[@]}"; do
    [[ "$pid" == "$MENU_PID" ]] || remaining+=("$pid")
  done
  SERVICE_PIDS=("${remaining[@]}")
  MENU_PID=""
}

echo "正在启动隔离的本地服务环境，执行真实浏览器冒烟验收。"
if [[ "$USE_EXTERNAL_NACOS" == 0 ]]; then
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d nacos
  wait_for_url "$NACOS_HTTP_BASE/nacos/v1/console/health/readiness" "Nacos 注册中心" "" 360 "$PROJECT-nacos"
else
  echo "正在复用 $NACOS_ADDR 的 Nacos；仅当 common.yaml 与仓库内容一致时才会继续。"
  wait_for_url "$NACOS_HTTP_BASE/nacos/v1/console/health/readiness" "Nacos 注册中心" "" 60
  curl -fsS -G "$NACOS_HTTP_BASE/nacos/v1/cs/configs" \
    --data-urlencode "dataId=common.yaml" \
    --data-urlencode "group=DEFAULT_GROUP" >"$RUN_DIR/existing-common.yaml"
  if ! cmp -s "$ROOT/canteen-backend/scripts/common.yaml" "$RUN_DIR/existing-common.yaml"; then
    echo "现有 Nacos 的 common.yaml 与仓库配置不同；为避免覆盖共享配置，已停止验收。" >&2
    exit 1
  fi
fi
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d mysql
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d redis
if [[ "$USE_EXTERNAL_ROCKETMQ" == 0 ]]; then
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d rocketmq-namesrv
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d rocketmq-broker
else
  echo "正在复用现有 RocketMQ：$ROCKETMQ_NAMESRV。"
fi
for attempt in $(seq 1 120); do
  if docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "${PROJECT}-mysql" mysql -uroot -N -B -e \
    "SELECT COUNT(*) FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE();" \
    2>/dev/null | rg -q '^[1-9][0-9]*$'; then
    break
  fi
  sleep 2
done
MENU_COUNT="$(docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "${PROJECT}-mysql" mysql -uroot -N -B -e \
  "SELECT COUNT(*) FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE();")"
if [[ ! "$MENU_COUNT" =~ ^[1-9][0-9]*$ ]]; then
  echo "等待 MySQL 认证初始化当日菜单失败（查询结果：$MENU_COUNT）。" >&2
  docker logs --tail 80 "${PROJECT}-mysql" >&2 || true
  exit 1
fi
docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "${PROJECT}-mysql" mysql -uroot -N -B -e \
  "SELECT CONCAT('MySQL 日期/时区：', CURDATE(), ' / ', @@session.time_zone, '；今日演示菜单数：', COUNT(*)) FROM canteen_menu.daily_menu WHERE merchant_id=1 AND biz_date=CURDATE();"

if [[ "$USE_EXTERNAL_NACOS" == 0 ]]; then
  curl -fsS -X POST "$NACOS_HTTP_BASE/nacos/v1/cs/configs" \
    --data-urlencode "dataId=common.yaml" \
    --data-urlencode "group=DEFAULT_GROUP" \
    --data-urlencode "content@$ROOT/canteen-backend/scripts/common.yaml" >/dev/null
fi

mkdir -p "$RUN_DIR/java-tmp"
export ROCKETMQ_NAMESRV
echo "正在打包 Java 服务。"
if [[ "${SMOKE_FORCE_BUILD:-0}" == 1 \
  || ! -f "$ROOT/canteen-backend/canteen-user/target/canteen-user-1.0.0.jar" \
  || ! -f "$ROOT/canteen-backend/canteen-menu/target/canteen-menu-1.0.0.jar" \
  || ! -f "$ROOT/canteen-backend/canteen-order/target/canteen-order-1.0.0.jar" \
  || ! -f "$ROOT/canteen-backend/canteen-pickup/target/canteen-pickup-1.0.0.jar" \
  || ! -f "$ROOT/canteen-backend/canteen-gateway/target/canteen-gateway-1.0.0.jar" ]]; then
  (cd "$ROOT/canteen-backend" && mvn --batch-mode --no-transfer-progress \
    -Dmaven.repo.local="$SMOKE_MAVEN_REPO" -DskipTests package)
else
  echo "使用已打包的 Java 服务。"
fi

start_service canteen-user "$USER_PORT"
start_service canteen-menu "$MENU_PORT"
start_service canteen-order "$ORDER_PORT"
start_service canteen-pickup "$PICKUP_PORT"
start_service canteen-gateway "$GATEWAY_PORT"
wait_for_url "http://127.0.0.1:$GATEWAY_PORT/api/menu/daily?merchantId=1" "网关菜单接口"

if [[ -n "$SMOKE_API_RUNNER" ]]; then
  if [[ ! -f "$SMOKE_API_RUNNER" ]]; then
    echo "找不到 API 冒烟 runner：$SMOKE_API_RUNNER" >&2
    exit 1
  fi
  echo "正在运行窗口营业时间 API 冒烟验收。"
  E2E_API_BASE_URL="http://127.0.0.1:$GATEWAY_PORT" \
    MYSQL_CONTAINER="${PROJECT}-mysql" \
    python3 "$SMOKE_API_RUNNER"
  echo "窗口营业时间 API 冒烟验收通过。"
  exit 0
fi

export E2E_API_BASE_URL="http://127.0.0.1:$GATEWAY_PORT"
export E2E_WEB_PORT="$WEB_PORT"
export MYSQL_CONTAINER="${PROJECT}-mysql"
export npm_config_cache="${NPM_CONFIG_CACHE:-$RUN_DIR/npm-cache}"
export VITE_API_BASE="$E2E_API_BASE_URL"

echo "正在准备隔离的前端测试目录。"
python3 - "$ROOT/frontend" "$FRONTEND_DIR" <<'PY'
import shutil
import sys

ignored = {"node_modules", ".npm-cache", "dist", "test-results", "playwright-report", "coverage"}
shutil.copytree(sys.argv[1], sys.argv[2], ignore=lambda _path, names: ignored.intersection(names))
fixture_dir = sys.argv[2] + "/../dietary-menu"
shutil.copytree(sys.argv[1] + "/../dietary-menu", fixture_dir)
PY
echo "正在安装前端依赖。"
(cd "$FRONTEND_DIR" && npm ci --no-audit --no-fund)
PLAYWRIGHT_CHROMIUM_PATH="$(cd "$FRONTEND_DIR" && node --input-type=module -e 'import { chromium } from "@playwright/test"; process.stdout.write(chromium.executablePath())')"
if [[ ! -x "$PLAYWRIGHT_CHROMIUM_PATH" ]]; then
  echo "未找到 Playwright Chromium：$PLAYWRIGHT_CHROMIUM_PATH。请先安装 Chromium，或设置 PLAYWRIGHT_BROWSERS_PATH 指向已有浏览器。" >&2
  exit 1
fi
echo "正在运行真实服务浏览器流程：$SMOKE_E2E_GREP。"
PLAYWRIGHT_TRACE_ARGS=()
if [[ -n "${SMOKE_TRACE:-}" ]]; then
  PLAYWRIGHT_TRACE_ARGS=(--trace "$SMOKE_TRACE")
fi
PLAYWRIGHT_OUTPUT_ARGS=()
if [[ -n "${SMOKE_OUTPUT_DIR:-}" ]]; then
  PLAYWRIGHT_OUTPUT_ARGS=(--output "$SMOKE_OUTPUT_DIR")
fi
(cd "$FRONTEND_DIR" && DIETARY_KEEP_SAMPLE=1 npm run test:e2e -- --grep "$SMOKE_E2E_GREP" "${PLAYWRIGHT_TRACE_ARGS[@]}" "${PLAYWRIGHT_OUTPUT_ARGS[@]}")
if [[ -n "${SMOKE_TRACE:-}" ]]; then
  echo "浏览器操作记录已保存在：${SMOKE_OUTPUT_DIR:-frontend/test-results/}"
fi

if [[ "$SMOKE_VERIFY_DIETARY" == 1 ]]; then
  echo "正在重启菜单服务并核对已保存的标注。"
  stop_menu_service
  start_service canteen-menu "$MENU_PORT"
  curl -fsS "http://127.0.0.1:$GATEWAY_PORT/api/menu/daily?merchantId=1" | python3 -c '
import json, sys
body = json.load(sys.stdin)
assert body.get("code") == 0, body
items = {int(item["dishId"]): item for item in body["data"]["items"]}
peanut = items[8]
clear = items[1]
unknown = items[3]
assert peanut.get("allergenInfoProvided") is True and "花生" in (peanut.get("allergens") or ""), peanut
assert clear.get("allergenInfoProvided") is True and "花生" not in (clear.get("allergens") or ""), clear
assert unknown.get("allergenInfoProvided") is False, unknown
print("菜单服务重启后，含花生、已声明不含花生和信息未提供的标注均已保留。")
'
fi
