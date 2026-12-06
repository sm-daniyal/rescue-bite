import asyncio
import json
import logging
from typing import AsyncGenerator

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse

from app.models import Restaurant, Student
from app.routers.auth import get_current_partner, get_current_student
from app.services.sse_dispatcher import SSEQueue, dispatcher

logger = logging.getLogger(__name__)

router = APIRouter()


def _sse_response(event_gen: AsyncGenerator[str, None]) -> StreamingResponse:
    return StreamingResponse(
        event_gen,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


async def _stream_student_events(student_id: int) -> StreamingResponse:
    q: SSEQueue = dispatcher.register_student(student_id)

    async def event_generator() -> AsyncGenerator[str, None]:
        try:
            yield f"data: {json.dumps({'type': 'connected', 'student_id': student_id})}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=20.0)
                    if event is None:
                        break
                    yield f"data: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            logger.info("SSE client cancelled for student #%d", student_id)
        finally:
            dispatcher.unregister_student(student_id, q)

    return _sse_response(event_generator())


async def _stream_restaurant_events(restaurant_id: int) -> StreamingResponse:
    q: SSEQueue = dispatcher.register_restaurant(restaurant_id)

    async def event_generator() -> AsyncGenerator[str, None]:
        try:
            yield f"data: {json.dumps({'type': 'connected', 'restaurant_id': restaurant_id})}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=20.0)
                    if event is None:
                        break
                    yield f"data: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            logger.info("SSE client cancelled for restaurant #%d", restaurant_id)
        finally:
            dispatcher.unregister_restaurant(restaurant_id, q)

    return _sse_response(event_generator())


@router.get("/student")
async def student_sse_me(student: Student = Depends(get_current_student)) -> StreamingResponse:
    """Streams real-time flash deals and reservation updates to the authenticated student."""
    return await _stream_student_events(student.id)


@router.get("/student/{student_id}")
async def student_sse(
    student_id: int,
    student: Student = Depends(get_current_student),
) -> StreamingResponse:
    """Streams real-time flash deals and reservation status to the matching authenticated student."""
    if student.id != student_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot subscribe to another student's SSE stream",
        )
    return await _stream_student_events(student.id)


@router.get("/restaurant")
async def restaurant_sse_me(partner: Restaurant = Depends(get_current_partner)) -> StreamingResponse:
    """Streams incoming paid reservations to the authenticated partner dashboard."""
    return await _stream_restaurant_events(partner.id)


@router.get("/restaurant/{restaurant_id}")
async def restaurant_sse(
    restaurant_id: int,
    partner: Restaurant = Depends(get_current_partner),
) -> StreamingResponse:
    """Streams incoming reservations to the matching authenticated restaurant dashboard."""
    if partner.id != restaurant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot subscribe to another kitchen's SSE stream",
        )
    return await _stream_restaurant_events(partner.id)
