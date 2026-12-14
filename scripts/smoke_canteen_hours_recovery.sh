#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EVIDENCE_DIR="${CANTEEN_HOURS_EVIDENCE_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/canteen-hours-recovery.XXXXXX")}" 
mkdir -p "$EVIDENCE_DIR"
API_RUNNER="$EVIDENCE_DIR/api_runner.py"

cat > "$API_RUNNER" <<'PY'
#!/usr/bin/env python3
"""Verify timed canteen-hours recovery through the isolated HTTP services."""

import json
import os
import secrets
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


API_BASE = os.environ.get("E2E_API_BASE_URL", "").rstrip("/")
EVIDENCE_DIR = Path(os.environ.get("CANTEEN_HOURS_EVIDENCE_DIR", "."))
MYSQL_CONTAINER = os.environ.get("MYSQL_CONTAINER", "")
MYSQL_PASSWORD = os.environ.get("MYSQL_PASSWORD", "")
MERCHANT_ID = 1
BUSINESS_ZONE = ZoneInfo("Asia/Shanghai")
TRACE_PATH = EVIDENCE_DIR / "api-evidence.jsonl"


def redact(value):
    if isinstance(value, dict):
        return {
            key: "[REDACTED]" if key.lower() in {
                "password", "phone", "accesstoken", "refreshtoken", "token"
            } else redact(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact(item) for item in value]
    return value


def record(event, **details):
    entry = {
        "time": datetime.now(timezone.utc).isoformat(),
        "event": event,
        **redact(details),
    }
    with TRACE_PATH.open("a", encoding="utf-8") as trace:
        trace.write(json.dumps(entry, ensure_ascii=False, default=str) + "\n")


def request_json(method, path, data=None, headers=None):
    request_headers = {"Accept": "application/json"}
    if headers:
        request_headers.update(headers)
    body = None
    if data is not None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        request_headers["Content-Type"] = "application/json"
    request = urllib.request.Request(
        f"{API_BASE}{path}", data=body, headers=request_headers, method=method
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            status = response.status
            payload = response.read()
    except urllib.error.HTTPError as error:
        status = error.code
        payload = error.read()
    except urllib.error.URLError as error:
        record("request_error", method=method, path=path, reason=str(error.reason))
        raise RuntimeError(f"请求 {method} {path} 失败：{error.reason}") from error

    try:
        result = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        excerpt = payload[:300].decode("utf-8", errors="replace")
        record(
            "invalid_response",
            method=method,
            path=path,
            http_status=status,
            excerpt=excerpt,
        )
        raise RuntimeError(f"请求 {method} {path} 返回非 JSON 响应：{excerpt}") from error

    record(
        "http",
        method=method,
        path=path,
        http_status=status,
        request=data,
        response=result,
    )
    return result


def require_success(method, path, data=None, headers=None):
    result = request_json(method, path, data=data, headers=headers)
    if result.get("code") != 0:
        safe_result = json.dumps(redact(result), ensure_ascii=False)
        raise AssertionError(f"请求 {method} {path} 未成功：{safe_result}")
    return result.get("data")


def auth_headers(account):
    result = require_success(
        "POST",
        "/api/user/auth/login",
        {
            "phone": account["phone"],
            "password": account["password"],
            "loginType": "password",
        },
    )
    return {"Authorization": f"Bearer {result['accessToken']}"}


def register_account(nickname):
    account = {
        "phone": f"138{secrets.randbelow(100_000_000):08d}",
        "password": f"Hours-{secrets.token_hex(8)}",
        "nickname": nickname,
    }
    result = require_success("POST", "/api/user/auth/register", account)
    account["user_id"] = int(result["userId"])
    record("fixture_account_created", nickname=nickname, user_id=account["user_id"])
    return account


def mysql(sql):
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            "-e",
            "MYSQL_PWD",
            MYSQL_CONTAINER,
            "mysql",
            "-uroot",
            "-N",
            "-B",
        ],
        input=sql,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env={**os.environ, "MYSQL_PWD": MYSQL_PASSWORD},
        check=False,
    )
    if result.returncode != 0:
        record("mysql_error", stderr=result.stderr.strip())
        raise RuntimeError(f"隔离 MySQL 操作失败：{result.stderr.strip()}")
    return result.stdout.strip()


def open_schedule():
    return {
        "weeklyPeriods": [
            {
                "dayOfWeek": day,
                "openTime": "00:00:00",
                "closeTime": "23:59:59",
            }
            for day in range(1, 8)
        ],
        "paused": False,
        "resumeAt": None,
        "pauseReason": None,
    }


def original_config_payload(config):
    return {
        "weeklyPeriods": config.get("weeklyPeriods") or [],
        "paused": config.get("status") == "PAUSED",
        "resumeAt": config.get("resumeAt"),
        "pauseReason": config.get("pauseReason"),
    }


def local_time_after(seconds):
    value = datetime.now(BUSINESS_ZONE) + timedelta(seconds=seconds)
    return value.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%S")


def find_service_logs():
    if not MYSQL_CONTAINER:
        return []
    result = subprocess.run(
        [
            "docker",
            "inspect",
            "--format",
            '{{ index .Config.Labels "com.docker.compose.project.config_files" }}',
            MYSQL_CONTAINER,
        ],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode != 0:
        record("java_log_discovery_error", error=result.stderr.strip())
        return []
    compose_file = result.stdout.strip().split(",", 1)[0]
    if not compose_file:
        record("java_log_discovery_error", error="Compose 配置路径为空")
        return []
    run_dir = Path(compose_file).parent
    copied = []
    for source in sorted(run_dir.glob("canteen-*.log")):
        destination = EVIDENCE_DIR / "java-logs" / source.name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)
        copied.append(str(destination))
    record("java_logs_collected", files=copied)
    return copied


def reject_termination(signum, _frame):
    raise KeyboardInterrupt(f"收到信号 {signum}，正在执行清理")


def require_window_state(config, status, accepting):
    if config.get("status") != status or config.get("acceptingOrders") is not accepting:
        raise AssertionError(
            f"窗口状态应为 {status}，acceptingOrders={accepting}："
            f"{json.dumps(config, ensure_ascii=False)}"
        )


def merchant_order_total(headers):
    result = require_success(
        "GET",
        f"/api/order/orders?merchantId={MERCHANT_ID}&page=1&size=1",
        headers=headers,
    )
    return int(result["total"])


def main():
    if not API_BASE or not MYSQL_CONTAINER or not MYSQL_PASSWORD:
        raise RuntimeError(
            "缺少 E2E_API_BASE_URL、MYSQL_CONTAINER 或 MYSQL_PASSWORD 环境变量"
        )

    signal.signal(signal.SIGTERM, reject_termination)
    accounts = []
    original_config = None
    merchant_headers = None
    config_may_have_changed = False
    created_order_id = None
    operation_error = None
    cleanup_errors = []

    try:
        original_config = require_success(
            "GET", f"/api/menu/merchants/{MERCHANT_ID}/window-hours"
        )

        merchant = register_account("营业时间时钟恢复验收商家")
        accounts.append(merchant)
        diner = register_account("营业时间时钟恢复验收学生")
        accounts.append(diner)
        mysql(
            "UPDATE canteen_user.`user` SET role='merchant', merchant_id=1 "
            f"WHERE id={merchant['user_id']};"
        )
        record("fixture_merchant_role_assigned", merchant_id=MERCHANT_ID)
        merchant_headers = auth_headers(merchant)
        diner_headers = auth_headers(diner)

        config_path = f"/api/menu/merchants/{MERCHANT_ID}/window-hours"
        config_may_have_changed = True
        require_success("PUT", config_path, open_schedule(), merchant_headers)
        open_state = require_success("GET", config_path)
        require_window_state(open_state, "OPEN", True)
        print("通过：营业中状态通过真实 API 读取。", flush=True)
        record("stage_passed", stage="window_open")

        menu = require_success("GET", f"/api/menu/daily?merchantId={MERCHANT_ID}")
        dish = next(
            (
                item
                for item in menu.get("items", [])
                if item.get("available") is True
                and int(item.get("stockLeft") or 0) > 0
            ),
            None,
        )
        if dish is None:
            raise AssertionError("今日菜单没有可售且有库存的菜品，无法验证下单。")

        windows = require_success(
            "GET", f"/api/order/orders/pickup-windows?merchantId={MERCHANT_ID}"
        )
        slot = next(
            (
                item
                for item in windows.get("slots", [])
                if int(item.get("remaining") or 0) > 0
            ),
            None,
        )
        if slot is None:
            raise AssertionError("当前没有剩余容量的取餐时段，无法验证下单。")

        order = require_success(
            "POST",
            "/api/order/orders",
            {
                "merchantId": MERCHANT_ID,
                "items": [{"dishId": int(dish["dishId"]), "quantity": 1}],
                "pickupWindow": slot["value"],
            },
            {
                **diner_headers,
                "Idempotency-Key": f"hours-recovery-{secrets.token_hex(12)}",
            },
        )
        created_order_id = int(order["id"])
        if order.get("status") != "CREATED":
            raise AssertionError(
                "新建订单状态应为 CREATED："
                f"{json.dumps(order, ensure_ascii=False)}"
            )
        read_back = require_success(
            "GET", f"/api/order/orders/{created_order_id}", headers=diner_headers
        )
        if (
            int(read_back.get("id", -1)) != created_order_id
            or int(read_back.get("userId", -1)) != diner["user_id"]
            or int(read_back.get("merchantId", -1)) != MERCHANT_ID
            or read_back.get("status") != "CREATED"
        ):
            raise AssertionError(
                "已创建订单的回查信息不一致："
                f"{json.dumps(read_back, ensure_ascii=False)}"
            )
        print("通过：营业中允许下单，订单详情可由下单学生回查。", flush=True)
        record("stage_passed", stage="order_created_and_read_back", order_id=created_order_id)

        pause_seconds = 15
        resume_at = local_time_after(pause_seconds)
        resume_deadline = datetime.strptime(
            resume_at, "%Y-%m-%dT%H:%M:%S"
        ).replace(tzinfo=BUSINESS_ZONE)
        paused_payload = open_schedule()
        paused_payload.update(
            {
                "paused": True,
                "resumeAt": resume_at,
                "pauseReason": "时钟恢复边界验收",
            }
        )
        require_success("PUT", config_path, paused_payload, merchant_headers)
        paused_state = require_success("GET", config_path)
        require_window_state(paused_state, "PAUSED", False)
        if paused_state.get("resumeAt") is None:
            raise AssertionError("暂停状态没有返回设置的 resumeAt。")
        print("通过：未来 resumeAt 前窗口处于暂停状态。", flush=True)
        record("stage_passed", stage="paused_before_resume_at", resume_at=resume_at)

        recovered_state = None
        poll_deadline = time.monotonic() + pause_seconds + 15
        while time.monotonic() < poll_deadline:
            remaining = (resume_deadline - datetime.now(BUSINESS_ZONE)).total_seconds()
            if remaining > 0:
                time.sleep(min(0.5, remaining))
                continue
            recovered_state = require_success("GET", config_path)
            if recovered_state.get("status") == "OPEN":
                break
            time.sleep(0.5)

        if recovered_state is None:
            raise AssertionError("没有读取到 resumeAt 过期后的营业状态。")
        require_window_state(recovered_state, "OPEN", True)
        if recovered_state.get("resumeAt") is not None:
            raise AssertionError(
                "resumeAt 已过期但状态仍返回暂停时间："
                f"{json.dumps(recovered_state, ensure_ascii=False)}"
            )
        print("通过：越过 resumeAt 后窗口按保留的全周时段恢复为 OPEN。", flush=True)
        record("stage_passed", stage="clock_recovered_to_open")

        closed_payload = open_schedule()
        closed_payload["weeklyPeriods"] = []
        require_success("PUT", config_path, closed_payload, merchant_headers)
        closed_state = require_success("GET", config_path)
        require_window_state(closed_state, "CLOSED", False)
        record("stage_passed", stage="window_closed_for_rejection_check")

        count_before_rejection = merchant_order_total(merchant_headers)
        rejected = request_json(
            "POST",
            "/api/order/orders",
            {
                "merchantId": MERCHANT_ID,
                "items": [{"dishId": int(dish["dishId"]), "quantity": 1}],
                "pickupWindow": slot["value"],
            },
            {
                **diner_headers,
                "Idempotency-Key": f"hours-closed-{secrets.token_hex(12)}",
            },
        )
        if (
            rejected.get("code") != 30001
            or "窗口当前未营业，暂不能下单" not in rejected.get("message", "")
        ):
            raise AssertionError(
                "恢复后的 CLOSED 窗口没有按预期拒绝下单："
                f"{json.dumps(redact(rejected), ensure_ascii=False)}"
            )
        count_after_rejection = merchant_order_total(merchant_headers)
        if count_after_rejection != count_before_rejection:
            raise AssertionError(
                "被拒订单改变了商家订单总数："
                f"拒单前 {count_before_rejection}，拒单后 {count_after_rejection}"
            )
        print("通过：恢复后的 CLOSED 窗口拒绝下单，商家订单总数没有变化。", flush=True)
        record(
            "stage_passed",
            stage="closed_order_rejected_without_order_count_change",
            order_count=count_after_rejection,
        )
    except BaseException as error:
        operation_error = error
        record("operation_failed", error_type=type(error).__name__, message=str(error))
    finally:
        if (
            config_may_have_changed
            and original_config is not None
            and merchant_headers is not None
        ):
            try:
                require_success(
                    "PUT",
                    f"/api/menu/merchants/{MERCHANT_ID}/window-hours",
                    original_config_payload(original_config),
                    merchant_headers,
                )
                print("已恢复商家原始营业时间配置。", flush=True)
            except BaseException as error:
                cleanup_errors.append(f"恢复原营业时间配置失败：{error}")

        if accounts:
            user_ids = ",".join(str(account["user_id"]) for account in accounts)
            try:
                if created_order_id is not None:
                    mysql(
                        "DELETE FROM canteen_order.order_item "
                        f"WHERE order_id={created_order_id};\n"
                        "DELETE FROM canteen_order.stock_reservation "
                        f"WHERE order_id={created_order_id};\n"
                        "DELETE FROM canteen_order.orders "
                        f"WHERE id={created_order_id};"
                    )
                mysql(
                    "DELETE FROM canteen_user.refresh_token "
                    f"WHERE user_id IN ({user_ids});\n"
                    "DELETE FROM canteen_user.`user` "
                    f"WHERE id IN ({user_ids});"
                )
                print("已清理本次创建的订单和临时账号。", flush=True)
            except BaseException as error:
                cleanup_errors.append(f"清理临时订单或账号失败：{error}")

        try:
            find_service_logs()
        except BaseException as error:
            cleanup_errors.append(f"收集 Java 服务日志失败：{error}")

    if operation_error is not None:
        for error in cleanup_errors:
            print(error, file=sys.stderr)
        raise operation_error
    if cleanup_errors:
        raise RuntimeError("；".join(cleanup_errors))
    print("营业时间时钟恢复 API 冒烟验收全部通过。")


if __name__ == "__main__":
    main()
PY

export CANTEEN_HOURS_EVIDENCE_DIR="$EVIDENCE_DIR"
export SMOKE_API_RUNNER="$API_RUNNER"
export SMOKE_EVIDENCE_DIR="$EVIDENCE_DIR"
export SMOKE_VERIFY_DIETARY=0
export SMOKE_FORCE_BUILD=1

echo "营业时间时钟恢复验收证据目录：$EVIDENCE_DIR"
set +e
bash "$ROOT/scripts/smoke-dietary-menu.sh" 2>&1 | tee "$EVIDENCE_DIR/smoke-output.log"
SMOKE_STATUS=${PIPESTATUS[0]}
set -e
printf '%s\n' "$SMOKE_STATUS" > "$EVIDENCE_DIR/exit-status.txt"
echo "营业时间时钟恢复验收退出码：$SMOKE_STATUS"
echo "证据目录：$EVIDENCE_DIR"
exit "$SMOKE_STATUS"
