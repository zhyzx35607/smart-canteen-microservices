#!/usr/bin/env python3
import json
import secrets
import sys
import urllib.error
import urllib.request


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
    registration = api(
        base_url,
        "POST",
        "/api/user/auth/register",
        payload={"phone": phone, "password": password, "nickname": "Order flow smoke"},
    )
    token = registration.get("accessToken")
    if not token:
        raise RuntimeError(f"Registration response did not include an access token: {registration}")

    menu = api(base_url, "GET", "/api/menu/daily?merchantId=1", token=token)
    dishes = menu.get("items") or []
    dish = next(
        (
            item
            for item in dishes
            if item.get("available") is True
            and isinstance(item.get("stockLeft"), int)
            and item["stockLeft"] > 0
            and isinstance(item.get("dishId"), int)
            and isinstance(item.get("priceCents"), int)
        ),
        None,
    )
    if dish is None:
        raise RuntimeError("Today's menu has no available dish with positive stock.")

    windows = api(base_url, "GET", "/api/order/orders/pickup-windows?merchantId=1")
    slots = windows.get("slots") or []
    slot = next(
        (
            item
            for item in slots
            if item.get("value")
            and isinstance(item.get("remaining"), int)
            and item["remaining"] > 0
        ),
        None,
    )
    if slot is None:
        raise RuntimeError("No pickup window has remaining capacity.")

    quantity = 1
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
    if not order_id:
        raise RuntimeError(f"Order response did not include an order ID: {order}")

    detail = api(base_url, "GET", f"/api/order/orders/{order_id}", token=token)
    expected_total = dish["priceCents"] * quantity
    matching_items = [
        item
        for item in (detail.get("items") or [])
        if item.get("dishId") == dish["dishId"] and item.get("quantity") == quantity
    ]
    if detail.get("status") != "CREATED":
        raise RuntimeError(f"Expected a newly created order, got status {detail.get('status')!r}.")
    if len(matching_items) != 1:
        raise RuntimeError(f"Order detail does not contain the requested dish and quantity: {detail}")
    actual_total = sum(item.get("unitPrice", 0) * item.get("quantity", 0) for item in detail["items"])
    if detail.get("totalCents") != expected_total or actual_total != expected_total:
        raise RuntimeError(
            f"Order total mismatch: expected {expected_total}, totalCents={detail.get('totalCents')}, "
            f"item total={actual_total}."
        )

    print(
        f"API order smoke passed: order #{order_id}, dish {dish['dishId']} × {quantity}, "
        f"status {detail['status']}, total {detail['totalCents']} cents."
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(f"Usage: {sys.argv[0]} BASE_URL")
    try:
        run(sys.argv[1])
    except (RuntimeError, KeyError, TypeError, ValueError) as error:
        print(f"API order smoke failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
