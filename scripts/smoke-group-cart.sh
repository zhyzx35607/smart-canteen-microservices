#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
用法：bash scripts/smoke-group-cart.sh [选项]

启动隔离的真实后端与点餐前端环境，运行多人拼单 Playwright 冒烟验收。

选项：
  -h, --help  显示此帮助并退出
EOF
}

case "${1:-}" in
  -h|--help)
    usage
    exit 0
    ;;
  "")
    ;;
  *)
    printf '未知选项：%s\n' "$1" >&2
    usage >&2
    exit 2
    ;;
esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPEC="$ROOT/frontend/e2e/group-cart.spec.js"
LAUNCHER="$ROOT/scripts/smoke-dietary-menu.sh"
TEST_TITLE="${GROUP_CART_E2E_GREP:-多人拼单}"

if [[ ! -f "$SPEC" ]]; then
  echo "缺少多人拼单真实服务冒烟用例：$SPEC" >&2
  exit 1
fi

if ! python3 - "$SPEC" "$TEST_TITLE" <<'PY'
import re
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_text(encoding="utf-8")
needle = sys.argv[2]
titles = re.findall(r"\btest\s*\(\s*(['\"])(.*?)\1", source, flags=re.S)
if not any(needle in title for _, title in titles):
    print(f"多人拼单冒烟 spec 中没有标题包含“{needle}”的 Playwright 测试。", file=sys.stderr)
    raise SystemExit(1)
PY
then
  exit 1
fi

if ! grep -Fq 'docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down --remove-orphans -v' "$LAUNCHER"; then
  echo "隔离启动器未配置按项目清理 Compose 环境，拒绝启动多人拼单冒烟。" >&2
  exit 1
fi

echo "正在启动隔离的真实服务环境，运行多人拼单 Playwright 冒烟并在结束时清理本次 Compose 环境。"
SMOKE_E2E_GREP="$TEST_TITLE" \
SMOKE_VERIFY_DIETARY=0 \
SMOKE_FORCE_BUILD=1 \
CI=1 \
exec bash "$LAUNCHER"
