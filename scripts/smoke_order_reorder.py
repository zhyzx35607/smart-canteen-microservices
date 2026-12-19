#!/usr/bin/env python3
"""Run the isolated real-service order reorder and customer UI smoke test."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SPEC = ROOT / "frontend" / "e2e" / "order-again.spec.js"
LAUNCHER = ROOT / "scripts" / "smoke-dietary-menu.sh"
TEST_TITLE = "真实服务完成历史订单复购，提示涨价与售罄并进入原购物车结算流程"
CLEANUP_COMMAND = 'docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down -v --remove-orphans'


def usage() -> None:
    print("用法：python scripts/smoke_order_reorder.py")
    print("启动隔离的本地服务环境，通过真实顾客界面验收历史订单复购流程。")


def validate_prerequisites() -> None:
    if not SPEC.is_file():
        raise RuntimeError(f"缺少历史订单复购真实服务冒烟用例：{SPEC}")
    source = SPEC.read_text(encoding="utf-8")
    test_titles = re.findall(r"\btest\s*\(\s*(['\"])(.*?)\1", source, flags=re.S)
    if not any(title == TEST_TITLE for _, title in test_titles):
        raise RuntimeError(f"历史订单复购冒烟 spec 中没有标题为“{TEST_TITLE}”的 Playwright 测试。")

    if not LAUNCHER.is_file():
        raise RuntimeError(f"缺少隔离服务启动器：{LAUNCHER}")
    launcher_source = LAUNCHER.read_text(encoding="utf-8")
    if CLEANUP_COMMAND not in launcher_source:
        raise RuntimeError("隔离服务启动器未配置按项目清理 Compose 环境，拒绝启动历史订单复购冒烟。")


def run_smoke() -> int:
    try:
        validate_prerequisites()
    except (OSError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        return 1

    environment = os.environ.copy()
    environment["SMOKE_E2E_GREP"] = "历史订单复购"
    environment["SMOKE_VERIFY_DIETARY"] = "0"
    environment["SMOKE_FORCE_BUILD"] = "1"
    environment["CI"] = "1"

    if not environment.get("SMOKE_MAVEN_SETTINGS"):
        default_settings = ROOT / ".smoke-settings.xml"
        if default_settings.is_file():
            environment["SMOKE_MAVEN_SETTINGS"] = str(default_settings)

    print("正在启动隔离的真实服务环境，运行历史订单复购 Playwright 冒烟并在结束时清理本次 Compose 环境。", flush=True)
    result = subprocess.run(["bash", str(LAUNCHER)], cwd=ROOT, env=environment, check=False)
    return result.returncode


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] in {"-h", "--help"}:
        usage()
        return 0
    if len(sys.argv) != 1:
        usage()
        return 2
    return run_smoke()


if __name__ == "__main__":
    raise SystemExit(main())
