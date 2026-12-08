#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# 复用隔离的真实服务启动器，只运行窗口营业时间浏览器流程。
export SMOKE_E2E_GREP="${WINDOW_HOURS_E2E_GREP:-窗口营业时间}"
export SMOKE_VERIFY_DIETARY=0
# 强制启动连接本次隔离服务环境的前端。
export CI=1

echo "正在启动隔离的本地服务环境，执行窗口营业时间商家端与学生端联动验收。"
exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
