#!/usr/bin/env python3
import json
import secrets
import sys
import urllib.error
import urllib.request


def is_integer(value):
    return isinstance(value, int) and not isinstance(value, bool)


def api(base_url, method, path, token=None, payload=None, idempotency_key=None):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if payload is not None:
        headers["Content-Type"] = "application/json"
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(f"{base_url}{path}", data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            result = json.load(response)
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"{method} {path} returned HTTP {error.code}: {detail}") from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"{method} {path} failed: {error.reason}") from error

    if result.get("code") != 0:
        raise RuntimeError(f"{method} {path} returned API error: {result}")
    return result.get("data")


def run(base_url):
    base_url = base_url.rstrip("/")
    phone = f"139{secrets.randbelow(100_000_000):08d}"
    password = f"Order-{secrets.token_hex(5)}"
    print("API 步骤 1/4：注册演示顾客并读取今日可售餐品。", flush=True)
    registration = api(
        base_url,
        "POST",
        "/api/user/auth/register",
        payload={"phone": phone, "password": password, "nickname": "下单演示顾客"},
    )
    token = registration.get("accessToken")
    if not token:
        raise RuntimeError("注册接口未返回访问令牌。")

    menu = api(base_url, "GET", "/api/menu/daily?merchantId=1", token=token)
    dishes = (menu or {}).get("items") or []
    dish = next(
        (
            item
            for item in dishes
            if item.get("available") is True
            and is_integer(item.get("stockLeft"))
            and item["stockLeft"] > 0
            and is_integer(item.get("dishId"))
            and isinstance(item.get("dishName"), str)
            and item["dishName"].strip()
            and is_integer(item.get("priceCents"))
            and item["priceCents"] >= 0
        ),
        None,
    )
    if dish is None:
        raise RuntimeError("今日菜单没有库存大于零的可售餐品。")
    print(
        f"菜单结果：{dish['dishName']}（ID {dish['dishId']}，单价 {dish['priceCents']} 分，库存 {dish['stockLeft']}）。",
        flush=True,
    )

    windows = api(base_url, "GET", "/api/order/orders/pickup-windows?merchantId=1")
    slots = windows.get("slots") or []
    slot = next(
        (
            item
            for item in slots
            if item.get("value")
            and is_integer(item.get("remaining"))
            and item["remaining"] > 0
        ),
        None,
    )
    if slot is None:
        raise RuntimeError("没有剩余容量的可选取餐时段。")
    print(f"取餐时段结果：{slot['value']}，剩余容量 {slot['remaining']}。", flush=True)

    quantity = 1
    print("API 步骤 2/4：提交真实订单。", flush=True)
    order = api(
        base_url,
        "POST",
        "/api/order/orders",
        token=token,
        idempotency_key=f"order-flow-smoke-{secrets.token_hex(16)}",
        payload={
            "merchantId": 1,
            "pickupWindow": slot["value"],
            "items": [{"dishId": dish["dishId"], "quantity": quantity}],
        },
    )
    order_id = order.get("id")
    if not is_integer(order_id) or order_id <= 0:
        raise RuntimeError("下单接口未返回有效订单编号。")
    print(f"下单结果：服务返回订单编号 {order_id}。", flush=True)

    print("API 步骤 3/4：使用服务返回的订单编号再次查询详情。", flush=True)
    detail = api(base_url, "GET", f"/api/order/orders/{order_id}", token=token)
    expected_total = dish["priceCents"] * quantity
    matching_items = [
        item
        for item in ((detail or {}).get("items") or [])
        if item.get("dishId") == dish["dishId"] and item.get("quantity") == quantity
    ]
    if not isinstance(detail, dict):
        raise RuntimeError(f"Order detail response is not an object: {detail!r}")
    if detail.get("status") != "CREATED":
        raise RuntimeError(f"Expected a newly created order, got status {detail.get('status')!r}.")
    if len(matching_items) != 1 or len(detail.get("items") or []) != 1:
        raise RuntimeError(f"Order detail does not contain the requested dish and quantity: {detail}")
    item_detail = matching_items[0]
    if item_detail.get("dishNameSnapshot") != dish["dishName"]:
        raise RuntimeError(
            f"Order dish name snapshot mismatch: expected {dish['dishName']!r}, "
            f"got {item_detail.get('dishNameSnapshot')!r}."
        )
    if not is_integer(item_detail.get("unitPrice")) or item_detail["unitPrice"] != dish["priceCents"]:
        raise RuntimeError(
            f"Order unit price mismatch: expected {dish['priceCents']}, "
            f"got {item_detail.get('unitPrice')!r}."
        )
    if not is_integer(item_detail.get("quantity")) or item_detail["quantity"] != quantity:
        raise RuntimeError(
            f"Order quantity mismatch: expected {quantity}, got {item_detail.get('quantity')!r}."
        )
    actual_total = sum(item.get("unitPrice", 0) * item.get("quantity", 0) for item in detail["items"])
    if detail.get("totalCents") != expected_total or actual_total != expected_total:
        raise RuntimeError(
            f"Order total mismatch: expected {expected_total}, totalCents={detail.get('totalCents')}, "
            f"item total={actual_total}."
        )

    print("API 步骤 4/4：核对真实订单状态、菜品快照、数量与金额。", flush=True)
    print(
        f"详情核对：餐品快照 {item_detail['dishNameSnapshot']}，数量 {item_detail['quantity']}，"
        f"单价 {item_detail['unitPrice']} 分，明细合计 {actual_total} 分，"
        f"订单金额 {detail['totalCents']} 分，实际状态 {detail['status']}"
    )
    print("API 下单查询闭环验收通过。")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(f"用法：{sys.argv[0]} BASE_URL（目标 API 服务须已启动）")
    try:
        run(sys.argv[1])
    except (RuntimeError, KeyError, TypeError, ValueError) as error:
        print(f"真实 API 下单冒烟失败：{error}", file=sys.stderr)
        raise SystemExit(1) from error
