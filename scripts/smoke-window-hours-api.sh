#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MENU_PID=""
ORDER_PID=""
PICKUP_PID=""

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
ROCKETMQ_IMAGE="${WINDOW_HOURS_ROCKETMQ_IMAGE:-apache/rocketmq:5.1.4}"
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
ORDER_PORT="$(free_port)"
PICKUP_PORT="$(free_port)"
NAMESRV_PORT="$(free_port)"
BROKER_PORT="$(free_port)"
MYSQL_CONTAINER="${PROJECT}-mysql"
MENU_URL="http://127.0.0.1:$MENU_PORT"
ORDER_URL="http://127.0.0.1:$ORDER_PORT"
PICKUP_URL="http://127.0.0.1:$PICKUP_PORT"
export MYSQL_CONTAINER MYSQL_PASSWORD INTERNAL_TOKEN MENU_URL ORDER_URL

cat > "$RUN_DIR/broker.conf" <<EOF
brokerClusterName = DefaultCluster
brokerName = broker-a
brokerId = 0
brokerRole = ASYNC_MASTER
flushDiskType = ASYNC_FLUSH
brokerIP1 = 127.0.0.1
listenPort = $BROKER_PORT
EOF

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
  mysql-data:
EOF

cleanup() {
  local status=$? teardown_status=0
  trap - EXIT INT TERM
  for pid in "$MENU_PID" "$ORDER_PID" "$PICKUP_PID"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  if [[ "$status" != 0 ]]; then
    for logfile in "$RUN_DIR"/canteen-*.log; do
      [[ -f "$logfile" ]] && tail -60 "$logfile" >&2 || true
    done
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" logs --tail 30 >&2 || true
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
  local url="$1" label="$2" logfile="$3" pid="$4" attempt
  for attempt in $(seq 1 360); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      printf '%s 已就绪\n' "$label"
      return 0
    fi
    if ! kill -0 "$pid" 2>/dev/null; then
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

start_service() {
  local module="$1" port="$2" fixed_at="${3:-}" jar
  jar="$ROOT/canteen-backend/$module/target/$module-1.0.0.jar"
  local clock_args=()
  if [[ -n "$fixed_at" ]]; then
    clock_args=(--spring.profiles.active=smoke --canteen.clock.fixed-at="$fixed_at")
  fi
  env \
    SERVER_ADDRESS=127.0.0.1 \
    SERVER_PORT="$port" \
    MYSQL_HOST=127.0.0.1 MYSQL_PORT="$MYSQL_PORT" MYSQL_USER=root MYSQL_PASSWORD="$MYSQL_PASSWORD" \
    REDIS_HOST=127.0.0.1 REDIS_PORT="$REDIS_PORT" \
    JWT_SECRET="$JWT_SECRET" INTERNAL_TOKEN="$INTERNAL_TOKEN" \
    ROCKETMQ_NAMESRV="127.0.0.1:$NAMESRV_PORT" \
    SPRING_CLOUD_NACOS_CONFIG_ENABLED=false \
    SPRING_CLOUD_NACOS_DISCOVERY_ENABLED=false \
    SPRING_CLOUD_NACOS_CONFIG_IMPORT_CHECK_ENABLED=false \
    java -Xms64m -Xmx256m -Djava.io.tmpdir="$RUN_DIR/java-tmp" \
      -Dcsp.sentinel.log.dir="$RUN_DIR/sentinel-logs" -jar "$jar" \
      "${clock_args[@]}" \
      --spring.cloud.openfeign.client.config.menuMerchantClient.url="$MENU_URL" \
      --spring.cloud.openfeign.client.config.menuDailyClient.url="$MENU_URL" \
      --spring.cloud.openfeign.client.config.menuDishClient.url="$MENU_URL" \
      --spring.cloud.openfeign.client.config.menuInventoryClient.url="$MENU_URL" \
      --spring.cloud.openfeign.client.config.menuStockClient.url="$MENU_URL" \
      --spring.cloud.openfeign.client.config.pickup-service.url="$PICKUP_URL" \
      >"$RUN_DIR/$module.log" 2>&1 &
  case "$module" in
    canteen-menu) MENU_PID="$!" ;;
    canteen-order) ORDER_PID="$!" ;;
    canteen-pickup) PICKUP_PID="$!" ;;
  esac
}
echo '正在启动隔离的 MySQL、Redis、RocketMQ 和真实菜单、订单、取餐服务。'
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d
MYSQL_CLIENT="mysql"
if ! docker exec "$MYSQL_CONTAINER" sh -c "command -v $MYSQL_CLIENT" >/dev/null 2>&1; then
  MYSQL_CLIENT="mariadb"
fi
export MYSQL_CLIENT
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

echo '正在构建当前工作区的菜单、订单、取餐服务。'
(cd "$ROOT/canteen-backend" && mvn --batch-mode --no-transfer-progress \
  -Dmaven.repo.local="$MAVEN_REPO" -DskipTests package -pl canteen-menu,canteen-order,canteen-pickup -am)

python3 "$ROOT/scripts/smoke_window_hours_api.py" setup
start_service canteen-pickup "$PICKUP_PORT"
wait_for_url "$PICKUP_URL/actuator/health" '取餐服务' "$RUN_DIR/canteen-pickup.log" "$PICKUP_PID"

for fixed_at in 10:59:59 11:00:00 11:29:59 11:30:00 13:00:00 14:00:00 17:00:00 20:00:00; do
  for pid in "$ORDER_PID" "$MENU_PID"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  start_service canteen-menu "$MENU_PORT" "2026-12-08T$fixed_at"
  start_service canteen-order "$ORDER_PORT" "2026-12-08T$fixed_at"
  wait_for_url "$MENU_URL/actuator/health" '菜单服务' "$RUN_DIR/canteen-menu.log" "$MENU_PID"
  wait_for_url "$ORDER_URL/actuator/health" '订单服务' "$RUN_DIR/canteen-order.log" "$ORDER_PID"
  python3 "$ROOT/scripts/smoke_window_hours_api.py" "$fixed_at"
done
echo '真实菜单与正式下单接口全部 11 个营业边界场景通过。'
