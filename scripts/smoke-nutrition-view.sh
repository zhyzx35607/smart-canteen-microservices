#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPEC="$ROOT/frontend/e2e/menu-explorer.spec.js"
LAUNCHER="$ROOT/scripts/smoke-dietary-menu.sh"
TEST_TITLE="商家录入多道菜营养信息后，学生查看详情并核对购物车单项与整餐营养"

if [[ ! -f "$SPEC" ]]; then
  echo "缺少菜品营养信息真实服务用例：$SPEC" >&2
  exit 1
fi

python3 - "$SPEC" "$TEST_TITLE" <<'PY'
import re
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_text(encoding="utf-8")
needle = sys.argv[2]
titles = re.findall(r"\btest\s*\(\s*(['\"])(.*?)\1", source, flags=re.S)
if not any(needle in title for _, title in titles):
    print(f"营养信息冒烟 spec 中没有标题包含“{needle}”的 Playwright 测试。", file=sys.stderr)
    raise SystemExit(1)
PY

if ! grep -Fq 'docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down --remove-orphans -v' "$LAUNCHER"; then
  echo "隔离启动器未配置按项目清理 Compose 环境，拒绝启动营养信息冒烟。" >&2
  exit 1
fi

echo "正在启动隔离的真实服务环境，运行菜品营养详情和购物车合计 Playwright 冒烟，并在结束时清理本次 Compose 环境。"
SMOKE_E2E_GREP="$TEST_TITLE" \
SMOKE_VERIFY_DIETARY=0 \
SMOKE_FORCE_BUILD=1 \
CI=1 \
exec bash "$LAUNCHER"
