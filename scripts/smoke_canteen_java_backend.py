#!/usr/bin/env python3
"""Run an isolated Java backend smoke test against real menu and order APIs."""

from __future__ import annotations

import json
import os
import secrets
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent.parent
LAUNCHER = ROOT / "scripts" / "smoke-dietary-menu.sh"
CLEANUP_COMMAND = 'docker compose -p "$PROJECT" -f "$COMPOSE_FILE" down -v --remove-orphans'
MERCHANT_ID = 1
PASSWORD = "SmokePass123"


class SmokeError(RuntimeError):
    pass


def usage() -> None:
    print("用法：python3 scripts/smoke_canteen_java_backend.py [--help]")
    print("启动隔离的 Java 后端并通过真实 API 验证注册、菜单、取餐时段和下单详情。")


def validate_prerequisites() -> None:
    if not LAUNCHER.is_file():
        raise SmokeError(f"缺少隔离服务启动器：{LAUNCHER}")
    try:
        launcher_source = LAUNCHER.read_text(encoding="utf-8")
    except OSError as error:
        raise SmokeError("无法读取隔离服务启动器。") from error
    if CLEANUP_COMMAND not in launcher_source:
        raise SmokeError("隔离服务启动器未配置按项目清理 Compose 环境，拒绝启动后端冒烟。")
    if 'python3 "$SMOKE_API_CHECK_SCRIPT" --check' not in launcher_source:
        raise SmokeError("隔离服务启动器不支持 Python API 检查脚本。")


def run_smoke() -> int:
    try:
        validate_prerequisites()
    except SmokeError as error:
        print(str(error), file=sys.stderr)
        return 1

    environment = os.environ.copy()
    environment["SMOKE_SKIP_FRONTEND"] = "1"
    environment["SMOKE_FORCE_BUILD"] = "1"
    environment["SMOKE_VERIFY_DIETARY"] = "0"
    environment["SMOKE_API_CHECK_SCRIPT"] = str(Path(__file__).resolve())
    environment.pop("DIETARY_NACOS_ADDR", None)
    environment.pop("DIETARY_ROCKETMQ_NAMESRV", None)

    if not environment.get("SMOKE_MAVEN_SETTINGS"):
        default_settings = ROOT / ".smoke-settings.xml"
        if default_settings.is_file():
            environment["SMOKE_MAVEN_SETTINGS"] = str(default_settings)

    print("正在启动隔离的 Java 后端并执行真实 API 冒烟；退出时由启动器清理临时 Compose 环境。", flush=True)
    try:
        result = subprocess.run(["bash", str(LAUNCHER)], cwd=ROOT, env=environment, check=False)
    except OSError:
        print("无法启动隔离服务启动器。", file=sys.stderr)
        return 1
    return result.returncode


def require_object(value: Any, endpoint: str, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise SmokeError(f"{endpoint} 返回的数据结构无效（{label} 应为对象）。")
    return value


def require_integer(value: Any, endpoint: str, label: str, *, positive: bool = False) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or (positive and value <= 0):
        expectation = "正整数" if positive else "整数"
        raise SmokeError(f"{endpoint} 返回的数据结构无效（{label} 应为{expectation}）。")
    return value


def require_success(body: Any, endpoint: str) -> dict[str, Any]:
    response = require_object(body, endpoint, "响应")
    code = response.get("code")
    if not isinstance(code, int) or isinstance(code, bool) or code != 0:
        code_text = str(code) if type(code) in (int, str) else "缺失或无效"
        raise SmokeError(f"{endpoint} 返回 API 错误（code={code_text}）。")
    return require_object(response.get("data"), endpoint, "data")


def api_request(
    base_url: str,
    method: str,
    path: str,
    *,
    payload: dict[str, Any] | None = None,
    token: str | None = None,
    idempotency_key: str | None = None,
) -> Any:
    headers = {"Accept": "application/json"}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency_key is not None:
        headers["Idempotency-Key"] = idempotency_key

    request = urllib.request.Request(f"{base_url.rstrip('/')}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            raw_body = response.read()
    except urllib.error.HTTPError as error:
        raise SmokeError(f"{method} {path} 返回 HTTP {error.code}。") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise SmokeError(f"{method} {path} 请求失败或超时。") from None

    try:
        return json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise SmokeError(f"{method} {path} 未返回有效 JSON。") from None


def choose_menu_item(base_url: str) -> tuple[int, str, int]:
    endpoint = "GET /api/menu/daily"
    data = require_success(api_request(base_url, "GET", f"/api/menu/daily?merchantId={MERCHANT_ID}"), endpoint)
    merchant_id = require_integer(data.get("merchantId"), endpoint, "merchantId", positive=True)
    if merchant_id != MERCHANT_ID:
        raise SmokeError(f"{endpoint} 返回的商户 ID 与请求不匹配。")
    items = data.get("items")
    if not isinstance(items, list):
        raise SmokeError(f"{endpoint} 返回的数据结构无效（items 应为数组）。")

    for item in items:
        if not isinstance(item, dict):
            continue
        dish_id = item.get("dishId")
        dish_name = item.get("dishName")
        price_cents = item.get("priceCents")
        stock_left = item.get("stockLeft")
        if (
            item.get("available") is True
            and item.get("soldOut") is False
            and isinstance(dish_id, int)
            and not isinstance(dish_id, bool)
            and dish_id > 0
            and isinstance(dish_name, str)
            and dish_name.strip()
            and isinstance(price_cents, int)
            and not isinstance(price_cents, bool)
            and price_cents > 0
            and isinstance(stock_left, int)
            and not isinstance(stock_left, bool)
            and stock_left > 0
        ):
            return dish_id, dish_name.strip(), price_cents

    raise SmokeError(f"{endpoint} 没有可下单且库存、价格均有效的菜品。")


def choose_pickup_window(base_url: str) -> str:
    endpoint = "GET /api/order/orders/pickup-windows"
    data = require_success(
        api_request(base_url, "GET", f"/api/order/orders/pickup-windows?merchantId={MERCHANT_ID}"), endpoint
    )
    slots = data.get("slots")
    if not isinstance(slots, list):
        raise SmokeError(f"{endpoint} 返回的数据结构无效（slots 应为数组）。")
    for slot in slots:
        if not isinstance(slot, dict):
            continue
        value = slot.get("value")
        remaining = slot.get("remaining")
        if isinstance(value, str) and value.strip() and isinstance(remaining, int) and not isinstance(remaining, bool) and remaining > 0:
            return value
    raise SmokeError(f"{endpoint} 没有剩余容量大于零的取餐时段。")


def run_api_check() -> int:
    base_url = os.environ.get("MENU_API_BASE_URL", "").strip()
    if not base_url:
        print("缺少 MENU_API_BASE_URL；请通过隔离服务启动器运行 API 检查。", file=sys.stderr)
        return 1

    phone = f"139{secrets.randbelow(100_000_000):08d}"
    try:
        registration = require_success(
            api_request(
                base_url,
                "POST",
                "/api/user/auth/register",
                payload={"phone": phone, "password": PASSWORD, "nickname": "Java backend smoke"},
            ),
            "POST /api/user/auth/register",
        )
        token = registration.get("accessToken")
        if not isinstance(token, str) or not token:
            raise SmokeError("POST /api/user/auth/register 未返回有效访问令牌。")
        require_integer(registration.get("userId"), "POST /api/user/auth/register", "userId", positive=True)

        dish_id, dish_name, price_cents = choose_menu_item(base_url)
        pickup_window = choose_pickup_window(base_url)
        create_endpoint = "POST /api/order/orders"
        created = require_success(
            api_request(
                base_url,
                "POST",
                "/api/order/orders",
                payload={
                    "merchantId": MERCHANT_ID,
                    "pickupWindow": pickup_window,
                    "items": [{"dishId": dish_id, "quantity": 1}],
                },
                token=token,
                idempotency_key=f"java-backend-smoke-{secrets.token_hex(16)}",
            ),
            create_endpoint,
        )
        order_id = require_integer(created.get("id"), create_endpoint, "id", positive=True)

        detail_endpoint = f"GET /api/order/orders/{order_id}"
        detail = require_success(
            api_request(base_url, "GET", f"/api/order/orders/{order_id}", token=token), detail_endpoint
        )
        detail_id = require_integer(detail.get("id"), detail_endpoint, "id", positive=True)
        if detail_id != order_id:
            raise SmokeError(f"{detail_endpoint} 返回的订单 ID 与创建响应不匹配。")
        detail_merchant_id = require_integer(detail.get("merchantId"), detail_endpoint, "merchantId", positive=True)
        if detail_merchant_id != MERCHANT_ID:
            raise SmokeError(f"{detail_endpoint} 返回的商户 ID 与下单请求不匹配。")
        if detail.get("pickupWindow") != pickup_window:
            raise SmokeError(f"{detail_endpoint} 返回的取餐时段与下单请求不匹配。")

        order_items = detail.get("items")
        if not isinstance(order_items, list) or len(order_items) != 1:
            raise SmokeError(f"{detail_endpoint} 返回的订单明细数量与下单请求不匹配。")
        order_item = require_object(order_items[0], detail_endpoint, "items[0]")
        detail_dish_id = require_integer(order_item.get("dishId"), detail_endpoint, "items[0].dishId", positive=True)
        detail_dish_name = order_item.get("dishNameSnapshot")
        quantity = require_integer(order_item.get("quantity"), detail_endpoint, "items[0].quantity", positive=True)
        if detail_dish_id != dish_id or detail_dish_name != dish_name or quantity != 1:
            raise SmokeError(f"{detail_endpoint} 返回的菜品或数量与下单请求不匹配。")
        unit_price_cents = require_integer(order_item.get("unitPrice"), detail_endpoint, "items[0].unitPrice", positive=True)
        total_cents = require_integer(detail.get("totalCents"), detail_endpoint, "totalCents", positive=True)
        if unit_price_cents != price_cents or total_cents != price_cents:
            raise SmokeError(f"{detail_endpoint} 的订单总价与菜单菜品价格不匹配。")
    except SmokeError as error:
        print(f"Java 后端 API 冒烟失败：{error}", file=sys.stderr)
        return 1

    print(
        f"Java 后端 API 冒烟通过：订单 #{order_id}，菜品 {dish_name}（ID {dish_id}），"
        f"数量 1，总额 ¥{total_cents / 100:.2f}；菜单、下单及订单详情校验成功。"
    )
    return 0


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] in {"-h", "--help"}:
        usage()
        return 0
    if len(sys.argv) == 2 and sys.argv[1] == "--check":
        return run_api_check()
    if len(sys.argv) != 1:
        usage()
        return 2
    return run_smoke()


if __name__ == "__main__":
    raise SystemExit(main())
