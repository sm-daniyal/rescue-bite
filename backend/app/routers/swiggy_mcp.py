from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.schemas import SwiggyMcpStatusOut, SwiggyMcpSyncIn, SwiggyMcpSyncOut
from app.services.swiggy_mcp_client import (
    get_swiggy_mcp_status,
    sync_campus_deals_from_swiggy_mcp,
)

router = APIRouter()


@router.get("/swiggy/status", response_model=SwiggyMcpStatusOut)
async def swiggy_mcp_status(
    x_swiggy_mcp_token: Optional[str] = Header(default=None),
) -> SwiggyMcpStatusOut:
    """Inspect configured Swiggy MCP endpoints, supported tools, and OAuth token status."""
    return get_swiggy_mcp_status(override_token=x_swiggy_mcp_token)


@router.post("/swiggy/sync", response_model=SwiggyMcpSyncOut)
async def swiggy_mcp_sync(
    payload: SwiggyMcpSyncIn,
    x_swiggy_mcp_token: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> SwiggyMcpSyncOut:
    """
    Sync campus restaurants/menus via Swiggy MCP (mcp.swiggy.com/food or /dineout)
    and publish live RescueBite flash deals + SSE push notifications.
    """
    if settings.environment != "development":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo Swiggy MCP sync endpoint is disabled in production",
        )

    return await sync_campus_deals_from_swiggy_mcp(
        db,
        query=payload.query,
        server=payload.server,
        lat=payload.lat,
        lng=payload.lng,
        limit=payload.limit,
        override_token=x_swiggy_mcp_token,
    )
