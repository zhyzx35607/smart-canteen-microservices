#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/order-again-smoke.XXXXXX")"
E2E_API_BASE_URL="${E2E_API_BASE_URL:-http://localhost:8080}"
MYSQL_CONTAINER="${MYSQL_CONTAINER:-canteen-mysql}"

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  rm -rf "$RUN_DIR"
  exit "$status"
}
trap cleanup EXIT INT TERM

if [[ -z "${MYSQL_PASSWORD:-}" ]]; then
  echo "请设置 MYSQL_PASSWORD，供脚本连接本地 canteen-mysql 容器。" >&2
  exit 1
fi

for command_name in curl docker npm node; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "缺少命令：$command_name" >&2
    exit 1
  fi
done

echo "检查本地 Java 网关和 MySQL。"
curl -fsS "$E2E_API_BASE_URL/api/menu/daily?merchantId=1" >/dev/null
docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" mysqladmin ping -h localhost --silent >/dev/null
docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" "$MYSQL_CONTAINER" \
  mysql -uroot -D canteen_order < "$ROOT/canteen-backend/canteen-order/src/main/resources/db/V006__user_favorite_dish.sql"

if [[ ! -x "$ROOT/frontend/node_modules/.bin/playwright" ]]; then
  echo "安装前端测试依赖。"
  (cd "$ROOT/frontend" && npm ci --no-audit --no-fund)
fi

PLAYWRIGHT_CHROMIUM_PATH="$(cd "$ROOT/frontend" && node --input-type=module -e 'import { chromium } from "@playwright/test"; process.stdout.write(chromium.executablePath())')"
if [[ ! -x "$PLAYWRIGHT_CHROMIUM_PATH" ]]; then
  echo "找不到 Playwright Chromium：$PLAYWRIGHT_CHROMIUM_PATH。请先安装浏览器，或设置 PLAYWRIGHT_BROWSERS_PATH。" >&2
  exit 1
fi

export E2E_API_BASE_URL MYSQL_CONTAINER
export VITE_API_BASE="$E2E_API_BASE_URL"
echo "运行真实服务和浏览器复购流程。"
(cd "$ROOT/frontend" && npm run test:e2e -- --grep "真实服务支持按账号收藏" --output "$RUN_DIR/results")
