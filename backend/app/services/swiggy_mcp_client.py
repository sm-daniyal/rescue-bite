"""
Swiggy MCP Client & Catalog Sync Service.

Connects to Swiggy Builders Club Streamable HTTP MCP endpoints:
- Food:    POST https://mcp.swiggy.com/food (search_restaurants, get_restaurant_menu, search_menu)
- Dineout: POST https://mcp.swiggy.com/dineout (search_restaurants_dineout, get_restaurant_details)

Uses OAuth 2.1 Bearer authentication when SWIGGY_MCP_ACCESS_TOKEN (or request
X-Swiggy-MCP-Token header) is provided. Falls back deterministically to the local
JNNCE Shivamogga MCP tool response snapshot when offline or unauthenticated.
"""

from datetime import timedelta
import json
import logging
from typing import Any, Literal, Optional
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import (
    FlashDeal,
    InventorySnapshot,
    MenuItem,
    Restaurant,
    SurplusEvent,
)
from app.schemas import (
    FlashDealOut,
    MenuItemOut,
    RestaurantOut,
    SwiggyMcpStatusOut,
    SwiggyMcpSyncedDealOut,
    SwiggyMcpSyncOut,
)
from app.services.auth_service import hash_secret
from app.services.gemini_client import recommend_discount_for_event_async
from app.services.sse_dispatcher import dispatcher
from app.utils.time import ensure_utc, utc_now

logger = logging.getLogger(__name__)

SUPPORTED_MCP_TOOLS = [
    "search_restaurants",
    "get_restaurant_menu",
    "search_menu",
    "search_restaurants_dineout",
]

# Grounded JNNCE Shivamogga Swiggy-style restaurant/menu snapshot matching MCP tool schemas
_CACHED_CAMPUS_MCP_CATALOG: list[dict[str, Any]] = [
    {
        "restaurant_name": "Meenakshi Bhavan Darshini",
        "lat": 13.9340,
        "lng": 75.5715,
        "cuisine_type": "Darshini",
        "avg_prep_time_min": 5,
        "item_name": "Ghee Masala Dosa",
        "category": "Breakfast",
        "is_vegetarian": True,
        "base_price": 75,
        "portions": 8,
        "avg_daily_sold": 120,
    },
    {
        "restaurant_name": "Hotel Samrat Ashok",
        "lat": 13.9315,
        "lng": 75.5692,
        "cuisine_type": "South Indian",
        "avg_prep_time_min": 8,
        "item_name": "Bisi Bele Bath Bowl",
        "category": "Rice",
        "is_vegetarian": True,
        "base_price": 90,
        "portions": 6,
        "avg_daily_sold": 85,
    },
    {
        "restaurant_name": "Biryani Paradise",
        "lat": 13.9270,
        "lng": 75.5655,
        "cuisine_type": "North Indian",
        "avg_prep_time_min": 12,
        "item_name": "Chicken Dum Biryani Box",
        "category": "Biryani",
        "is_vegetarian": False,
        "base_price": 180,
        "portions": 7,
        "avg_daily_sold": 95,
    },
]


def _validate_mcp_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"https", "http"} or not parsed.netloc:
        raise ValueError(f"Invalid Swiggy MCP endpoint URL: {url}")
    return url.strip()


def get_swiggy_mcp_status(override_token: Optional[str] = None) -> SwiggyMcpStatusOut:
    """Return Swiggy MCP configuration metadata without exposing token material."""
    active_token = (override_token or settings.swiggy_mcp_access_token or "").strip()
    has_token = bool(active_token)
    return SwiggyMcpStatusOut(
        food_endpoint=settings.swiggy_mcp_food_url,
        dineout_endpoint=settings.swiggy_mcp_dineout_url,
        token_configured=has_token,
        mode="live_oauth" if has_token else "cached_campus_mcp_snapshot",
        supported_tools=list(SUPPORTED_MCP_TOOLS),
    )


def _parse_mcp_http_payload(content_type: str, body_text: str) -> dict[str, Any]:
    """Parse Streamable HTTP MCP response whether returned as JSON or SSE lines."""
    if "text/event-stream" in content_type.lower() or body_text.lstrip().startswith("data:"):
        last_json: dict[str, Any] = {}
        for line in body_text.splitlines():
            stripped = line.strip()
            if stripped.startswith("data:"):
                raw = stripped[5:].strip()
                if not raw or raw == "[DONE]":
                    continue
                try:
                    parsed = json.loads(raw)
                    if isinstance(parsed, dict):
                        last_json = parsed
                except json.JSONDecodeError:
                    continue
        return last_json
    parsed = json.loads(body_text)
    return parsed if isinstance(parsed, dict) else {}


def _extract_mcp_text_json(rpc_payload: dict[str, Any]) -> Any:
    """Extract structured JSON or text blocks from a JSON-RPC 2.0 MCP tools/call result."""
    if "error" in rpc_payload:
        err = rpc_payload["error"]
        raise RuntimeError(f"MCP error: {err}")

    result = rpc_payload.get("result", {})
    if not isinstance(result, dict):
        return result

    if "structuredContent" in result:
        return result["structuredContent"]

    content = result.get("content", [])
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text":
                text_val = str(block.get("text", "")).strip()
                if not text_val:
                    continue
                try:
                    return json.loads(text_val)
                except json.JSONDecodeError:
                    return {"text": text_val}
    return result


async def call_swiggy_mcp_tool(
    endpoint_url: str,
    access_token: str,
    tool_name: str,
    arguments: dict[str, Any],
) -> Any:
    """Invoke a single MCP JSON-RPC 2.0 tools/call against a Swiggy MCP endpoint."""
    clean_url = _validate_mcp_url(endpoint_url)
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": arguments,
        },
    }
    headers = {
        "Authorization": f"Bearer {access_token.strip()}",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    async with httpx.AsyncClient(timeout=settings.swiggy_mcp_timeout_seconds) as client:
        resp = await client.post(clean_url, json=payload, headers=headers)
        resp.raise_for_status()
        parsed = _parse_mcp_http_payload(resp.headers.get("content-type", ""), resp.text)
        return _extract_mcp_text_json(parsed)


def _normalize_live_restaurants(
    raw_restaurants: Any,
    limit: int,
) -> list[dict[str, Any]]:
    """Map Swiggy MCP search_restaurants / dineout payloads into RescueBite dish candidates."""
    candidates: list[dict[str, Any]] = []
    if isinstance(raw_restaurants, dict):
        rows = (
            raw_restaurants.get("restaurants")
            or raw_restaurants.get("items")
            or raw_restaurants.get("results")
            or []
        )
    elif isinstance(raw_restaurants, list):
        rows = raw_restaurants
    else:
        rows = []

    for row in rows[:limit]:
        if not isinstance(row, dict):
            continue
        rest_name = str(row.get("name") or row.get("restaurant_name") or "Swiggy Partner Kitchen").strip()
        menu_items = row.get("menu") or row.get("items") or []
        first_dish = menu_items[0] if isinstance(menu_items, list) and menu_items and isinstance(menu_items[0], dict) else {}

        dish_name = str(
            first_dish.get("name")
            or row.get("featured_dish")
            or f"{rest_name} Break Box"
        ).strip()
        category = str(first_dish.get("category") or row.get("category") or "Meals").strip() or "Meals"
        is_veg = bool(first_dish.get("is_veg", first_dish.get("is_vegetarian", row.get("is_veg", True))))
        raw_price = first_dish.get("price") or row.get("price_for_two") or 120
        try:
            base_price = max(30, min(500, int(float(raw_price))))
        except (TypeError, ValueError):
            base_price = 120

        candidates.append(
            {
                "id": row.get("id") or row.get("restaurant_id"),
                "restaurant_name": rest_name,
                "lat": float(row.get("lat") or settings.jnnce_lat),
                "lng": float(row.get("lng") or settings.jnnce_lng),
                "cuisine_type": str(row.get("cuisine") or row.get("cuisine_type") or "South Indian"),
                "avg_prep_time_min": int(row.get("delivery_time_min") or row.get("avg_prep_time_min") or 10),
                "item_name": dish_name,
                "category": category,
                "is_vegetarian": is_veg,
                "base_price": base_price,
                "portions": 6,
                "avg_daily_sold": 80,
            }
        )
    return candidates


async def sync_campus_deals_from_swiggy_mcp(
    db: AsyncSession,
    *,
    query: str = "Shivamogga JNNCE",
    server: Literal["food", "dineout"] = "food",
    lat: float = 13.9299,
    lng: float = 75.5681,
    limit: int = 3,
    override_token: Optional[str] = None,
) -> SwiggyMcpSyncOut:
    """
    Discover restaurants/menus via Swiggy MCP (live OAuth when configured, deterministic
    campus snapshot fallback otherwise) and publish live surplus FlashDeals + SSE fan-out.
    """
    endpoint_url = settings.swiggy_mcp_food_url if server == "food" else settings.swiggy_mcp_dineout_url
    search_tool = "search_restaurants" if server == "food" else "search_restaurants_dineout"
    menu_tool = "get_restaurant_menu" if server == "food" else "get_restaurant_details"

    token = (override_token or settings.swiggy_mcp_access_token or "").strip()
    tool_calls: list[str] = []
    mode = "simulated_mcp_manifest"
    fallback_reason: Optional[str] = None
    candidates: list[dict[str, Any]] = []

    if token:
        try:
            tool_calls.append(f"{search_tool}(query={query!r}, lat={lat:.4f}, lng={lng:.4f})")
            search_res = await call_swiggy_mcp_tool(
                endpoint_url,
                token,
                search_tool,
                {"query": query, "lat": lat, "lng": lng, "limit": limit},
            )
            candidates = _normalize_live_restaurants(search_res, limit=limit)
            if candidates and server == "food":
                first_id = candidates[0].get("id")
                if first_id is not None:
                    tool_calls.append(f"{menu_tool}(restaurant_id={first_id})")
                    menu_res = await call_swiggy_mcp_tool(
                        endpoint_url,
                        token,
                        menu_tool,
                        {"restaurant_id": first_id},
                    )
                    if isinstance(menu_res, dict) and isinstance(menu_res.get("items"), list) and menu_res["items"]:
                        top_dish = menu_res["items"][0]
                        if isinstance(top_dish, dict) and top_dish.get("name"):
                            candidates[0]["item_name"] = str(top_dish["name"])
                            candidates[0]["is_vegetarian"] = bool(top_dish.get("is_veg", True))
                            if top_dish.get("price"):
                                candidates[0]["base_price"] = max(30, min(500, int(float(top_dish["price"]))))
            if candidates:
                mode = "live_mcp"
            else:
                fallback_reason = "Swiggy MCP returned no matching local restaurants; used cached campus snapshot"
        except (httpx.HTTPError, json.JSONDecodeError, RuntimeError, ValueError) as exc:
            fallback_reason = f"Swiggy MCP unreachable/rejected ({type(exc).__name__}); used cached campus snapshot"
            logger.warning("Swiggy MCP live sync fallback triggered: %s", exc)
    else:
        fallback_reason = "No SWIGGY_MCP_ACCESS_TOKEN set; executed deterministic campus MCP manifest snapshot"
        tool_calls.extend(
            [
                f"{search_tool}(query={query!r}, lat={lat:.4f}, lng={lng:.4f}) [cached]",
                f"{menu_tool}(outlet_batch={limit}) [cached]",
            ]
        )

    if not candidates:
        candidates = [dict(c) for c in _CACHED_CAMPUS_MCP_CATALOG[:limit]]

    now = utc_now()
    synced_deals: list[SwiggyMcpSyncedDealOut] = []
    sse_payloads: list[dict[str, Any]] = []

    for cand in candidates:
        rest_stmt = select(Restaurant).where(Restaurant.name == cand["restaurant_name"]).limit(1)
        restaurant = (await db.execute(rest_stmt)).scalar_one_or_none()
        if not restaurant:
            restaurant = Restaurant(
                name=cand["restaurant_name"],
                lat=cand["lat"],
                lng=cand["lng"],
                cuisine_type=cand["cuisine_type"],
                avg_prep_time_min=cand["avg_prep_time_min"],
                reliability_score=0.95,
                partner_passcode_hash=hash_secret("123456"),
            )
            db.add(restaurant)
            await db.flush()

        item_stmt = (
            select(MenuItem)
            .where(
                MenuItem.restaurant_id == restaurant.id,
                MenuItem.name == cand["item_name"],
            )
            .limit(1)
        )
        menu_item = (await db.execute(item_stmt)).scalar_one_or_none()
        if not menu_item:
            menu_item = MenuItem(
                restaurant_id=restaurant.id,
                name=cand["item_name"],
                base_price=cand["base_price"],
                category=cand["category"],
                is_vegetarian=cand["is_vegetarian"],
            )
            db.add(menu_item)
            await db.flush()

        portions = int(cand["portions"])
        snap = InventorySnapshot(
            restaurant_id=restaurant.id,
            item_id=menu_item.id,
            timestamp=now,
            quantity_available=portions,
            avg_daily_sold=int(cand["avg_daily_sold"]),
            confidence_score=0.92,
        )
        db.add(snap)

        rec = await recommend_discount_for_event_async(
            restaurant_name=restaurant.name,
            cuisine=restaurant.cuisine_type or "Campus Kitchen",
            item_name=menu_item.name,
            base_price=menu_item.base_price,
            quantity=portions,
            window_minutes=45,
        )
        discount_pct = int(rec.get("discount_pct", 40))
        reasoning = f"[Swiggy MCP · {server}] {rec.get('reasoning', 'Campus surplus clearance.')}"

        window_end = now + timedelta(minutes=45)
        event = SurplusEvent(
            restaurant_id=restaurant.id,
            item_id=menu_item.id,
            triggered_at=now,
            expires_at=window_end,
            status="active",
            score=0.91,
        )
        db.add(event)
        await db.flush()

        deal = FlashDeal(
            surplus_event_id=event.id,
            discount_pct=discount_pct,
            ai_recommended_discount=discount_pct,
            gemini_reasoning_snippet=reasoning,
            deal_window_start=now,
            deal_window_end=window_end,
            portions_total=portions,
            portions_remaining=portions,
        )
        db.add(deal)
        await db.flush()

        synced_deals.append(
            SwiggyMcpSyncedDealOut(
                deal_id=deal.id,
                restaurant_name=restaurant.name,
                item_name=menu_item.name,
                category=menu_item.category,
                is_vegetarian=menu_item.is_vegetarian,
                base_price=menu_item.base_price,
                discount_pct=deal.discount_pct,
                portions_remaining=deal.portions_remaining,
            )
        )

        deal_out = FlashDealOut(
            id=deal.id,
            surplus_event_id=deal.surplus_event_id,
            discount_pct=deal.discount_pct,
            ai_recommended_discount=deal.ai_recommended_discount,
            gemini_reasoning_snippet=deal.gemini_reasoning_snippet,
            deal_window_start=ensure_utc(deal.deal_window_start),
            deal_window_end=ensure_utc(deal.deal_window_end),
            portions_total=deal.portions_total,
            portions_remaining=deal.portions_remaining,
            restaurant=RestaurantOut.model_validate(restaurant),
            item=MenuItemOut.model_validate(menu_item),
        )
        sse_payloads.append(deal_out.model_dump(mode="json"))

    await db.commit()

    for deal_dict in sse_payloads:
        await dispatcher.fan_out_to_students({"type": "new_deal", "deal": deal_dict})

    return SwiggyMcpSyncOut(
        status="synced",
        server_used=server,
        endpoint=endpoint_url,
        mode=mode,
        fallback_reason=fallback_reason,
        tool_calls=tool_calls,
        synced_count=len(synced_deals),
        deals=synced_deals,
    )
