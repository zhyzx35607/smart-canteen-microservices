#!/usr/bin/env python3
"""Exercise window-hours APIs against the isolated smoke environment."""

import json
import os
import secrets
import signal
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo


API_BASE = os.environ.get("E2E_API_BASE_URL", "").rstrip("/")
MYSQL_CONTAINER = os.environ.get("MYSQL_CONTAINER", "")
MYSQL_PASSWORD = os.environ.get("MYSQL_PASSWORD", "")
MERCHANT_ID = 1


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
        with urllib.request.urlopen(request, timeout=15) as response:
            payload = response.read()
    except urllib.error.HTTPError as error:
        payload = error.read()
    except urllib.error.URLError as error:
        raise RuntimeError(f"请求 {method} {path} 失败：{error.reason}") from error
    try:
        return json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        excerpt = payload[:300].decode("utf-8", errors="replace")
        raise RuntimeError(f"请求 {method} {path} 返回非 JSON 响应：{excerpt}") from error


def require_success(method, path, data=None, headers=None):
    result = request_json(method, path, data=data, headers=headers)
    if result.get("code") != 0:
        raise AssertionError(
            f"请求 {method} {path} 未成功：{json.dumps(result, ensure_ascii=False)}"
        )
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
        "paused": config.get("paused") is True or config.get("status") == "PAUSED",
        "resumeAt": config.get("resumeAt"),
        "pauseReason": config.get("pauseReason"),
    }


def mysql_local_time_after(hours):
    return (
        datetime.now(ZoneInfo("Asia/Shanghai")) + timedelta(hours=hours)
    ).replace(microsecond=0).isoformat()


def reject_termination(signum, _frame):
    raise KeyboardInterrupt(f"收到信号 {signum}，正在执行清理")


def main():
    if not API_BASE or not MYSQL_CONTAINER or not MYSQL_PASSWORD:
        raise RuntimeError("缺少 E2E_API_BASE_URL、MYSQL_CONTAINER 或 MYSQL_PASSWORD 环境变量")

    signal.signal(signal.SIGTERM, reject_termination)
    accounts = []
    original_config = None
    merchant_headers = None
    config_may_have_changed = False
    operation_error = None
    cleanup_errors = []

    try:
        original_config = require_success(
            "GET", f"/api/menu/merchants/{MERCHANT_ID}/window-hours"
        )

        merchant = register_account("窗口营业时间 API 验收商家")
        accounts.append(merchant)
        diner = register_account("窗口营业时间 API 验收学生")
        accounts.append(diner)

        mysql(
            "UPDATE canteen_user.`user` SET role='merchant', merchant_id=1 "
            f"WHERE id={merchant['user_id']};"
        )
        merchant_headers = auth_headers(merchant)
        diner_headers = auth_headers(diner)

        config_path = f"/api/menu/merchants/{MERCHANT_ID}/window-hours"
        config_may_have_changed = True
        require_success("PUT", config_path, open_schedule(), merchant_headers)
        open_state = require_success("GET", config_path)
        if open_state.get("status") != "OPEN" or open_state.get("acceptingOrders") is not True:
            raise AssertionError(
                "全周营业配置未进入 OPEN 接单状态："
                f"{json.dumps(open_state, ensure_ascii=False)}"
            )
        print("通过：全周营业时段已保存，窗口处于 OPEN 接单状态。", flush=True)

        menu = require_success("GET", f"/api/menu/daily?merchantId={MERCHANT_ID}")
        dish = next(
            (
                item
                for item in menu.get("items", [])
                if item.get("available") is True and int(item.get("stockLeft") or 0) > 0
            ),
            None,
        )
        if dish is None:
            raise AssertionError("今日菜单没有可售且有库存的菜品，无法验证暂停下单拒绝。")

        windows = require_success(
            "GET", f"/api/order/orders/pickup-windows?merchantId={MERCHANT_ID}"
        )
        slot = next(
            (item for item in windows.get("slots", []) if int(item.get("remaining") or 0) > 0),
            None,
        )
        if slot is None:
            raise AssertionError("当前没有剩余容量的取餐时段，无法验证暂停下单拒绝。")

        pause_reason = "API 冒烟验收：窗口临时暂停"
        paused_payload = open_schedule()
        paused_payload.update(
            {
                "paused": True,
                "resumeAt": mysql_local_time_after(2),
                "pauseReason": pause_reason,
            }
        )
        require_success("PUT", config_path, paused_payload, merchant_headers)
        paused_state = require_success("GET", config_path)
        if paused_state.get("status") != "PAUSED" or paused_state.get("acceptingOrders") is not False:
            raise AssertionError(
                f"暂停配置未进入 PAUSED 状态：{json.dumps(paused_state, ensure_ascii=False)}"
            )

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
                "Idempotency-Key": f"window-hours-paused-{secrets.token_hex(12)}",
            },
        )
        if rejected.get("code") != 30001 or "窗口临时暂停接单，暂不能下单" not in rejected.get("message", ""):
            raise AssertionError(
                "暂停期间订单未按预期被业务拒绝："
                f"{json.dumps(rejected, ensure_ascii=False)}"
            )
        print("通过：暂停状态已同步，学生订单被 30001 业务码拒绝。", flush=True)
    except BaseException as error:
        operation_error = error
    finally:
        if config_may_have_changed and original_config is not None and merchant_headers is not None:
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
                mysql(
                    "DELETE FROM canteen_user.refresh_token "
                    f"WHERE user_id IN ({user_ids});\n"
                    "DELETE FROM canteen_user.`user` "
                    f"WHERE id IN ({user_ids});"
                )
                print("已清理本次创建的临时商家和学生账号。", flush=True)
            except BaseException as error:
                cleanup_errors.append(f"清理临时账号失败：{error}")

    if operation_error is not None:
        for error in cleanup_errors:
            print(error, file=sys.stderr)
        raise operation_error
    if cleanup_errors:
        raise RuntimeError("；".join(cleanup_errors))
    print("窗口营业时间 API 冒烟验收全部通过。")


if __name__ == "__main__":
    main()
