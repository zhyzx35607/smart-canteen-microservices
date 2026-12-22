#!/usr/bin/env python3
"""Run the isolated real-service allergen menu API smoke test."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SMOKE_SCRIPT = ROOT / "scripts" / "smoke_allergen_menu_filter.sh"


def usage() -> None:
    print("用法：python scripts/smoke_canteen_allergen_filter.py")
    print("启动隔离的本地样例服务，并通过真实菜单接口验证过敏原筛选。")


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] in {"-h", "--help"}:
        usage()
        return 0
    if len(sys.argv) != 1:
        usage()
        return 2
    if not SMOKE_SCRIPT.is_file():
        print(f"缺少菜单过敏原 API 冒烟脚本：{SMOKE_SCRIPT}", file=sys.stderr)
        return 1

    print("正在启动隔离的真实服务，通过 HTTP 验证今日菜单过敏原筛选。", flush=True)
    result = subprocess.run(["bash", str(SMOKE_SCRIPT)], cwd=ROOT, check=False)
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
