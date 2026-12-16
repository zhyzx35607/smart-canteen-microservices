#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
用法：bash scripts/smoke_reorder.sh --local-demo

启动隔离的 Java 服务、依赖和前端，使用真实接口验证历史订单复购。
验证正常复购、价格变化、不可售菜品，以及预览和加入购物车期间订单数不变。

选项：
  --local-demo  运行本地浏览器冒烟验收
  -h, --help    显示此帮助
EOF
}

if [[ $# -eq 1 && ( "$1" == -h || "$1" == --help ) ]]; then
  usage
  exit 0
fi
if [[ $# -ne 1 || "$1" != --local-demo ]]; then
  usage >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

MAVEN_SETTINGS="${SMOKE_MAVEN_SETTINGS:-}"
if [[ -z "$MAVEN_SETTINGS" && -f "$ROOT/.smoke-settings.xml" ]]; then
  MAVEN_SETTINGS="$ROOT/.smoke-settings.xml"
fi

SMOKE_E2E_GREP="历史订单复购" \
SMOKE_VERIFY_DIETARY=0 \
SMOKE_FORCE_BUILD=1 \
SMOKE_MAVEN_SETTINGS="$MAVEN_SETTINGS" \
CI=1 \
exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
