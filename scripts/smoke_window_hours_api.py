#!/usr/bin/env python3
import json
import os
import subprocess
import sys
import uuid
from urllib.request import Request, urlopen


BUSINESS_DATE = "2026-12-08"
PERIODS = [
    {"dayOfWeek": 2, "openTime": "11:00:00", "closeTime": "13:00:00"},
    {"dayOfWeek": 2, "openTime": "17:00:00", "closeTime": "20:00:00"},
]
HOURS_PATH = "/merchants/1/window-hours"
PAUSE_REASON = "窗口营业边界验收"
USER_HEADERS = {"X-User-Id": "980001"}


def sql(statement):
    result = subprocess.run(
        ["docker", "exec", "-i", "-e", "MYSQL_PWD", os.environ["MYSQL_CONTAINER"],
         os.environ["MYSQL_CLIENT"], "-uroot", "--default-character-set=utf8mb4", "-N", "-B"],
        input=statement, text=True, capture_output=True, check=True,
        env={**os.environ, "MYSQL_PWD": os.environ["MYSQL_PASSWORD"]},
    )
    return result.stdout.strip()


def request(service, path, method="GET", payload=None, headers=None):
    body = None if payload is None else json.dumps(payload).encode()
    response = Request(
        os.environ[f"{service}_URL"] + path, data=body, method=method,
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    with urlopen(response, timeout=30) as connection:
        return json.load(connection)


def data(result):
    assert result["code"] == 0, result
    return result["data"]


def save_hours(resume_at=None):
    saved = data(request("MENU", HOURS_PATH, "PUT", {
        "weeklyPeriods": PERIODS, "paused": resume_at is not None,
        "resumeAt": resume_at, "pauseReason": PAUSE_REASON if resume_at else None,
    }, {"X-User-Role": "merchant", "X-Merchant-Id": "1"}))
    assert saved == data(request("MENU", HOURS_PATH)), "保存响应与持久化读取不一致"


def snapshot():
    return tuple(map(int, sql(f"""
        SELECT
          (SELECT stock_left FROM canteen_menu.daily_menu_item item
           JOIN canteen_menu.daily_menu menu ON menu.id = item.daily_menu_id
           WHERE menu.merchant_id = 1 AND menu.biz_date = '{BUSINESS_DATE}' AND item.dish_id = 1),
          (SELECT COUNT(*) FROM canteen_order.orders),
          (SELECT COUNT(*) FROM canteen_order.order_item),
          (SELECT COALESCE(SUM(reserved_count), 0) FROM canteen_order.pickup_window_capacity),
          (SELECT COUNT(*) FROM canteen_menu.stock_reservation);
    """).split("\t")))


def assert_daily_menu(stock):
    menu = data(request("MENU", "/daily?merchantId=1"))
    assert menu["merchantId"] == 1 and menu["bizDate"] == BUSINESS_DATE, menu
    assert len(menu["items"]) == 1, menu
    item = menu["items"][0]
    assert item["dishId"] == 1 and item["dishName"] == "麻婆豆腐", item
    assert item["stockLeft"] == stock and item["available"] is True, item


def check_boundary(fixed_time, status, next_open=None, resume_at=None):
    hours = data(request("MENU", HOURS_PATH))
    internal = data(request("MENU", "/internal/merchants/1/window-hours", headers={
        "X-Internal-Token": os.environ["INTERNAL_TOKEN"],
    }))
    assert hours == internal, "公开展示接口与正式下单依赖的内部营业接口不一致"
    accepting = status == "OPEN"
    assert hours["status"] == status and hours["acceptingOrders"] is accepting, hours
    expected_periods = [] if status == "UNCONFIGURED" else PERIODS
    assert hours["weeklyPeriods"] == expected_periods, hours
    assert hours["todayPeriods"] == [
        {"startTime": period["openTime"], "endTime": period["closeTime"]}
        for period in expected_periods
    ], hours
    assert hours["nextOpenAt"] == next_open and hours["resumeAt"] == resume_at, hours
    assert hours["pauseReason"] == (PAUSE_REASON if resume_at else None), hours
    assert_daily_menu(30)
    slots = data(request("ORDER", "/orders/pickup-windows?merchantId=1"))["slots"]
    slot = next(slot for slot in slots if slot["remaining"] > 0)
    before = snapshot()
    result = request("ORDER", "/orders", "POST", {
        "merchantId": 1, "pickupWindow": slot["value"],
        "items": [{"dishId": 1, "quantity": 1}],
    }, {**USER_HEADERS, "Idempotency-Key": f"hours-boundary-{uuid.uuid4()}"})
    if not accepting:
        assert result["code"] == 30001, result
        reason = "窗口临时暂停接单，暂不能下单" if status == "PAUSED" else "窗口当前未营业，暂不能下单"
        assert reason in result["message"], result
        if next_open:
            assert f"预计 {next_open.replace('T', ' ')[:16]} 恢复接单" in result["message"], result
        assert snapshot() == before, "拒单后库存、订单、明细、时段占用或库存预留发生变化"
        outcome = f'{result["code"]}；message={result["message"]}；库存/订单/明细/时段占用/库存预留均无变化'
    else:
        order = data(result)
        assert order["status"] == "CREATED", order
        assert order["placedAt"] == f"{BUSINESS_DATE}T{fixed_time}", order
        order_path = f'/orders/{order["id"]}'
        assert data(request("ORDER", order_path, headers=USER_HEADERS))["status"] == "CREATED"
        expected = tuple(value + delta for value, delta in zip(before, (-1, 1, 1, 1, 1)))
        assert snapshot() == expected, "成功下单未同步写入订单、库存预留或时段占用"
        assert_daily_menu(29)
        cancelled = data(request("ORDER", order_path + "/cancel", "PUT", headers=USER_HEADERS))
        assert cancelled["status"] == "CANCELLED", cancelled
        restored = tuple(value + delta for value, delta in zip(before, (0, 1, 1, 0, 1)))
        assert snapshot() == restored, "取消订单未恢复库存或时段占用"
        assert sql(f'SELECT state FROM canteen_menu.stock_reservation WHERE order_id = {int(order["id"])};') == "RESTORED"
        assert_daily_menu(30)
        outcome = "CREATED；库存30→29、订单/明细/时段占用/预留各+1；取消后库存与时段恢复"
    print(
        f"{BUSINESS_DATE}T{fixed_time} {status} acceptingOrders={str(accepting).lower()} "
        f"nextOpenAt={next_open or 'null'} resumeAt={resume_at or 'null'} "
        f"POST /orders={outcome}", flush=True,
    )


def main():
    stage = sys.argv[1]
    if stage == "setup":
        sql(f"""
            INSERT INTO canteen_menu.daily_menu (merchant_id, biz_date, sell_start, sell_end)
            VALUES (1, '{BUSINESS_DATE}', '00:00:00', '23:59:00');
            INSERT INTO canteen_menu.daily_menu_item
                (daily_menu_id, dish_id, stock_init, stock_left, availability_from, availability_until)
            SELECT id, 1, 30, 30, '00:00:00', '23:59:00' FROM canteen_menu.daily_menu
            WHERE merchant_id = 1 AND biz_date = '{BUSINESS_DATE}';
        """)
    elif stage == "10:59:59":
        check_boundary(stage, "UNCONFIGURED")
        save_hours()
        check_boundary(stage, "CLOSED", f"{BUSINESS_DATE}T11:00:00")
    elif stage == "11:00:00":
        check_boundary(stage, "OPEN")
        resume_at = f"{BUSINESS_DATE}T11:30:00"
        save_hours(resume_at)
        check_boundary(stage, "PAUSED", resume_at, resume_at)
    elif stage == "11:29:59":
        resume_at = f"{BUSINESS_DATE}T11:30:00"
        check_boundary(stage, "PAUSED", resume_at, resume_at)
    elif stage in ("11:30:00", "17:00:00"):
        check_boundary(stage, "OPEN")
    elif stage == "13:00:00":
        next_open = f"{BUSINESS_DATE}T17:00:00"
        check_boundary(stage, "CLOSED", next_open)
        resume_at = f"{BUSINESS_DATE}T14:00:00"
        save_hours(resume_at)
        check_boundary(stage, "PAUSED", next_open, resume_at)
    elif stage == "14:00:00":
        check_boundary(stage, "CLOSED", f"{BUSINESS_DATE}T17:00:00")
    elif stage == "20:00:00":
        check_boundary(stage, "CLOSED", "2026-12-15T11:00:00")
    else:
        raise ValueError(f"未知验收阶段：{stage}")


if __name__ == "__main__":
    main()
