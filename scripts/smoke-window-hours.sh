#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# 复用隔离的真实服务启动器，只运行窗口营业时间浏览器流程。
export SMOKE_E2E_GREP="${WINDOW_HOURS_E2E_GREP:-窗口营业时间}"
export SMOKE_VERIFY_DIETARY=0
# 营业时间验收必须运行当前工作区代码，避免复用上次生成的服务包。
export SMOKE_FORCE_BUILD=1
# 强制启动连接本次隔离服务环境的前端。
export CI=1
# 保存真实浏览器操作轨迹，供冒烟验收后复核。
export SMOKE_TRACE=on
export SMOKE_OUTPUT_DIR="${WINDOW_HOURS_TRACE_DIR:-$ROOT/frontend/test-results/window-hours-smoke}"

echo "正在启动隔离的本地服务环境，执行窗口营业时间商家端与学生端联动验收。"
exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
