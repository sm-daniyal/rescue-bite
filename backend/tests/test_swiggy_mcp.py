from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.config import settings
from app.main import app
from app.services.swiggy_mcp_client import (
    _parse_mcp_http_payload,
    _validate_mcp_url,
)
from seed.seed import seed_all


@pytest.fixture(autouse=True)
async def _setup_db() -> None:
    await app_db.create_all_tables()
    async with app_db.AsyncSessionLocal() as db:
        await seed_all(db)


def test_parse_mcp_http_json_and_sse() -> None:
    json_payload = '{"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"restaurants":[]}}}'
    parsed_json = _parse_mcp_http_payload("application/json", json_payload)
    assert "result" in parsed_json

    sse_payload = 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\\"restaurants\\": [{\\"name\\": \\"Udupi\\"}]}"}]}}\n\n'
    parsed_sse = _parse_mcp_http_payload("text/event-stream", sse_payload)
    assert parsed_sse["id"] == 1


def test_validate_mcp_url_rejects_bad_scheme() -> None:
    assert _validate_mcp_url("https://mcp.swiggy.com/food") == "https://mcp.swiggy.com/food"
    with pytest.raises(ValueError):
        _validate_mcp_url("ftp://mcp.swiggy.com/food")


@pytest.mark.asyncio
async def test_swiggy_mcp_status_and_header_override() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res_default = await client.get("/mcp/swiggy/status")
        assert res_default.status_code == 200
        body = res_default.json()
        assert body["food_endpoint"] == "https://mcp.swiggy.com/food"
        assert body["dineout_endpoint"] == "https://mcp.swiggy.com/dineout"
        assert body["token_configured"] is False
        assert body["mode"] == "cached_campus_mcp_snapshot"
        assert "search_restaurants" in body["supported_tools"]

        res_with_header = await client.get(
            "/mcp/swiggy/status",
            headers={"X-Swiggy-MCP-Token": "oauth_demo_token_xyz"},
        )
        assert res_with_header.status_code == 200
        assert res_with_header.json()["token_configured"] is True
        assert res_with_header.json()["mode"] == "live_oauth"


@pytest.mark.asyncio
async def test_swiggy_mcp_sync_cached_fallback_creates_live_deals() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        sync_res = await client.post(
            "/mcp/swiggy/sync",
            json={"query": "JNNCE Shivamogga", "server": "food", "limit": 2},
        )
        assert sync_res.status_code == 200
        data = sync_res.json()
        assert data["status"] == "synced"
        assert data["mode"] == "simulated_mcp_manifest"
        assert data["synced_count"] == 2
        assert len(data["deals"]) == 2
        assert "search_restaurants" in data["tool_calls"][0]

        # Verify synced deals show up in /deals API cleanly
        deals_res = await client.get("/deals")
        assert deals_res.status_code == 200
        deal_ids = {d["id"] for d in deals_res.json()}
        for synced in data["deals"]:
            assert synced["deal_id"] in deal_ids


@pytest.mark.asyncio
async def test_swiggy_mcp_sync_live_oauth_mock_tool_call() -> None:
    fake_restaurants = {
        "restaurants": [
            {
                "id": 9901,
                "name": "JNNCE Annapoorna Kitchen",
                "cuisine": "South Indian",
                "delivery_time_min": 9,
                "is_veg": True,
                "featured_dish": "Ragi Mudde Meals",
                "category": "Meals",
                "price_for_two": 110,
            }
        ]
    }
    fake_menu = {
        "items": [
            {"name": "Ragi Mudde Special Meals", "is_veg": True, "price": 95}
        ]
    }

    async def _fake_tool_call(endpoint: str, token: str, tool_name: str, args: dict) -> dict:
        assert token == "live_test_token_abc"
        if tool_name == "search_restaurants":
            return fake_restaurants
        if tool_name == "get_restaurant_menu":
            return fake_menu
        return {}

    with patch("app.services.swiggy_mcp_client.call_swiggy_mcp_tool", side_effect=_fake_tool_call):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            sync_res = await client.post(
                "/mcp/swiggy/sync",
                json={"query": "Shivamogga", "server": "food", "limit": 1},
                headers={"X-Swiggy-MCP-Token": "live_test_token_abc"},
            )
    assert sync_res.status_code == 200
    body = sync_res.json()
    assert body["mode"] == "live_mcp"
    assert body["synced_count"] == 1
    assert body["deals"][0]["restaurant_name"] == "JNNCE Annapoorna Kitchen"
    assert body["deals"][0]["item_name"] == "Ragi Mudde Special Meals"
    assert body["deals"][0]["base_price"] == 95


@pytest.mark.asyncio
async def test_swiggy_mcp_sync_recovers_gracefully_on_remote_failure() -> None:
    with patch(
        "app.services.swiggy_mcp_client.call_swiggy_mcp_tool",
        new=AsyncMock(side_effect=RuntimeError("Remote MCP 401")),
    ):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            sync_res = await client.post(
                "/mcp/swiggy/sync",
                json={"query": "Shivamogga", "server": "dineout", "limit": 1},
                headers={"X-Swiggy-MCP-Token": "expired_token"},
            )
    assert sync_res.status_code == 200
    body = sync_res.json()
    assert body["mode"] == "simulated_mcp_manifest"
    assert "RuntimeError" in (body["fallback_reason"] or "")
    assert body["synced_count"] == 1


@pytest.mark.asyncio
async def test_swiggy_mcp_sync_blocked_in_production() -> None:
    orig_env = settings.environment
    settings.environment = "production"
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.post(
                "/mcp/swiggy/sync",
                json={"query": "Shivamogga", "server": "food", "limit": 1},
            )
            assert res.status_code == 403
    finally:
        settings.environment = orig_env
