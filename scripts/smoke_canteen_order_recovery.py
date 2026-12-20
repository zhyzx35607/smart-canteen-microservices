#!/usr/bin/env python3
"""Verify customer registration, login, and a real canteen order over HTTP."""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shlex
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent.parent
LAUNCHER = ROOT / "scripts" / "smoke-dietary-menu.sh"
MERCHANT_ID = 1
REQUEST_TIMEOUT_SECONDS = 20
MAX_FAILURE_LOG_CHARS = 250_000
SENSITIVE_LOG_VALUE = re.compile(
    r"(?i)(\b(?:password|passwd|secret|token|authorization|phone|mobile|pickup[\s_-]*code|取餐码)\b[\"']*\s*[:=]\s*)(\"[^\"\n]*\"|'[^'\n]*'|[^\s,;]+)"
)
BEARER_TOKEN = re.compile(r"(?i)(\bbearer\s+)[A-Za-z0-9._~+/-]+=*")
JWT_VALUE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")
PHONE_NUMBER = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")


class SmokeCheckError(RuntimeError):
    pass


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def default_evidence_path() -> Path:
    return Path(tempfile.gettempdir()) / f"canteen-order-recovery-{time.time_ns()}-{os.getpid()}.json"


def write_evidence(path: Path, evidence: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary_path.write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_path, path)


def current_git_head() -> str:
    try:
        return subprocess.check_output(
            ["git", "-C", str(ROOT), "rev-parse", "HEAD"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        raise SmokeCheckError("could not identify the executed Git HEAD") from None


def maven_repository_path() -> Path:
    temporary_root = Path(tempfile.gettempdir()).resolve()
    configured = os.environ.get("SMOKE_MAVEN_REPO")
    repository = Path(configured).expanduser() if configured else temporary_root / "canteen-order-recovery-maven-cache"
    if not repository.is_absolute():
        repository = temporary_root / repository
    repository = repository.resolve()
    try:
        repository.relative_to(temporary_root)
    except ValueError:
        raise SmokeCheckError("SMOKE_MAVEN_REPO must stay under TMPDIR") from None
    return repository


def redact_launcher_output(output: str) -> str:
    redacted = SENSITIVE_LOG_VALUE.sub(r"\1[REDACTED]", output)
    redacted = BEARER_TOKEN.sub(r"\1[REDACTED]", redacted)
    redacted = JWT_VALUE.sub("[REDACTED]", redacted)
    redacted = PHONE_NUMBER.sub("[REDACTED_PHONE]", redacted)
    if len(redacted) > MAX_FAILURE_LOG_CHARS:
        redacted = redacted[-MAX_FAILURE_LOG_CHARS:]
        redacted = "[earlier launcher output omitted]\n" + redacted
    return redacted


def save_failure_log(output: str) -> Path | None:
    if not output:
        return None
    descriptor, name = tempfile.mkstemp(
        prefix="canteen-order-recovery-launcher-",
        suffix=".log",
        dir=tempfile.gettempdir(),
        text=True,
    )
    with os.fdopen(descriptor, "w", encoding="utf-8") as log_file:
        log_file.write(output)
    return Path(name)


def validate_base_url(value: str) -> str:
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise SmokeCheckError("base URL must be an absolute HTTP(S) URL")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise SmokeCheckError("base URL must not include credentials, a query, or a fragment")
    return value.rstrip("/")


def api_request(
    base_url: str,
    path: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    access_token: str | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    headers = {"Accept": "application/json"}
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if access_token:
        headers["Authorization"] = f"Bearer {access_token}"
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key

    request = urllib.request.Request(f"{base_url}{path}", data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            response_body = response.read()
            status = response.status
    except urllib.error.HTTPError as error:
        raise SmokeCheckError(f"{method} {path} returned HTTP {error.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise SmokeCheckError(f"{method} {path} could not reach the service") from None

    try:
        envelope = json.loads(response_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise SmokeCheckError(f"{method} {path} returned invalid JSON (HTTP {status})") from None
    if not isinstance(envelope, dict):
        raise SmokeCheckError(f"{method} {path} returned an invalid response envelope")
    if envelope.get("code") != 0:
        code = envelope.get("code")
        raise SmokeCheckError(f"{method} {path} returned application code {code!r}")
    data = envelope.get("data")
    if not isinstance(data, dict):
        raise SmokeCheckError(f"{method} {path} returned an invalid data object")
    return data


def record_check(evidence: dict[str, Any], name: str, **details: Any) -> None:
    evidence["checks"].append({"name": name, "passed": True, **details})


def make_customer_credentials() -> tuple[str, str]:
    prefix = f"1{secrets.choice('3456789')}"
    phone = prefix + f"{secrets.randbelow(1_000_000_000):09d}"
    password = secrets.token_urlsafe(12)
    return phone, password


def choose_dish(menu: dict[str, Any]) -> dict[str, Any]:
    items = menu.get("items")
    if not isinstance(items, list):
        raise SmokeCheckError("daily menu did not contain an items list")
    candidates = [
        item
        for item in items
        if isinstance(item, dict)
        and item.get("available") is True
        and isinstance(item.get("stockLeft"), int)
        and not isinstance(item.get("stockLeft"), bool)
        and item["stockLeft"] > 0
        and isinstance(item.get("dishId"), int)
        and isinstance(item.get("priceCents"), int)
        and not isinstance(item.get("priceCents"), bool)
        and item["priceCents"] >= 0
    ]
    if not candidates:
        raise SmokeCheckError("daily menu has no available dish with stock and a valid price")
    return sorted(candidates, key=lambda item: item["dishId"])[0]


def choose_pickup_window(windows: dict[str, Any]) -> dict[str, Any]:
    slots = windows.get("slots")
    if not isinstance(slots, list):
        raise SmokeCheckError("pickup-windows response did not contain a slots list")
    candidates = [
        slot
        for slot in slots
        if isinstance(slot, dict)
        and isinstance(slot.get("value"), str)
        and slot["value"]
        and isinstance(slot.get("remaining"), int)
        and not isinstance(slot.get("remaining"), bool)
        and slot["remaining"] > 0
    ]
    if not candidates:
        raise SmokeCheckError("no pickup window has remaining capacity")
    return candidates[0]


def check_order_flow(base_url: str, evidence_path: Path, execution_head: str) -> int:
    evidence: dict[str, Any] = {
        "schemaVersion": 1,
        "gitHead": execution_head,
        "mode": "existing-service",
        "startedAt": utc_now(),
        "passed": False,
        "checks": [],
    }
    stage = "registration"
    try:
        phone, password = make_customer_credentials()
        registration = api_request(
            base_url,
            "/api/user/auth/register",
            method="POST",
            payload={"phone": phone, "password": password, "nickname": "订单冒烟验收"},
        )
        if not registration.get("userId"):
            raise SmokeCheckError("registration succeeded without returning a user id")
        record_check(evidence, "customer-registration", userId=registration["userId"])

        stage = "login"
        login = api_request(
            base_url,
            "/api/user/auth/login",
            method="POST",
            payload={"phone": phone, "password": password, "loginType": "password"},
        )
        access_token = login.get("accessToken")
        if not isinstance(access_token, str) or not access_token:
            raise SmokeCheckError("login succeeded without returning an access token")
        record_check(evidence, "customer-login", userId=login.get("userId"))

        stage = "daily-menu"
        menu = api_request(base_url, f"/api/menu/daily?merchantId={MERCHANT_ID}")
        dish = choose_dish(menu)
        dish_id = dish["dishId"]
        unit_price = dish["priceCents"]
        record_check(
            evidence,
            "available-dish-selected",
            dishId=dish_id,
            dishName=dish.get("dishName"),
            stockLeft=dish["stockLeft"],
            unitPriceCents=unit_price,
        )

        stage = "pickup-windows"
        windows = api_request(base_url, f"/api/order/orders/pickup-windows?merchantId={MERCHANT_ID}")
        pickup_window = choose_pickup_window(windows)
        record_check(
            evidence,
            "pickup-window-selected",
            pickupWindow=pickup_window["value"],
            remaining=pickup_window["remaining"],
        )

        stage = "place-order"
        order = api_request(
            base_url,
            "/api/order/orders",
            method="POST",
            access_token=access_token,
            idempotency_key=secrets.token_hex(16),
            payload={
                "merchantId": MERCHANT_ID,
                "pickupWindow": pickup_window["value"],
                "items": [{"dishId": dish_id, "quantity": 1}],
            },
        )
        order_id = order.get("id")
        if not isinstance(order_id, int) or isinstance(order_id, bool) or order_id < 1:
            raise SmokeCheckError("order creation succeeded without returning a valid order id")
        evidence["orderId"] = order_id
        record_check(evidence, "order-created", orderId=order_id)

        stage = "order-detail"
        detail = api_request(
            base_url,
            f"/api/order/orders/{order_id}",
            access_token=access_token,
        )
        if detail.get("id") != order_id:
            raise SmokeCheckError("order detail returned a different order id")
        if detail.get("status") != "CREATED":
            raise SmokeCheckError("new order detail did not have CREATED status")
        if detail.get("merchantId") != MERCHANT_ID or detail.get("pickupWindow") != pickup_window["value"]:
            raise SmokeCheckError("order detail did not preserve the selected merchant and pickup window")
        order_items = detail.get("items")
        if not isinstance(order_items, list) or len(order_items) != 1:
            raise SmokeCheckError("order detail did not contain exactly one order item")
        order_item = order_items[0]
        if not isinstance(order_item, dict):
            raise SmokeCheckError("order detail contained an invalid order item")
        if order_item.get("dishId") != dish_id or order_item.get("quantity") != 1:
            raise SmokeCheckError("order detail did not preserve the selected dish and quantity")
        if order_item.get("unitPrice") != unit_price:
            raise SmokeCheckError("order detail did not preserve the selected dish price")
        expected_total = unit_price
        if detail.get("totalCents") != expected_total:
            raise SmokeCheckError("order detail total did not match its item price and quantity")
        evidence.update(
            {
                "status": detail["status"],
                "pickupWindow": pickup_window["value"],
                "dishId": dish_id,
                "quantity": 1,
                "unitPriceCents": unit_price,
                "totalCents": expected_total,
            }
        )
        record_check(
            evidence,
            "order-detail-verified",
            orderId=order_id,
            status=detail["status"],
            dishId=dish_id,
            quantity=1,
            unitPriceCents=unit_price,
            totalCents=expected_total,
        )
        evidence["passed"] = True
        evidence["completedAt"] = utc_now()
        write_evidence(evidence_path, evidence)
        print(f"下单 API 验收通过：订单 {order_id}，状态 CREATED；脱敏证据：{evidence_path}")
        return 0
    except SmokeCheckError as error:
        evidence["failure"] = {"stage": stage, "reason": str(error)}
    except Exception as error:
        evidence["failure"] = {"stage": stage, "reason": f"unexpected {type(error).__name__}"}

    evidence["completedAt"] = utc_now()
    try:
        write_evidence(evidence_path, evidence)
    except OSError as error:
        print(f"验收失败，且无法写入证据文件：{type(error).__name__}", file=sys.stderr)
    failure = evidence["failure"]
    print(f"下单 API 验收失败（{failure['stage']}）：{failure['reason']}", file=sys.stderr)
    print(f"脱敏证据：{evidence_path}", file=sys.stderr)
    return 1


def finish_isolated_evidence(
    evidence_path: Path,
    launcher_return_code: int,
    launcher_log_path: Path | None,
) -> bool:
    evidence: dict[str, Any]
    try:
        loaded = json.loads(evidence_path.read_text(encoding="utf-8"))
        evidence = loaded if isinstance(loaded, dict) else {}
    except (OSError, json.JSONDecodeError):
        evidence = {}
    check_passed = evidence.get("passed") is True
    evidence["mode"] = "isolated-services"
    evidence["launcherExitCode"] = launcher_return_code
    evidence["passed"] = launcher_return_code == 0 and check_passed
    if launcher_log_path is not None:
        evidence["launcherLogPath"] = str(launcher_log_path)
    if not check_passed and "failure" not in evidence:
        evidence["failure"] = {"stage": "isolated-launcher", "reason": "launcher stopped before API verification completed"}
    evidence["completedAt"] = utc_now()
    try:
        write_evidence(evidence_path, evidence)
    except OSError as error:
        print(f"无法写入脱敏证据文件：{type(error).__name__}", file=sys.stderr)
        return False
    return evidence["passed"]


def run_isolated(evidence_path: Path, execution_head: str) -> int:
    if not LAUNCHER.is_file():
        print(f"缺少隔离服务启动器：{LAUNCHER}", file=sys.stderr)
        return 1

    initial_evidence = {
        "schemaVersion": 1,
        "gitHead": execution_head,
        "mode": "isolated-services",
        "startedAt": utc_now(),
        "passed": False,
        "checks": [],
    }
    try:
        write_evidence(evidence_path, initial_evidence)
    except OSError as error:
        print(f"无法创建脱敏证据文件：{type(error).__name__}", file=sys.stderr)
        return 1

    with tempfile.TemporaryDirectory(prefix="canteen-order-recovery-") as temporary_directory:
        shim_path = Path(temporary_directory) / "api-check.sh"
        python_command = " ".join(
            [
                shlex.quote(sys.executable),
                shlex.quote(str(Path(__file__).resolve())),
                "--check-only --base-url \"$MENU_API_BASE_URL\" --evidence \"$SMOKE_ORDER_EVIDENCE\"",
            ]
        )
        shim_path.write_text(f"#!/usr/bin/env bash\nset -euo pipefail\nexec {python_command}\n", encoding="utf-8")
        try:
            maven_repository = maven_repository_path()
        except SmokeCheckError as error:
            print(f"参数错误：{error}", file=sys.stderr)
            return 2
        environment = os.environ.copy()
        environment.update(
            {
                "SMOKE_API_CHECK_SCRIPT": str(shim_path),
                "SMOKE_ORDER_EVIDENCE": str(evidence_path),
                "SMOKE_SKIP_FRONTEND": "1",
                "SMOKE_VERIFY_DIETARY": "0",
                "SMOKE_FORCE_BUILD": "1",
                "SMOKE_MAVEN_REPO": str(maven_repository),
            }
        )
        print("正在启动隔离的本地服务，仅验收真实顾客注册、登录和下单 API。", flush=True)
        process = subprocess.Popen(
            ["bash", str(LAUNCHER)],
            cwd=ROOT,
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        safe_output_parts: list[str] = []
        safe_output_size = 0
        assert process.stdout is not None
        for line in process.stdout:
            safe_line = redact_launcher_output(line)
            print(safe_line, end="", flush=True)
            safe_output_parts.append(safe_line)
            safe_output_size += len(safe_line)
            while safe_output_parts and safe_output_size > MAX_FAILURE_LOG_CHARS:
                safe_output_size -= len(safe_output_parts.pop(0))
        launcher_return_code = process.wait()

    launcher_log_path = None
    if launcher_return_code != 0:
        try:
            launcher_log_path = save_failure_log("".join(safe_output_parts))
        except OSError as error:
            print(f"无法保存脱敏启动日志：{type(error).__name__}", file=sys.stderr)
    passed = finish_isolated_evidence(evidence_path, launcher_return_code, launcher_log_path)
    if passed:
        print(f"隔离下单冒烟通过；脱敏证据：{evidence_path}")
        return 0
    if launcher_log_path is not None:
        print(f"脱敏启动日志：{launcher_log_path}", file=sys.stderr)
    print(f"隔离下单冒烟失败（启动器退出码 {launcher_return_code}）；脱敏证据：{evidence_path}", file=sys.stderr)
    return launcher_return_code if launcher_return_code != 0 else 1


def parse_args(arguments: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="启动隔离服务并真实验收顾客下单，或检查已运行服务。",
        epilog=(
            "默认模式启动隔离环境并清理本次容器与卷。直接检查会在指定服务中注册临时账号并创建真实订单；"
            "证据不包含手机号、密码、令牌或完整取餐码。"
        ),
    )
    parser.add_argument("--check-only", action="store_true", help="跳过服务启动，检查已经运行的 API")
    parser.add_argument("--base-url", help="已运行网关的根 URL，例如 http://localhost:8080（配合 --check-only）")
    parser.add_argument("--evidence", type=Path, help="脱敏 JSON 证据文件路径（默认写入系统临时目录）")
    options = parser.parse_args(arguments)
    if options.check_only and not options.base_url:
        parser.error("--check-only requires --base-url")
    if not options.check_only and options.base_url:
        parser.error("--base-url is only valid with --check-only")
    return options


def main(arguments: list[str] | None = None) -> int:
    options = parse_args(sys.argv[1:] if arguments is None else arguments)
    evidence_path = (options.evidence or default_evidence_path()).expanduser().resolve()
    try:
        execution_head = current_git_head()
    except SmokeCheckError as error:
        print(f"无法记录执行版本：{error}", file=sys.stderr)
        return 1
    if options.check_only:
        try:
            base_url = validate_base_url(options.base_url)
        except SmokeCheckError as error:
            print(f"参数错误：{error}", file=sys.stderr)
            return 2
        return check_order_flow(base_url, evidence_path, execution_head)
    return run_isolated(evidence_path, execution_head)


if __name__ == "__main__":
    raise SystemExit(main())
