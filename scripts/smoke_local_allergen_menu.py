#!/usr/bin/env python3
"""Smoke-test allergen filtering against a local synthetic HTTP menu service."""

from __future__ import annotations

import datetime as dt
import json
import sys
import threading
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import urlopen


MERCHANT_ID = 1
MERCHANT_NAME = "星云川味档口"
COUNTER_ID = "C01"
MENU_ID = 2026122201
SELL_START = "00:00:00"
SELL_END = "23:59:59"
ALLERGEN_ALIASES = {
    "花生": {"花生", "peanut", "peanuts"},
    "鱼类": {"鱼类", "鱼", "fish"},
    "牛奶": {"牛奶", "乳制品", "奶制品", "milk", "dairy"},
    "鸡蛋": {"鸡蛋", "蛋类", "egg"},
    "麸质": {"麸质", "含麸质", "小麦", "gluten", "wheat"},
    "大豆": {"大豆", "黄豆", "soy", "soya", "soybean"},
}


@dataclass(frozen=True)
class Dish:
    dish_id: int
    name: str
    price_cents: int
    stock_left: int
    ingredients: str
    allergens: str
    dietary_tags: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "dishId": self.dish_id,
            "dishName": self.name,
            "priceCents": self.price_cents,
            "stockInit": self.stock_left,
            "stockLeft": self.stock_left,
            "soldOut": False,
            "available": True,
            "availabilityFrom": SELL_START,
            "availabilityUntil": SELL_END,
            "ingredients": self.ingredients,
            "allergens": self.allergens,
            "dietaryTags": self.dietary_tags,
            "allergenInfoProvided": True,
        }


DISHES = (
    Dish(1, "麻婆豆腐", 1200, 30, "豆腐、牛肉末、辣椒、花椒", "大豆"),
    Dish(2, "回锅肉", 1600, 24, "猪肉、蒜苗、豆瓣酱", "大豆"),
    Dish(3, "水煮鱼", 2200, 18, "草鱼、豆芽、辣椒、花椒", "鱼类,大豆"),
    Dish(4, "花生香辣鸡", 1800, 20, "鸡肉、花生、辣椒、花椒", "花生,大豆"),
    Dish(5, "香菇青菜豆腐饭", 1400, 26, "香菇、青菜、豆腐、米饭", "大豆"),
)


def split_labels(value: str | None) -> set[str]:
    if not value:
        return set()
    labels: set[str] = set()
    for label in value.replace("，", ",").replace("、", ",").replace("；", ",").split(","):
        normalized = label.strip().lower()
        if normalized:
            labels.add(normalized)
    return labels


def matches_allergen(dish: Dish, requested: set[str]) -> bool:
    declared = split_labels(dish.allergens)
    for requested_label in requested:
        aliases = next(
            (values for key, values in ALLERGEN_ALIASES.items() if requested_label in values),
            {requested_label},
        )
        if declared.intersection({alias.lower() for alias in aliases}):
            return True
    return False


def menu_payload(query: dict[str, list[str]]) -> dict[str, Any]:
    merchant_values = query.get("merchantId", [str(MERCHANT_ID)])
    if merchant_values[0] != str(MERCHANT_ID):
        return {"code": 20005, "message": "商户不存在", "data": None}

    excluded = split_labels(query.get("excludedAllergens", [""])[0])
    include_unknown = query.get("includeUnknownAllergens", ["false"])[0].lower() == "true"
    max_price_raw = query.get("maxPriceCents", [""])[0]
    max_price = int(max_price_raw) if max_price_raw else None

    items: list[dict[str, Any]] = []
    for dish in DISHES:
        if max_price is not None and dish.price_cents > max_price:
            continue
        if excluded and (not dish.allergens and not include_unknown):
            continue
        if excluded and matches_allergen(dish, excluded):
            continue
        items.append(dish.as_dict())

    return {
        "code": 0,
        "message": "success",
        "data": {
            "id": MENU_ID,
            "merchantId": MERCHANT_ID,
            "merchantName": MERCHANT_NAME,
            "counterId": COUNTER_ID,
            "bizDate": dt.date.today().isoformat(),
            "sellStart": SELL_START,
            "sellEnd": SELL_END,
            "items": items,
        },
    }


class MenuHandler(BaseHTTPRequestHandler):
    server_version = "LocalSyntheticMenu/1.0"

    def do_GET(self) -> None:  # noqa: N802 - stdlib handler API
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            payload: dict[str, Any] = {"code": 0, "message": "ok"}
        elif parsed.path == "/api/menu/daily":
            payload = menu_payload(parse_qs(parsed.query, keep_blank_values=True))
        else:
            payload = {"code": 404, "message": "not found", "data": None}
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(200 if payload["code"] in (0, 20005) else 404)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, _format: str, *_args: Any) -> None:
        return


def request_json(base_url: str, path: str, params: dict[str, str] | None = None) -> dict[str, Any]:
    query = f"?{urlencode(params)}" if params else ""
    try:
        with urlopen(f"{base_url}{path}{query}", timeout=5) as response:
            return json.loads(response.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError) as exc:
        raise AssertionError(f"HTTP 请求失败：{path}{query}: {exc}") from exc


def get_menu(base_url: str, **params: str) -> dict[str, Any]:
    response = request_json(base_url, "/api/menu/daily", params)
    assert response.get("code") == 0, response
    menu = response.get("data")
    assert isinstance(menu, dict), response
    assert menu["merchantId"] == MERCHANT_ID, menu
    assert menu["merchantName"] == MERCHANT_NAME, menu
    assert menu["counterId"] == COUNTER_ID, menu
    assert menu["bizDate"] == dt.date.today().isoformat(), menu
    assert menu["sellStart"] == SELL_START and menu["sellEnd"] == SELL_END, menu
    assert isinstance(menu.get("items"), list), menu
    return menu


def dishes_by_id(menu: dict[str, Any]) -> dict[int, dict[str, Any]]:
    items = menu["items"]
    result = {int(item["dishId"]): item for item in items}
    for item in items:
        assert item.get("dishName"), item
        assert item.get("counterId", COUNTER_ID) == COUNTER_ID, item
        assert item.get("priceCents") is not None, item
        assert item.get("stockLeft") is not None, item
        assert item.get("ingredients"), item
        assert item.get("allergenInfoProvided") is True, item
    return result


def names(menu: dict[str, Any]) -> list[str]:
    return [item["dishName"] for item in menu["items"]]


def run_smoke() -> int:
    server = ThreadingHTTPServer(("127.0.0.1", 0), MenuHandler)
    thread = threading.Thread(target=server.serve_forever, name="local-menu-http", daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{server.server_port}"
    try:
        health = request_json(base_url, "/health")
        assert health == {"code": 0, "message": "ok"}, health

        baseline = get_menu(base_url)
        baseline_items = dishes_by_id(baseline)
        expected_names = [dish.name for dish in DISHES]
        assert names(baseline) == expected_names, baseline
        assert len(baseline_items) == len(DISHES), baseline

        peanut = get_menu(base_url, merchantId=str(MERCHANT_ID), excludedAllergens="花生")
        peanut_items = dishes_by_id(peanut)
        assert 4 not in peanut_items, peanut
        assert names(peanut) == ["麻婆豆腐", "回锅肉", "水煮鱼", "香菇青菜豆腐饭"], peanut

        fish = get_menu(base_url, merchantId=str(MERCHANT_ID), excludedAllergens="鱼类")
        fish_items = dishes_by_id(fish)
        assert 3 not in fish_items, fish
        assert names(fish) == ["麻婆豆腐", "回锅肉", "花生香辣鸡", "香菇青菜豆腐饭"], fish

        for filtered in (peanut, fish):
            for key in ("id", "merchantId", "merchantName", "counterId", "bizDate", "sellStart", "sellEnd"):
                assert filtered[key] == baseline[key], (key, baseline, filtered)

        print(f"本地菜单服务已启动：{base_url}")
        print(
            "基线菜单："
            f"{baseline['merchantName']}（档口 {baseline['counterId']}），"
            f"菜单 {baseline['id']}，日期 {baseline['bizDate']}，"
            f"营业 {baseline['sellStart']}-{baseline['sellEnd']}，"
            f"菜品：{', '.join(expected_names)}"
        )
        print(f"花生筛选：排除 花生香辣鸡；保留：{', '.join(names(peanut))}")
        print(f"鱼类筛选：排除 水煮鱼；保留：{', '.join(names(fish))}")
        print("本地合成菜单 HTTP 烟测通过：两种过敏原筛选、菜名、档口和菜单信息均已核对。")
        return 0
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def usage() -> None:
    print("用法：python3 scripts/smoke_canteen_allergen_filter.py [--real-service]")
    print("默认启动仅依赖 Python 标准库的本地合成菜单 HTTP 服务并执行烟测。")
    print("--real-service 运行需要 Docker/Java/Maven 的完整真实服务烟测。")


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] in {"-h", "--help"}:
        usage()
        return 0
    if len(sys.argv) == 2 and sys.argv[1] == "--real-service":
        from pathlib import Path
        import subprocess

        script = Path(__file__).resolve().with_name("smoke_allergen_menu_filter.sh")
        if not script.is_file():
            print(f"缺少菜单过敏原 API 冒烟脚本：{script}", file=sys.stderr)
            return 1
        print("正在启动隔离的真实服务，通过 HTTP 验证今日菜单过敏原筛选。", flush=True)
        return subprocess.run(["bash", str(script)], cwd=script.parent.parent, check=False).returncode
    if len(sys.argv) != 1:
        usage()
        return 2
    try:
        return run_smoke()
    except (AssertionError, ValueError) as exc:
        print(f"本地合成菜单 HTTP 烟测失败：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
