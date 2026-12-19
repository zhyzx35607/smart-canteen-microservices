#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EVIDENCE_DIR="${REORDER_EVIDENCE_DIR:-$ROOT/order-again/evidence}"
mkdir -p "$EVIDENCE_DIR"
export REORDER_EVIDENCE_DIR="$(cd "$EVIDENCE_DIR" && pwd)"
export REORDER_EVIDENCE_HEAD_SHA="$(git -C "$ROOT" rev-parse HEAD)"
unset SMOKE_SKIP_FRONTEND

printf '验收提交：%s\n' "$REORDER_EVIDENCE_HEAD_SHA"
printf '浏览器证据目录：%s\n' "$REORDER_EVIDENCE_DIR"
exec bash "$ROOT/scripts/smoke_reorder.sh" --local-demo
