#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SMOKE_E2E_GREP="复购预览 API" SMOKE_VERIFY_DIETARY=0 exec bash "$ROOT/scripts/smoke-dietary-menu.sh"
