#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

export SMOKE_VERIFY_DIETARY=0
export SMOKE_FORCE_BUILD="${SMOKE_FORCE_BUILD:-1}"
export SMOKE_API_RUNNER="$ROOT/scripts/smoke-window-hours-api.py"

echo "正在启动隔离的本地服务环境，执行窗口营业时间 API 验收。"
exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
