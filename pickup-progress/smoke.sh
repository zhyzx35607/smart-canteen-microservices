#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export SMOKE_E2E_GREP="${SMOKE_E2E_GREP:-取餐码}"
export SMOKE_VERIFY_DIETARY=0

exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
