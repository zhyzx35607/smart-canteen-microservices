#!/usr/bin/env python3
"""Exercise the current menu HTTP contract and preserve useful diagnostics.

By default the script talks to an already running gateway on port 8080.  A
local menu service can be started with ``--jar`` or an arbitrary command with
``--command``.  Started processes are put in their own process group and are
always stopped before the script exits.
"""

from __future__ import annotations

import argparse
import json
import os
import shlex
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit, urlunsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BASE_URL = "http://localhost:8080"
DEFAULT_DIRECT_SERVICE_URL = "http://127.0.0.1:8082"
DEFAULT_OUTPUT_DIR = ROOT / "artifacts" / "smoke-canteen-current-head-recovery"
DEFAULT_TIMEOUT = 10.0
DEFAULT_STARTUP_TIMEOUT = 120.0
DEFAULT_POLL_INTERVAL = 1.0
DEFAULT_MERCHANT_ID = 1
DEFAULT_INVALID_DATE = "not-a-date"
DEFAULT_FROM_TIME = "11:00"
DEFAULT_UNTIL_TIME = "13:00"
INVALID_DATE_MESSAGE = "菜单日期格式无效，请使用 YYYY-MM-DD"
REDACTED = "<redacted>"
ISOLATED_EXPECTED_DATE = "2026-12-08"
ISOLATED_EXPECTED_DISH = "麻婆豆腐"
ISOLATED_EXPECTED_PRICE_CENTS = 1200


@dataclass(frozen=True)
class Check:
    name: str
    filename: str
    route: str
    kind: str = "success"


@dataclass
class RunningProcess:
    process: subprocess.Popen[Any]
    command: list[str]
    log_path: Path


SENSITIVE_HEADER_PARTS = (
    "authorization",
    "cookie",
    "api-key",
    "apikey",
    "token",
    "secret",
    "password",
)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def is_sensitive_header(name: str) -> bool:
    normalized = name.strip().lower().replace("_", "-")
    return any(part in normalized for part in SENSITIVE_HEADER_PARTS)


def redact_headers(headers: Mapping[str, Any]) -> dict[str, str]:
    """Return headers safe to write to an artifact."""

    return {
        str(name): REDACTED if is_sensitive_header(str(name)) else str(value)
        for name, value in headers.items()
    }


def merge_headers(*header_sets: Mapping[str, str]) -> dict[str, str]:
    """Merge headers case-insensitively, retaining the latest value."""

    result: dict[str, str] = {}
    names: dict[str, str] = {}
    for header_set in header_sets:
        for name, value in header_set.items():
            clean_name = str(name).strip()
            if not clean_name:
                continue
            normalized = clean_name.lower()
            previous = names.get(normalized)
            if previous is not None:
                result.pop(previous, None)
            result[clean_name] = str(value).strip()
            names[normalized] = clean_name
    return result


def parse_header_text(value: str) -> dict[str, str]:
    """Parse JSON or comma/newline separated ``Name: value`` text."""

    text = value.strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = None
    if parsed is not None:
        if not isinstance(parsed, dict):
            raise ValueError("SMOKE_API_HEADERS JSON must be an object")
        return {str(name): str(header_value) for name, header_value in parsed.items()}

    result: dict[str, str] = {}
    for item in text.replace("\n", ",").split(","):
        item = item.strip()
        if not item:
            continue
        separator = ":" if ":" in item else "=" if "=" in item else None
        if separator is None:
            raise ValueError(f"Invalid header (expected Name: value): {item}")
        name, header_value = item.split(separator, 1)
        name = name.strip()
        if not name:
            raise ValueError(f"Invalid header name: {item}")
        result[name] = header_value.strip()
    return result


def parse_header_argument(value: str) -> tuple[str, str]:
    separator = ":" if ":" in value else "=" if "=" in value else None
    if separator is None:
        raise ValueError(f"Invalid --header value (expected Name: value): {value}")
    name, header_value = value.split(separator, 1)
    name = name.strip()
    if not name:
        raise ValueError(f"Invalid header name: {value}")
    return name, header_value.strip()


def response_headers(response: Any) -> dict[str, str]:
    headers = getattr(response, "headers", None)
    if headers is None:
        return {}
    try:
        return {str(name): str(value) for name, value in headers.items()}
    except (AttributeError, TypeError):
        return {}


def decode_body(body: bytes, headers: Mapping[str, str]) -> str:
    charset = "utf-8"
    content_type = next(
        (value for name, value in headers.items() if name.lower() == "content-type"), ""
    )
    for part in content_type.split(";")[1:]:
        key, separator, value = part.strip().partition("=")
        if separator and key.lower() == "charset" and value.strip():
            charset = value.strip().strip('"')
            break
    try:
        return body.decode(charset)
    except (LookupError, UnicodeDecodeError):
        return body.decode("utf-8", errors="replace")


def parse_json(raw_body: str) -> tuple[Any | None, str | None]:
    if not raw_body:
        return None, None
    try:
        return json.loads(raw_body), None
    except json.JSONDecodeError as error:
        return None, f"{error.msg} at line {error.lineno} column {error.colno}"


def safe_url(url: str) -> str:
    """Remove credentials from URLs before placing them in artifacts."""

    parsed = urlsplit(url)
    if not parsed.username and not parsed.password:
        return url
    host = parsed.hostname or ""
    if parsed.port is not None:
        host = f"{host}:{parsed.port}"
    return urlunsplit((parsed.scheme, host, parsed.path, parsed.query, parsed.fragment))


def validate_url(value: str) -> str:
    normalized = value.strip().rstrip("/")
    parsed = urlsplit(normalized)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"Invalid HTTP URL: {value}")
    return normalized


def join_url(base_url: str, route: str) -> str:
    return f"{base_url.rstrip('/')}/{route.lstrip('/')}"


def request_once(
    url: str,
    headers: Mapping[str, str],
    timeout: float,
) -> dict[str, Any]:
    request = Request(url, method="GET", headers=dict(headers))
    started_at = utc_now()
    started = time.monotonic()
    status: int | None = None
    received_headers: dict[str, str] = {}
    raw_body = ""
    error: str | None = None

    try:
        with urlopen(request, timeout=timeout) as response:
            status = getattr(response, "status", None) or response.getcode()
            received_headers = response_headers(response)
            raw_body = decode_body(response.read(), received_headers)
    except HTTPError as http_error:
        status = http_error.code
        received_headers = response_headers(http_error)
        try:
            raw_body = decode_body(http_error.read(), received_headers)
        except OSError as read_error:
            error = f"HTTP {http_error.code}; failed to read error response: {read_error}"
        if error is None:
            error = f"HTTP {http_error.code} {http_error.reason}"
    except (URLError, OSError, TimeoutError) as request_error:
        error = str(request_error)

    parsed_json, json_error = parse_json(raw_body)
    if json_error is not None and error is None:
        error = f"Response is not valid JSON: {json_error}"
    return {
        "http_status": status,
        "headers": redact_headers(received_headers),
        "raw_body": raw_body,
        "json": parsed_json,
        "json_error": json_error,
        "error": error,
        "started_at": started_at,
        "duration_ms": round((time.monotonic() - started) * 1000, 2),
    }


def business_code(body: Any) -> Any:
    return body.get("code") if isinstance(body, dict) else None


def business_message(body: Any) -> str:
    message = body.get("message") if isinstance(body, dict) else ""
    return message if isinstance(message, str) else str(message or "")


def check_success_response(name: str, response: Mapping[str, Any]) -> str | None:
    status = response.get("http_status")
    if not isinstance(status, int) or not 200 <= status < 300:
        return f"expected a successful HTTP status, got {status!r}"
    if response.get("error") is not None:
        return str(response["error"])
    body = response.get("json")
    if not isinstance(body, dict):
        return "expected a JSON object response"
    if business_code(body) != 0:
        return f"expected business code 0, got {business_code(body)!r}"
    if "data" not in body:
        return "expected response data field to be present"

    data = body.get("data")
    if name == "window-hours":
        if not isinstance(data, dict):
            return "expected window-hours data to be a JSON object"
        required = ("status", "acceptingOrders", "todayPeriods", "weeklyPeriods")
        missing = [field for field in required if field not in data]
        if missing:
            return f"window-hours data is missing fields: {', '.join(missing)}"
        if not isinstance(data["status"], str):
            return "window-hours status must be a string"
        if not isinstance(data["acceptingOrders"], bool):
            return "window-hours acceptingOrders must be a boolean"
        if not isinstance(data["todayPeriods"], list) or not isinstance(data["weeklyPeriods"], list):
            return "window-hours periods must be JSON arrays"
    elif name == "daily-menu" and data is not None:
        if not isinstance(data, dict):
            return "expected daily-menu data to be a JSON object when present"
        if "items" not in data:
            return "daily-menu data is missing items"
        if not isinstance(data["items"], list):
            return "daily-menu items must be a JSON array"
    return None


def check_invalid_menu_date(response: Mapping[str, Any]) -> str | None:
    status = response.get("http_status")
    body = response.get("json")
    has_http_error = isinstance(status, int) and status >= 400
    has_business_error = business_code(body) != 0
    if not has_http_error and not has_business_error:
        return (
            "expected HTTP error or non-zero business code, "
            f"got status={status!r}, code={business_code(body)!r}"
        )
    if INVALID_DATE_MESSAGE not in business_message(body):
        return (
            f"expected error message to contain {INVALID_DATE_MESSAGE!r}, "
            f"got {business_message(body)!r}"
        )
    return None


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def parse_positive_float(value: str, option_name: str) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"Invalid {option_name}: {value}") from error
    if parsed <= 0:
        raise ValueError(f"{option_name} must be greater than zero")
    return parsed


def parse_env_argument(value: str) -> tuple[str, str]:
    name, separator, env_value = value.partition("=")
    if not separator or not name.strip():
        raise ValueError(f"Invalid --env value (expected NAME=VALUE): {value}")
    return name.strip(), env_value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="验证当前菜单服务的窗口营业时间、今日菜单和非法日期 HTTP 链路。"
    )
    parser.add_argument("base_url_positional", nargs="?", help="API 基地址，也可使用 --base-url")
    parser.add_argument("--base-url", dest="base_url", help="API 基地址，默认 http://localhost:8080")
    parser.add_argument(
        "--path-prefix",
        default=None,
        help="API 路径前缀，默认网关为 /api/menu，--jar 直连菜单服务时为空",
    )
    parser.add_argument("--merchant-id", type=int, default=DEFAULT_MERCHANT_ID)
    parser.add_argument("--timeout", default=None, help="单个 HTTP 请求超时秒数")
    parser.add_argument("--startup-timeout", default=None, help="等待启动健康检查的最长秒数")
    parser.add_argument("--poll-interval", default=None, help="健康检查轮询间隔秒数")
    parser.add_argument("--output-dir", type=Path, default=None, help="响应和日志归档目录")
    parser.add_argument("--header", action="append", default=[], metavar="NAME:VALUE", help="附加请求头")
    parser.add_argument("--command", help="启动服务的命令字符串，服务日志写入 service.log")
    parser.add_argument("--jar", type=Path, help="要启动的 Spring Boot jar 文件")
    parser.add_argument("--java", default=os.environ.get("JAVA", "java"), help="启动 jar 使用的 Java 可执行文件")
    parser.add_argument("--service-port", type=int, default=None, help="--jar 服务端口，默认 8082")
    parser.add_argument("--health-url", help="启动就绪检查地址，默认 API 基地址/actuator/health")
    parser.add_argument("--jar-arg", action="append", default=[], help="传给 --jar 的额外参数，可重复")
    parser.add_argument("--env", action="append", default=[], metavar="NAME=VALUE", help="服务进程环境变量，可重复")
    parser.add_argument("--build", action="store_true", help="先构建 canteen-menu 模块（跳过测试）")
    parser.add_argument("--maven", default=None, help="--build 使用的 Maven 可执行文件")
    return parser


def resolve_options(args: argparse.Namespace) -> dict[str, Any]:
    if args.base_url and args.base_url_positional:
        raise ValueError("Use either a positional base URL or --base-url, not both")
    if args.command and args.jar:
        raise ValueError("Use either --command or --jar, not both")
    if args.merchant_id <= 0:
        raise ValueError("merchant-id must be greater than zero")
    explicit_base = args.base_url or args.base_url_positional or os.environ.get("SMOKE_API_BASE_URL")
    if explicit_base:
        base_url = validate_url(explicit_base)
    elif args.jar:
        base_url = f"http://127.0.0.1:{args.service_port or 8082}"
    else:
        base_url = DEFAULT_BASE_URL

    if args.path_prefix is None:
        path_prefix = "" if args.jar and not explicit_base else "/api/menu"
    else:
        path_prefix = args.path_prefix.strip().rstrip("/")
    timeout_value = args.timeout if args.timeout is not None else os.environ.get("SMOKE_API_TIMEOUT", DEFAULT_TIMEOUT)
    startup_value = (
        args.startup_timeout
        if args.startup_timeout is not None
        else os.environ.get("SMOKE_STARTUP_TIMEOUT", DEFAULT_STARTUP_TIMEOUT)
    )
    poll_value = (
        args.poll_interval
        if args.poll_interval is not None
        else os.environ.get("SMOKE_STARTUP_POLL_INTERVAL", DEFAULT_POLL_INTERVAL)
    )
    timeout = parse_positive_float(timeout_value, "timeout")
    startup_timeout = parse_positive_float(startup_value, "startup-timeout")
    poll_interval = parse_positive_float(poll_value, "poll-interval")

    output_dir = args.output_dir or Path(os.environ.get("SMOKE_OUTPUT_DIR", str(DEFAULT_OUTPUT_DIR)))
    output_dir = output_dir.expanduser()
    if not output_dir.is_absolute():
        output_dir = Path.cwd() / output_dir

    headers: dict[str, str] = {"Accept": "application/json"}
    environment_headers = os.environ.get("SMOKE_API_HEADERS")
    if environment_headers:
        headers = merge_headers(headers, parse_header_text(environment_headers))
    token = os.environ.get("SMOKE_API_TOKEN") or os.environ.get("SMOKE_ACCESS_TOKEN")
    if token and not any(name.lower() == "authorization" for name in headers):
        headers = merge_headers(headers, {"Authorization": f"Bearer {token}"})
    for header_text in args.header:
        name, value = parse_header_argument(header_text)
        headers = merge_headers(headers, {name: value})

    service_env: dict[str, str] = {}
    for env_text in args.env:
        name, value = parse_env_argument(env_text)
        service_env[name] = value

    return {
        "base_url": base_url,
        "path_prefix": path_prefix,
        "timeout": timeout,
        "startup_timeout": startup_timeout,
        "poll_interval": poll_interval,
        "output_dir": output_dir,
        "headers": headers,
        "merchant_id": args.merchant_id,
        "invalid_date": os.environ.get("SMOKE_INVALID_DATE", DEFAULT_INVALID_DATE),
        "from_time": os.environ.get("SMOKE_INVALID_DATE_FROM", DEFAULT_FROM_TIME),
        "until_time": os.environ.get("SMOKE_INVALID_DATE_UNTIL", DEFAULT_UNTIL_TIME),
        "command": args.command,
        "jar": args.jar.expanduser() if args.jar else None,
        "java": args.java,
        "service_port": args.service_port or 8082,
        "health_url": args.health_url,
        "jar_args": list(args.jar_arg),
        "service_env": service_env,
        "build": bool(args.build),
        "maven": args.maven,
        "explicit_base": bool(explicit_base),
    }


def build_menu_service(options: Mapping[str, Any], output_dir: Path) -> tuple[bool, str | None]:
    jar = options.get("jar")
    if not options.get("build"):
        return True, None
    maven = options.get("maven") or (str(ROOT / "canteen-backend" / "mvnw") if (ROOT / "canteen-backend" / "mvnw").exists() else "mvn")
    command = [
        str(maven),
        "--batch-mode",
        "--no-transfer-progress",
        "-DskipTests",
        "package",
        "-pl",
        "canteen-menu",
        "-am",
    ]
    log_path = output_dir / "build.log"
    with log_path.open("w", encoding="utf-8") as log_file:
        completed = subprocess.run(
            command,
            cwd=ROOT / "canteen-backend",
            stdout=log_file,
            stderr=subprocess.STDOUT,
            check=False,
            env={**os.environ, **dict(options.get("service_env", {}))},
        )
    if completed.returncode != 0:
        return False, f"menu service build failed with exit code {completed.returncode}"
    if jar is not None and not Path(jar).is_file():
        return False, f"built jar does not exist: {jar}"
    return True, None


def command_for_options(options: Mapping[str, Any]) -> list[str]:
    if options.get("command"):
        command = shlex.split(str(options["command"]))
        if not command:
            raise ValueError("--command must not be empty")
        return command
    jar = options.get("jar")
    if jar is None:
        return []
    jar_path = Path(jar)
    if not jar_path.is_file():
        raise ValueError(f"Jar file does not exist: {jar_path}")
    command = [str(options.get("java", "java")), "-jar", str(jar_path)]
    if options.get("service_port"):
        command.append(f"--server.port={options['service_port']}")
    command.extend(str(argument) for argument in options.get("jar_args", []))
    return command


def start_service(options: Mapping[str, Any], output_dir: Path) -> RunningProcess | None:
    command = command_for_options(options)
    if not command:
        return None
    log_path = output_dir / "service.log"
    environment = os.environ.copy()
    environment.update({str(key): str(value) for key, value in options.get("service_env", {}).items()})
    log_file = log_path.open("w", encoding="utf-8")
    try:
        process = subprocess.Popen(
            command,
            cwd=ROOT,
            env=environment,
            stdout=log_file,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    except OSError:
        log_file.close()
        raise
    # The descriptor is inherited by the child.  Closing it here still lets
    # the child flush and close the descriptor when it exits.
    log_file.close()
    return RunningProcess(process=process, command=command, log_path=log_path)


def terminate_service(running: RunningProcess | None) -> dict[str, Any] | None:
    if running is None:
        return None
    process = running.process
    result: dict[str, Any] = {
        "pid": process.pid,
        "log": str(running.log_path),
        "command": [Path(running.command[0]).name, *running.command[1:]],
    }
    if process.poll() is not None:
        result["returncode"] = process.returncode
        result["terminated"] = True
        return result
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError):
        process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            process.kill()
        process.wait(timeout=5)
    result["returncode"] = process.returncode
    result["terminated"] = True
    return result


def wait_for_health(
    running: RunningProcess,
    health_url: str,
    headers: Mapping[str, str],
    timeout: float,
    startup_timeout: float,
    poll_interval: float,
) -> tuple[bool, dict[str, Any]]:
    started = time.monotonic()
    attempts: list[dict[str, Any]] = []
    while True:
        if running.process.poll() is not None:
            result = {
                "ready": False,
                "url": safe_url(health_url),
                "attempts": attempts,
                "process_returncode": running.process.returncode,
                "failure": "service process exited before health check became ready",
            }
            return False, result
        remaining = startup_timeout - (time.monotonic() - started)
        if remaining <= 0:
            break
        response = request_once(health_url, headers, min(timeout, max(0.1, remaining)))
        status = response.get("http_status")
        body = response.get("json")
        health_status = body.get("status") if isinstance(body, dict) else None
        ready = (
            isinstance(status, int)
            and 200 <= status < 300
            and response.get("error") is None
            and (health_status is None or str(health_status).upper() == "UP")
        )
        attempts.append({"ready": ready, "response": response, "at": utc_now()})
        if ready:
            return True, {
                "ready": True,
                "url": safe_url(health_url),
                "attempts": attempts,
                "elapsed_seconds": round(time.monotonic() - started, 3),
            }
        time.sleep(min(poll_interval, max(0.01, remaining)))
    return False, {
        "ready": False,
        "url": safe_url(health_url),
        "attempts": attempts,
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "failure": f"health check did not become ready within {startup_timeout:g} seconds",
    }


def routes_for_options(options: Mapping[str, Any]) -> list[Check]:
    merchant_id = quote(str(options["merchant_id"]), safe="")
    invalid_date = quote(str(options["invalid_date"]), safe="")
    from_time = quote(str(options["from_time"]), safe="")
    until_time = quote(str(options["until_time"]), safe="")
    prefix = str(options.get("path_prefix", "")).strip().strip("/")
    prefix = f"/{prefix}" if prefix else ""
    return [
        Check("window-hours", "window-hours.json", f"{prefix}/merchants/{merchant_id}/window-hours"),
        Check("daily-menu", "daily-menu.json", f"{prefix}/daily?merchantId={merchant_id}"),
        Check(
            "invalid-menu-date",
            "invalid-menu-date.json",
            f"{prefix}/daily/availability?merchantId={merchant_id}&date={invalid_date}&from={from_time}&until={until_time}",
            "invalid-date",
        ),
    ]


def run_checks(
    options: Mapping[str, Any],
    output_dir: Path,
) -> tuple[int, list[dict[str, Any]], list[str]]:
    records: list[dict[str, Any]] = []
    failures: list[str] = []
    for check in routes_for_options(options):
        url = join_url(str(options["base_url"]), check.route)
        response = request_once(url, options["headers"], float(options["timeout"]))
        failure = (
            check_invalid_menu_date(response)
            if check.kind == "invalid-date"
            else check_success_response(check.name, response)
        )
        record = {
            "name": check.name,
            "passed": failure is None,
            "failure": failure,
            "request": {
                "method": "GET",
                "url": safe_url(url),
                "path": check.route,
                "headers": redact_headers(options["headers"]),
            },
            "response": response,
            "finished_at": utc_now(),
        }
        records.append(record)
        write_json(output_dir / check.filename, record)
        if failure is None:
            print(f"[PASS] {check.name}: HTTP {response.get('http_status')}", flush=True)
        else:
            failures.append(f"{check.name}: {failure}")
            print(f"[FAIL] {check.name}: {failure}", file=sys.stderr, flush=True)
    return (0 if not failures else 1), records, failures


def run_smoke(options: Mapping[str, Any]) -> int:
    output_dir = Path(options["output_dir"])
    output_dir.mkdir(parents=True, exist_ok=True)
    started_at = utc_now()
    records: list[dict[str, Any]] = []
    failures: list[str] = []
    running: RunningProcess | None = None
    startup: dict[str, Any] | None = None
    termination: dict[str, Any] | None = None
    status = 1
    try:
        built, build_failure = build_menu_service(options, output_dir)
        if not built:
            failures.append(build_failure or "menu service build failed")
        else:
            running = start_service(options, output_dir)
            if running is not None:
                health_url = options.get("health_url") or join_url(str(options["base_url"]), "/actuator/health")
                ready, startup = wait_for_health(
                    running,
                    str(health_url),
                    options["headers"],
                    float(options["timeout"]),
                    float(options["startup_timeout"]),
                    float(options["poll_interval"]),
                )
                write_json(output_dir / "startup.json", startup)
                if not ready:
                    failures.append(str(startup.get("failure", "service did not become ready")))
                else:
                    status, records, request_failures = run_checks(options, output_dir)
                    failures.extend(request_failures)
            else:
                status, records, request_failures = run_checks(options, output_dir)
                failures.extend(request_failures)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        failures.append(str(error))
        print(f"[FAIL] {error}", file=sys.stderr, flush=True)
    finally:
        termination = terminate_service(running)

    status = 0 if not failures else 1
    summary = {
        "passed": status == 0,
        "started_at": started_at,
        "finished_at": utc_now(),
        "base_url": safe_url(str(options["base_url"])),
        "path_prefix": options["path_prefix"],
        "merchant_id": options["merchant_id"],
        "timeout_seconds": options["timeout"],
        "output_dir": str(output_dir),
        "startup": startup,
        "termination": termination,
        "checks": records,
        "failures": failures,
    }
    write_json(output_dir / "summary.json", summary)
    print(f"响应和日志归档目录：{output_dir}", flush=True)
    return status


def isolated_output_directory() -> Path:
    configured = os.environ.get("SMOKE_OUTPUT_DIR")
    if configured:
        output_dir = Path(configured).expanduser()
        if not output_dir.is_absolute():
            output_dir = Path.cwd() / output_dir
        return output_dir.resolve()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return (Path(tempfile.gettempdir()) / f"smoke-canteen-current-head-recovery-{stamp}").resolve()


def isolated_assertion(
    name: str,
    expected: Any,
    actual: Any,
    assertions: list[dict[str, Any]],
) -> None:
    assertions.append(
        {
            "name": name,
            "expected": expected,
            "actual": actual,
            "passed": actual == expected,
        }
    )


def verify_isolated_evidence(output_dir: Path) -> list[dict[str, Any]]:
    """Verify the fixed-date menu evidence produced by the shell smoke test."""

    assertions: list[dict[str, Any]] = []
    menu = read_json(output_dir / "daily-menu.json")
    isolated_assertion("菜单 HTTP 业务码", 0, menu.get("code") if isinstance(menu, dict) else None, assertions)
    menu_data = menu.get("data") if isinstance(menu, dict) else None
    isolated_assertion(
        "菜单日期",
        ISOLATED_EXPECTED_DATE,
        menu_data.get("bizDate") if isinstance(menu_data, dict) else None,
        assertions,
    )
    isolated_assertion(
        "商户编号",
        1,
        menu_data.get("merchantId") if isinstance(menu_data, dict) else None,
        assertions,
    )
    items = menu_data.get("items") if isinstance(menu_data, dict) else None
    isolated_assertion("菜单菜品数量", 1, len(items) if isinstance(items, list) else None, assertions)
    item = items[0] if isinstance(items, list) and len(items) == 1 else None
    isolated_assertion(
        "菜名", ISOLATED_EXPECTED_DISH, item.get("dishName") if isinstance(item, dict) else None, assertions
    )
    isolated_assertion(
        "价格（分）",
        ISOLATED_EXPECTED_PRICE_CENTS,
        item.get("priceCents") if isinstance(item, dict) else None,
        assertions,
    )
    isolated_assertion(
        "剩余库存", 30, item.get("stockLeft") if isinstance(item, dict) else None, assertions
    )
    isolated_assertion(
        "菜品可售", True, item.get("available") if isinstance(item, dict) else None, assertions
    )

    window = read_json(output_dir / "open-at-start.json")
    isolated_assertion("营业状态业务码", 0, window.get("code") if isinstance(window, dict) else None, assertions)
    window_data = window.get("data") if isinstance(window, dict) else None
    isolated_assertion(
        "营业状态", "OPEN", window_data.get("status") if isinstance(window_data, dict) else None, assertions
    )
    isolated_assertion(
        "营业中接单",
        True,
        window_data.get("acceptingOrders") if isinstance(window_data, dict) else None,
        assertions,
    )
    isolated_assertion(
        "当天营业时段",
        [{"startTime": "11:00:00", "endTime": "13:00:00"}],
        window_data.get("todayPeriods") if isinstance(window_data, dict) else None,
        assertions,
    )
    return assertions


def run_isolated_smoke(output_dir: Path) -> int:
    """Run the dependency-isolated shell smoke test used by the no-argument mode."""

    output_dir = output_dir.resolve()
    if output_dir.exists() and any(output_dir.iterdir()):
        print(f"证据目录必须为空：{output_dir}", file=sys.stderr)
        return 2
    output_dir.mkdir(parents=True, exist_ok=True)
    command = ["bash", "scripts/smoke-window-hours-api.sh"]
    environment = os.environ.copy()
    environment["WINDOW_HOURS_EVIDENCE_DIR"] = str(output_dir)
    started_at = utc_now()
    try:
        completed = subprocess.run(
            command,
            cwd=ROOT,
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=1200,
            check=False,
        )
        run_output = completed.stdout or ""
        return_code = completed.returncode
    except subprocess.TimeoutExpired as error:
        run_output = error.stdout or ""
        if isinstance(run_output, bytes):
            run_output = run_output.decode("utf-8", errors="replace")
        run_output += f"\n隔离冒烟超时：{error}\n"
        return_code = 124
    except OSError as error:
        run_output = f"无法启动隔离冒烟：{error}\n"
        return_code = 1

    (output_dir / "run.log").write_text(run_output, encoding="utf-8")
    if run_output:
        print(run_output, end="" if run_output.endswith("\n") else "\n", flush=True)

    assertions: list[dict[str, Any]] = []
    verification_error: str | None = None
    try:
        assertions = verify_isolated_evidence(output_dir)
    except (OSError, json.JSONDecodeError, TypeError, ValueError) as error:
        verification_error = str(error)
    failed = [assertion for assertion in assertions if not assertion["passed"]]
    passed = return_code == 0 and verification_error is None and not failed
    summary = {
        "passed": passed,
        "started_at": started_at,
        "finished_at": utc_now(),
        "command": command,
        "working_directory": ".",
        "fixed_date": ISOLATED_EXPECTED_DATE,
        "expected_menu": {
            "merchant_id": 1,
            "dish_name": ISOLATED_EXPECTED_DISH,
            "price_cents": ISOLATED_EXPECTED_PRICE_CENTS,
        },
        "assertions": assertions,
        "verification_error": verification_error,
        "shell_exit_code": return_code,
        "service_logs": sorted(path.name for path in output_dir.glob("canteen-menu-*.log")),
        "evidence_directory": str(output_dir),
    }
    write_json(output_dir / "summary.json", summary)
    print(f"证据目录：{output_dir}", flush=True)
    if not passed:
        for assertion in failed:
            print(
                f"[FAIL] {assertion['name']}: 预期 {assertion['expected']!r}，实际 {assertion['actual']!r}",
                file=sys.stderr,
            )
        if verification_error:
            print(f"[FAIL] 无法核验隔离 HTTP 响应：{verification_error}", file=sys.stderr)
        return 1
    print("固定日期菜单、价格与 OPEN 接单状态均通过真实 HTTP 接口核验。", flush=True)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    actual_argv = list(sys.argv[1:] if argv is None else argv)
    if not actual_argv:
        return run_isolated_smoke(isolated_output_directory())
    parser = build_parser()
    args = parser.parse_args(actual_argv)
    try:
        options = resolve_options(args)
        return run_smoke(options)
    except (OSError, ValueError) as error:
        print(f"Current-head menu recovery smoke failed: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
