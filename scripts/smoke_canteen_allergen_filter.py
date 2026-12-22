#!/usr/bin/env python3
"""Run the local or full-service allergen menu API smoke test."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
LOCAL_SMOKE_SCRIPT = ROOT / "scripts" / "smoke_local_allergen_menu.py"
REAL_SMOKE_SCRIPT = ROOT / "scripts" / "smoke_allergen_menu_filter.sh"


def usage() -> None:
    print("用法：python3 scripts/smoke_canteen_allergen_filter.py [--real-service]")
    print("默认启动仅依赖 Python 标准库的本地合成菜单 HTTP 服务并执行烟测。")
    print("--real-service 运行需要 Docker/Java/Maven 的完整真实服务烟测。")


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] in {"-h", "--help"}:
        usage()
        return 0
    if len(sys.argv) == 2 and sys.argv[1] == "--real-service":
        if not REAL_SMOKE_SCRIPT.is_file():
            print(f"缺少菜单过敏原 API 冒烟脚本：{REAL_SMOKE_SCRIPT}", file=sys.stderr)
            return 1
        print("正在启动隔离的真实服务，通过 HTTP 验证今日菜单过敏原筛选。", flush=True)
        return subprocess.run(["bash", str(REAL_SMOKE_SCRIPT)], cwd=ROOT, check=False).returncode
    if len(sys.argv) != 1:
        usage()
        return 2
    if not LOCAL_SMOKE_SCRIPT.is_file():
        print(f"缺少本地合成菜单烟测脚本：{LOCAL_SMOKE_SCRIPT}", file=sys.stderr)
        return 1
    print("正在启动无需外部服务或镜像的本地合成菜单 HTTP 烟测。", flush=True)
    return subprocess.run([sys.executable, str(LOCAL_SMOKE_SCRIPT)], cwd=ROOT, check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main())
