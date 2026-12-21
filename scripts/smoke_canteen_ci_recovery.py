#!/usr/bin/env python3
"""Verify the CI recovery endpoints through the real HTTP API.

The script deliberately keeps the response body for every request.  This makes
failures from a live gateway or service useful in CI artifacts instead of
reducing them to an assertion message in the console.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BASE_URL = "http://localhost:8080"
DEFAULT_OUTPUT_DIR = ROOT / "artifacts" / "smoke-canteen-ci-recovery"
DEFAULT_TIMEOUT = 10.0
INVALID_DATE_MESSAGE = "菜单日期格式无效，请使用 YYYY-MM-DD"
REDACTED = "<redacted>"


@dataclass(frozen=True)
class Check:
    name: str
    filename: str
    path: str
    require_data: bool = False
    require_menu_items_when_present: bool = False


CHECKS = (
    Check(
        name="window-hours",
        filename="window-hours.json",
        path="/api/menu/merchants/1/window-hours",
        require_data=True,
    ),
    Check(
        name="daily-menu",
        filename="daily-menu.json",
        path="/api/menu/daily?merchantId=1",
        require_menu_items_when_present=True,
    ),
    Check(
        name="invalid-menu-date",
        filename="invalid-menu-date.json",
        path="/api/menu/daily/availability?merchantId=1&date=not-a-date&from=11:00&until=13:00",
    ),
)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def redact_headers(headers: Mapping[str, str]) -> dict[str, str]:
    """Keep useful request metadata without writing credentials to artifacts."""

    sensitive_names = {
        "authorization",
        "cookie",
        "proxy-authorization",
        "set-cookie",
        "x-api-key",
    }
    return {
        name: REDACTED if name.lower() in sensitive_names else value
        for name, value in headers.items()
    }


def merge_headers(*header_sets: Mapping[str, str]) -> dict[str, str]:
    """Merge headers case-insensitively while retaining the latest spelling."""

    merged: dict[str, str] = {}
    names: dict[str, str] = {}
    for header_set in header_sets:
        for name, value in header_set.items():
            normalized = name.strip().lower()
            if not normalized:
                continue
            previous_name = names.get(normalized)
            if previous_name is not None:
                merged.pop(previous_name, None)
            clean_name = name.strip()
            merged[clean_name] = str(value).strip()
            names[normalized] = clean_name
    return merged


def parse_header_text(value: str) -> dict[str, str]:
    """Parse JSON or comma/newline separated ``Name: value`` header text."""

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
        if ":" in item:
            name, header_value = item.split(":", 1)
        elif "=" in item:
            name, header_value = item.split("=", 1)
        else:
            raise ValueError(f"Invalid header (expected Name: value): {item}")
        name = name.strip()
        if not name:
            raise ValueError(f"Invalid header name: {item}")
        result[name] = header_value.strip()
    return result


def parse_header_argument(value: str) -> tuple[str, str]:
    if ":" in value:
        name, header_value = value.split(":", 1)
    elif "=" in value:
        name, header_value = value.split("=", 1)
    else:
        raise ValueError(f"Invalid --header value (expected Name: value): {value}")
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
    content_type = headers.get("Content-Type", headers.get("content-type", ""))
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


def make_url(base_url: str, path: str) -> str:
    return f"{base_url.rstrip('/')}/{path.lstrip('/')}"


def request_once(
    url: str,
    headers: Mapping[str, str],
    timeout: float,
) -> dict[str, Any]:
    request = Request(url, method="GET", headers=dict(headers))
    started = time.monotonic()
    started_at = utc_now()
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
        "status": status,
        "headers": received_headers,
        "raw_response": raw_body,
        "raw_body": raw_body,
        "json": parsed_json,
        "parsed_json": parsed_json,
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


def check_success_response(check: Check, response: Mapping[str, Any]) -> str | None:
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

    data = body.get("data")
    if check.require_data and data is None:
        return "expected response data to be present"
    if check.require_data and not isinstance(data, dict):
        return "expected response data to be a JSON object"
    if check.require_menu_items_when_present and data is not None:
        if not isinstance(data, dict):
            return "expected menu data to be a JSON object when present"
        if "items" in data and not isinstance(data["items"], list):
            return "expected menu data.items to be a JSON array"
    return None


def check_invalid_menu_date(response: Mapping[str, Any]) -> str | None:
    status = response.get("http_status")
    body = response.get("json")
    has_http_error = isinstance(status, int) and status >= 400
    has_business_error = business_code(body) != 0
    if not has_http_error and not has_business_error:
        return f"expected HTTP error or non-zero business code, got status={status!r}, code={business_code(body)!r}"
    if INVALID_DATE_MESSAGE not in business_message(body):
        return f"expected error message to contain {INVALID_DATE_MESSAGE!r}, got {business_message(body)!r}"
    return None


def evaluate(check: Check, response: Mapping[str, Any]) -> str | None:
    if check.name == "invalid-menu-date":
        return check_invalid_menu_date(response)
    return check_success_response(check, response)


def write_json(path: Path, value: Any) -> None:
    path.write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def request_record(
    check: Check,
    url: str,
    request_headers: Mapping[str, str],
    response: Mapping[str, Any],
    failure: str | None,
) -> dict[str, Any]:
    passed = failure is None
    return {
        "name": check.name,
        "passed": passed,
        "failure": failure,
        "request": {
            "method": "GET",
            "url": url,
            "path": check.path,
            "headers": redact_headers(request_headers),
        },
        "response": dict(response),
        "finished_at": utc_now(),
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="通过真实 HTTP API 验证智能食堂 CI 恢复链路，并保存每个请求的响应。"
    )
    parser.add_argument(
        "base_url_positional",
        nargs="?",
        help="API 基地址（也可使用 --base-url 或 SMOKE_API_BASE_URL）",
    )
    parser.add_argument(
        "--base-url",
        "--api-base-url",
        dest="base_url",
        help=f"API 基地址（默认：SMOKE_API_BASE_URL 或 {DEFAULT_BASE_URL}）",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=None,
        help="每个 HTTP 请求的超时秒数（默认：SMOKE_API_TIMEOUT 或 10）",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="响应归档目录（默认：SMOKE_OUTPUT_DIR 或 artifacts/smoke-canteen-ci-recovery）",
    )
    parser.add_argument(
        "--header",
        action="append",
        default=[],
        metavar="NAME:VALUE",
        help="附加请求头，可重复传入；也接受 NAME=VALUE",
    )
    return parser


def validate_base_url(base_url: str) -> str:
    normalized = base_url.strip().rstrip("/")
    parsed = urlsplit(normalized)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"Invalid API base URL: {base_url}")
    return normalized


def resolve_options(args: argparse.Namespace) -> tuple[str, float, Path, dict[str, str]]:
    if args.base_url and args.base_url_positional:
        raise ValueError("Use either a positional base URL or --base-url, not both")
    base_url = (
        args.base_url
        or args.base_url_positional
        or os.environ.get("SMOKE_API_BASE_URL")
        or DEFAULT_BASE_URL
    )
    base_url = validate_base_url(base_url)

    timeout_value = (
        args.timeout
        if args.timeout is not None
        else os.environ.get("SMOKE_API_TIMEOUT", os.environ.get("SMOKE_TIMEOUT", DEFAULT_TIMEOUT))
    )
    try:
        timeout = float(timeout_value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"Invalid timeout: {timeout_value}") from error
    if timeout <= 0:
        raise ValueError("Timeout must be greater than zero")

    output_dir = args.output_dir or Path(
        os.environ.get("SMOKE_OUTPUT_DIR", str(DEFAULT_OUTPUT_DIR))
    )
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
    return base_url, timeout, output_dir, headers


def run_smoke(base_url: str, timeout: float, output_dir: Path, common_headers: Mapping[str, str]) -> int:
    output_dir.mkdir(parents=True, exist_ok=True)
    started_at = utc_now()
    records: list[dict[str, Any]] = []
    failures: list[str] = []

    for check in CHECKS:
        url = make_url(base_url, check.path)
        request_headers = dict(common_headers)
        response = request_once(url, request_headers, timeout)
        failure = evaluate(check, response)
        record = request_record(check, url, request_headers, response, failure)
        records.append(record)
        write_json(output_dir / check.filename, record)

        if failure is None:
            print(f"[PASS] {check.name}: HTTP {response.get('http_status')}", flush=True)
        else:
            failures.append(f"{check.name}: {failure}")
            print(f"[FAIL] {check.name}: {failure}", file=sys.stderr, flush=True)

    summary = {
        "passed": not failures,
        "started_at": started_at,
        "finished_at": utc_now(),
        "base_url": base_url,
        "timeout_seconds": timeout,
        "output_dir": str(output_dir),
        "checks": records,
        "failures": failures,
    }
    write_json(output_dir / "summary.json", summary)
    print(f"响应归档目录：{output_dir}", flush=True)
    return 0 if not failures else 1


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        base_url, timeout, output_dir, common_headers = resolve_options(args)
        return run_smoke(base_url, timeout, output_dir, common_headers)
    except (OSError, ValueError) as error:
        print(f"CI recovery smoke failed: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
