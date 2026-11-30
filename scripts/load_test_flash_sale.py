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
    def __init__(self, base_url, token, concurrency):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.slots = asyncio.Semaphore(concurrency)

    async def call(self, method, path, body=None, key=None):
        async with self.slots:
            return await asyncio.to_thread(self.request, method, path, body, key)

    def request(self, method, path, body, key):
        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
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
    client = Client(args.base_url, args.token, args.concurrency)
    endpoint = f"/api/menu/dishes/{args.dish}/stock"
    orders = "/api/order/orders"
    body = {"merchantId": args.merchant, "items": [{"dishId": args.dish, "quantity": 1}]}
    stock = (await client.call("GET", endpoint))["stockLeft"]
    require(stock == args.stock, f"Expected {args.stock} initial units, received {stock}")
    prefix = uuid.uuid4().hex

    async def order(index):
        key = f"flash-{prefix}-{index}"
        try:
            return key, await client.call("POST", orders, body, key)
        except ApiError as error:
            if error.code == 20001:
                return None
            raise

    attempts = await asyncio.gather(*(order(index) for index in range(args.attempts)))
    placed = [attempt for attempt in attempts if attempt is not None]
    order_ids = {result["id"] for _, result in placed}
    require(len(placed) == stock, f"Expected {stock} successful orders, received {len(placed)}")
    require(len(order_ids) == stock, "Distinct successful orders reused an order ID")
    require((await client.call("GET", endpoint))["stockLeft"] == 0, "Unexpected remaining stock")

    async def verify(key, result):
        order_id = result["id"]
        replays = await asyncio.gather(
            *(client.call("POST", orders, body, key) for _ in range(args.replays))
        )
        require(all(response["id"] == order_id for response in replays), "Replay created another order")
        path = f"{orders}/{order_id}/pay"
        payments = await asyncio.gather(*(client.call("PUT", path) for _ in range(args.replays)))
        paid = payments[0]
        require(paid["status"] == "PAID", f"Order {order_id} failed payment")
        require(paid["paidCents"] > 0, f"Order {order_id} has no payment amount")
        for response in payments:
            require(
                (response["id"], response["status"], response["paidCents"], response["paidAt"])
                == (order_id, "PAID", paid["paidCents"], paid["paidAt"]),
                f"Payment replay changed the recorded payment for order {order_id}",
            )
        saved = await client.call("GET", f"{orders}/{order_id}")
        require(
            (saved["paidCents"], saved["paidAt"]) == (paid["paidCents"], paid["paidAt"]),
            f"Payment record diverged for order {order_id}",
        )

    await asyncio.gather(*(verify(key, result) for key, result in placed))
    require((await client.call("GET", endpoint))["stockLeft"] == 0, "Replay changed stock")
    print(json.dumps({
        "attempts": args.attempts,
        "initial_stock": stock,
        "sold": len(order_ids),
        "stock_rejections": args.attempts - len(placed),
        "replays_per_operation": args.replays,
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
    args.token = os.environ.get("CANTEEN_ACCESS_TOKEN")
    if not args.token:
        parser.error("Set CANTEEN_ACCESS_TOKEN to a customer access token")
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
