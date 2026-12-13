#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SMOKE_API_ONLY=1 \
SMOKE_VERIFY_DIETARY=0 \
SMOKE_FORCE_BUILD=1 \
exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
