#!/usr/bin/env python3
"""复用真实服务 runner 验证全部 11 个营业及正式下单场景。"""

import argparse
import os
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[1]


def executable(value):
    resolved = shutil.which(value)
    if resolved is None:
        raise argparse.ArgumentTypeError(f"浏览器检查必须是存在且可执行的文件，收到 {value}")
    return str(Path(resolved).resolve())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--browser-check", type=executable,
        default=os.environ.get("CANTEEN_SMOKE_BROWSER_CHECK") or None,
        help="11 个 API 场景通过后执行此文件，也可设置 CANTEEN_SMOKE_BROWSER_CHECK。",
    )
    arguments = parser.parse_args()
    temporary_root = os.environ.get("TMPDIR")
    if not temporary_root or not Path(temporary_root).is_dir():
        parser.error("请将 TMPDIR 设置为已存在的目录，用于本次配置、缓存和日志。")
    environment = os.environ.copy()
    environment["TMPDIR"] = str(Path(temporary_root).resolve())
    if arguments.browser_check:
        environment["CANTEEN_SMOKE_BROWSER_CHECK"] = arguments.browser_check
    os.execvpe("bash", ["bash", str(ROOT / "scripts/smoke-window-hours-api.sh")], environment)


if __name__ == "__main__":
    main()
