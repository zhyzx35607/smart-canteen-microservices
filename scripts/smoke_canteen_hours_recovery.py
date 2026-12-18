#!/usr/bin/env python3
"""运行基于 H2 的营业时间 HTTP 恢复验收测试。"""

import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ElementTree


ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "canteen-backend"
TEST_CLASS = "WindowHoursHttpSmokeTest"
TEST_CLASSNAME = "com.canteen.menu.WindowHoursHttpSmokeTest"


def announce(message):
    print(message, flush=True)


def usage():
    announce("用法：python3 scripts/smoke_canteen_hours_recovery.py")
    announce("可选环境变量：TMPDIR（临时验收目录根路径）。")


def is_target_testcase(testcase):
    classname = testcase.get("classname", "")
    return classname == TEST_CLASSNAME or (
        classname.startswith(f"{TEST_CLASSNAME}(") and classname.endswith(")")
    )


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
    boundary_results_path = acceptance_directory / "boundary-results.txt"
    reports_directory = acceptance_directory / "surefire-reports"
    reports_directory.mkdir(parents=True, exist_ok=True)
    report_name_suffix = acceptance_directory.name.replace("-", "_")
    module_reports_directory = BACKEND / "canteen-menu" / "target" / "surefire-reports"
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
        f"-Dsurefire.reportNameSuffix={report_name_suffix}",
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

    boundary_lines = []
    if log_path.exists():
        boundary_lines = [
            line.rstrip("\n")
            for line in log_path.read_text(encoding="utf-8", errors="replace").splitlines()
            if "WINDOW_HOURS_HTTP_PASS " in line or "WINDOW_HOURS_HTTP_REJECT " in line
        ]
    boundary_results_path.write_text(
        ("\n".join(boundary_lines) + "\n") if boundary_lines else "",
        encoding="utf-8",
    )

    if module_reports_directory.exists():
        for report_path in module_reports_directory.glob(f"*{report_name_suffix}*"):
            if report_path.is_file():
                shutil.copy2(report_path, reports_directory / report_path.name)

    report_errors = []
    matching_reports = []
    for report_path in sorted(reports_directory.glob("TEST-*.xml")):
        try:
            report = ElementTree.parse(report_path).getroot()
        except ElementTree.ParseError as error:
            report_errors.append(f"无法解析 Surefire 报告 {report_path.name}: {error}")
            continue
        testcases = report.findall("testcase")
        if any(is_target_testcase(testcase) for testcase in testcases):
            matching_reports.append((report_path, report))

    if len(matching_reports) != 1:
        report_errors.append(
            f"期望 1 份 {TEST_CLASSNAME} Surefire 报告，实际找到 {len(matching_reports)} 份"
        )
    else:
        report_path, report = matching_reports[0]
        target_cases = [
            testcase for testcase in report.findall("testcase")
            if is_target_testcase(testcase)
        ]
        if not target_cases:
            report_errors.append(f"Surefire 报告 {report_path.name} 未包含目标测试用例")
        for attribute in ("failures", "errors", "skipped"):
            if int(report.get(attribute, "0")) != 0:
                report_errors.append(f"Surefire {attribute}={report.get(attribute)}")
        if int(report.get("tests", "0")) <= 0:
            report_errors.append("Surefire tests=0，拒绝将未执行测试记作通过")

    if exit_code != 0:
        report_errors.append(f"Maven 退出码为 {exit_code}")
    if not boundary_lines:
        report_errors.append("Maven 输出未包含窗口营业时间边界结果")

    announce(f"Maven 验收测试退出码：{exit_code}（已写入 {exit_path}）")
    announce(f"验收日志保留于：{log_path}")
    announce(f"边界结果保留于：{boundary_results_path}")
    if boundary_lines:
        announce("窗口营业时间边界结果：")
        for line in boundary_lines:
            announce(line)
    if report_errors:
        announce("验收报告校验失败：")
        for error in report_errors:
            announce(f"- {error}")
        return 1
    announce("Surefire 报告校验通过：目标测试已执行且无失败、错误或跳过。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
