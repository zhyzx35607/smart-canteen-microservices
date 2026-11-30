#!/usr/bin/env python3
"""Race orders and duplicate payments against an isolated, limited-stock menu."""
import argparse
import asyncio
import json
import os
import sys
import uuid
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class ApiError(Exception):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


class Client:
    def __init__(self, base_url, concurrency):
        self.base_url = base_url.rstrip("/")
        self.slots = asyncio.Semaphore(concurrency)

    async def call(self, token, method, path, body=None, key=None):
        async with self.slots:
            return await asyncio.to_thread(self.request, token, method, path, body, key)

    def request(self, token, method, path, body, key):
        headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        if key:
            headers["Idempotency-Key"] = key
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = Request(
            self.base_url + path,
            data=json.dumps(body).encode() if body is not None else None,
            method=method,
            headers=headers,
        )
        try:
            response = urlopen(request, timeout=20)
        except HTTPError as error:
            response = error
        with response:
            try:
                result = json.load(response)
            except ValueError as error:
                raise ApiError(response.status, "Server did not return JSON") from error
            if result.get("code") != 0 or response.status >= 400:
                raise ApiError(result["code"] or response.status, result.get("message", ""))
            return result["data"]


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


async def run(args):
    client = Client(args.base_url, args.concurrency)
    endpoint = f"/api/menu/dishes/{args.dish}/stock"
    orders = "/api/order/orders"
    body = {"merchantId": args.merchant, "items": [{"dishId": args.dish, "quantity": 1}]}
    stock = (await client.call(args.tokens[0], "GET", endpoint))["stockLeft"]
    require(stock == args.stock, f"Expected {args.stock} initial units, received {stock}")
    prefix = uuid.uuid4().hex

    async def order(index):
        token = args.tokens[index % len(args.tokens)]
        key = f"flash-{prefix}-{index}"
        try:
            return token, key, await client.call(token, "POST", orders, body, key)
        except ApiError as error:
            if error.code == 20001:
                return None
            raise

    attempts = await asyncio.gather(*(order(index) for index in range(args.attempts)))
    placed = [attempt for attempt in attempts if attempt is not None]
    order_ids = {result["id"] for _, _, result in placed}
    require(len(placed) == stock, f"Expected {stock} successful orders, received {len(placed)}")
    require(len(order_ids) == stock, "Distinct successful orders reused an order ID")
    require((await client.call(args.tokens[0], "GET", endpoint))["stockLeft"] == 0,
            "Unexpected remaining stock")

    async def verify(token, key, result):
        order_id = result["id"]
        replays = await asyncio.gather(
            *(client.call(token, "POST", orders, body, key) for _ in range(args.replays))
        )
        require(all(response["id"] == order_id for response in replays), "Replay created another order")
        path = f"{orders}/{order_id}/pay"
        payments = await asyncio.gather(
            *(client.call(token, "PUT", path) for _ in range(args.replays))
        )
        paid = payments[0]
        require(paid["status"] == "PAID", f"Order {order_id} failed payment")
        require(paid["paidCents"] == result["totalCents"] > 0 and paid["paidAt"],
                f"Order {order_id} has an invalid payment record")
        for response in payments:
            require(
                (response["id"], response["status"], response["paidCents"], response["paidAt"])
                == (order_id, "PAID", paid["paidCents"], paid["paidAt"]),
                f"Payment replay changed the recorded payment for order {order_id}",
            )
        saved = await client.call(token, "GET", f"{orders}/{order_id}")
        require(
            (saved["id"], saved["status"], saved["paidCents"], saved["paidAt"])
            == (order_id, "PAID", paid["paidCents"], paid["paidAt"]),
            f"Payment record diverged for order {order_id}",
        )
        return saved["paidCents"]

    charges = await asyncio.gather(*(verify(*attempt) for attempt in placed))
    remaining = (await client.call(args.tokens[0], "GET", endpoint))["stockLeft"]
    expected_cents = sum(result["totalCents"] for _, _, result in placed)
    charged_cents = sum(charges)
    require(remaining == 0, "Replay changed stock")
    require(charged_cents == expected_cents,
            f"Expected {expected_cents} charged cents, received {charged_cents}")
    print(json.dumps({
        "attempts": args.attempts,
        "buyers": min(len(args.tokens), args.attempts),
        "initial_stock": stock,
        "sold": len(order_ids),
        "remaining_stock": remaining,
        "stock_rejections": args.attempts - len(placed),
        "replays_per_operation": args.replays,
        "payment_requests": len(placed) * args.replays,
        "recorded_payments": len(charges),
        "expected_cents": expected_cents,
        "charged_cents": charged_cents,
        "oversold": 0,
        "duplicate_payments": 0,
    }, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://localhost:8080")
    parser.add_argument("--merchant", type=int, required=True)
    parser.add_argument("--dish", type=int, required=True)
    parser.add_argument("--stock", type=int, required=True)
    parser.add_argument("--attempts", type=int, default=100)
    parser.add_argument("--concurrency", type=int, default=24)
    parser.add_argument("--replays", type=int, default=3)
    args = parser.parse_args()
    token_list = os.environ.get("CANTEEN_ACCESS_TOKENS") or os.environ.get("CANTEEN_ACCESS_TOKEN", "")
    args.tokens = list(dict.fromkeys(token.strip() for token in token_list.split(",") if token.strip()))
    if not args.tokens:
        parser.error("Set CANTEEN_ACCESS_TOKENS to comma-separated customer tokens")
    if not (args.merchant > 0 and args.dish > 0 and args.attempts > args.stock > 0
            and args.concurrency > 1 and args.replays > 1):
        parser.error("Use positive IDs, attempts > stock > 0, and concurrency/replays > 1")
    try:
        asyncio.run(run(args))
    except (ApiError, URLError, RuntimeError, KeyError, TypeError, TimeoutError) as error:
        print(f"Flash-sale verification failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
