#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SMOKE_E2E_GREP='商家保存过敏原后，学生可筛选并恢复默认菜单' \
SMOKE_VERIFY_DIETARY=0 exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
