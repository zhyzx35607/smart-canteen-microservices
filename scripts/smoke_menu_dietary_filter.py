#!/usr/bin/env python3
"""Run the isolated real-service customer dietary-filter smoke test."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SPEC = ROOT / "frontend" / "e2e" / "menu-dietary-filter.spec.js"
LAUNCHER = ROOT / "scripts" / "smoke-dietary-menu.sh"
TEST_TITLE = "顾客菜单组合筛选素食、辣度和过敏原"
CLEANUP_COMMAND = 'docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down -v --remove-orphans'


def usage() -> None:
    print("用法：python scripts/smoke_menu_dietary_filter.py")
    print("启动隔离的真实服务环境，通过顾客菜单界面验收素食、辣度和过敏原组合筛选及空结果提示。")


def validate_prerequisites() -> None:
    if not SPEC.is_file():
        raise RuntimeError(f"缺少顾客菜单饮食筛选真实服务冒烟用例：{SPEC}")
    source = SPEC.read_text(encoding="utf-8")
    test_titles = re.findall(r"\btest\s*\(\s*(['\"])(.*?)\1", source, flags=re.S)
    if not any(title == TEST_TITLE for _, title in test_titles):
        raise RuntimeError(f"饮食筛选冒烟 spec 中没有标题为“{TEST_TITLE}”的 Playwright 测试。")

    if not LAUNCHER.is_file():
        raise RuntimeError(f"缺少隔离服务启动器：{LAUNCHER}")
    launcher_source = LAUNCHER.read_text(encoding="utf-8")
    if CLEANUP_COMMAND not in launcher_source:
        raise RuntimeError("隔离服务启动器未配置按项目清理 Compose 环境，拒绝启动饮食筛选冒烟。")


def run_smoke() -> int:
    try:
        validate_prerequisites()
    except (OSError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        return 1

    environment = os.environ.copy()
    environment["SMOKE_E2E_GREP"] = TEST_TITLE
    environment["SMOKE_VERIFY_DIETARY"] = "0"
    environment["SMOKE_FORCE_BUILD"] = "1"
    environment["CI"] = "1"

    if not environment.get("SMOKE_MAVEN_SETTINGS"):
        default_settings = ROOT / ".smoke-settings.xml"
        if default_settings.is_file():
            environment["SMOKE_MAVEN_SETTINGS"] = str(default_settings)

    print("正在启动隔离的真实服务环境，运行顾客菜单饮食筛选 Playwright 冒烟并清理本次 Compose 环境。", flush=True)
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
