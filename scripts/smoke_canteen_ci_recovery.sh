#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo '运行 CI 后端 Maven 测试。'
echo '执行命令：cd canteen-backend && mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test'
(cd "$ROOT/canteen-backend" && \
  mvn -Daether.connector.http.retryHandler.count=5 \
    -Dmaven.wagon.http.retryHandler.count=5 test)

echo '运行隔离环境中的真实菜单 API 冒烟。'
bash "$ROOT/scripts/smoke-window-hours-api.sh"

echo '后端 CI 恢复验证通过。'
