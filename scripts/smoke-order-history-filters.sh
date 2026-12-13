#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SMOKE_E2E_GREP="订单历史日期与状态筛选" SMOKE_VERIFY_DIETARY=0 exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
