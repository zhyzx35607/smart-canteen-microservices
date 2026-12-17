#!/usr/bin/env python3
"""运行基于 H2 的营业时间 HTTP 恢复验收测试。"""

import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "canteen-backend"
TEST_CLASS = "WindowHoursHttpSmokeTest"


def announce(message):
    print(message, flush=True)


def usage():
    announce("用法：python3 scripts/smoke_canteen_hours_recovery.py")
    announce("可选环境变量：TMPDIR（临时验收目录根路径）。")


def main(arguments):
    if arguments:
        usage()
        return 0 if arguments in (["--help"], ["-h"]) else 2

    temporary_root = Path(os.environ.get("TMPDIR", tempfile.gettempdir())).expanduser().resolve()
    try:
        temporary_root.mkdir(parents=True, exist_ok=True)
        acceptance_directory = Path(
            tempfile.mkdtemp(prefix="canteen-hours-recovery-", dir=temporary_root)
        )
        maven_repository = temporary_root / "maven-repository"
        java_temporary_directory = acceptance_directory / "java-tmp"
        temporary_home = acceptance_directory / "home"
        sentinel_log_directory = acceptance_directory / "sentinel-logs"
        process_temporary_directory = acceptance_directory / "tmp"
        for directory in (
            maven_repository,
            java_temporary_directory,
            temporary_home,
            sentinel_log_directory,
            process_temporary_directory,
        ):
            directory.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        announce(f"无法创建临时验收目录：{error}")
        return 1

    log_path = acceptance_directory / "maven-test.log"
    exit_path = acceptance_directory / "exit-code.txt"
    environment = os.environ.copy()
    environment["HOME"] = str(temporary_home)
    environment["TMPDIR"] = str(process_temporary_directory)

    jvm_options = [
        f"-Duser.home={temporary_home}",
        f"-Djava.io.tmpdir={java_temporary_directory}",
        f"-Dcsp.sentinel.log.dir={sentinel_log_directory}",
    ]
    existing_maven_options = environment.get("MAVEN_OPTS", "").strip()
    environment["MAVEN_OPTS"] = " ".join(
        part for part in (existing_maven_options, " ".join(shlex.quote(option) for option in jvm_options)) if part
    )

    command = [
        "mvn",
        "--batch-mode",
        "--no-transfer-progress",
        f"-Dmaven.repo.local={maven_repository}",
        *jvm_options,
        "-pl",
        "canteen-menu",
        "-am",
        f"-Dtest={TEST_CLASS}",
        "-Dsurefire.failIfNoSpecifiedTests=false",
        "test",
    ]

    announce("正在运行基于 H2 的营业时间 HTTP 恢复验收测试。")
    announce(f"完整 Maven 输出将保存至：{log_path}")
    exit_code = 1
    try:
        with log_path.open("w", encoding="utf-8") as output:
            result = subprocess.run(command, cwd=BACKEND, env=environment, stdout=output,
                                    stderr=subprocess.STDOUT, check=False)
        exit_code = result.returncode
    except KeyboardInterrupt:
        announce("验收测试已中断。")
        exit_code = 130
    except OSError as error:
        announce(f"无法启动 Maven 验收测试：{error}")
        exit_code = 127 if isinstance(error, FileNotFoundError) else 1
    finally:
        exit_path.write_text(f"{exit_code}\n", encoding="utf-8")

    announce(f"Maven 验收测试退出码：{exit_code}（已写入 {exit_path}）")
    announce(f"验收日志保留于：{log_path}")
    return exit_code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
