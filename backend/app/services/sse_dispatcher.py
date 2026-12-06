import asyncio
import logging
from typing import Any, Optional

logger = logging.getLogger(__name__)

SSEQueue = asyncio.Queue[Optional[dict[str, Any]]]


class SSEDispatcher:
    def __init__(self) -> None:
        # student_id -> set of active queues
        self._students: dict[int, set[SSEQueue]] = {}
        # restaurant_id -> set of active queues
        self._restaurants: dict[int, set[SSEQueue]] = {}

    def register_student(self, student_id: int) -> SSEQueue:
        q: SSEQueue = asyncio.Queue(maxsize=50)
        self._students.setdefault(student_id, set()).add(q)
        logger.info("Student #%d subscribed to SSE (active queues: %d)", student_id, len(self._students[student_id]))
        return q

    def unregister_student(self, student_id: int, q: SSEQueue) -> None:
        if student_id in self._students:
            self._students[student_id].discard(q)
            if not self._students[student_id]:
                del self._students[student_id]
        logger.info("Student #%d disconnected from SSE", student_id)

    def register_restaurant(self, restaurant_id: int) -> SSEQueue:
        q: SSEQueue = asyncio.Queue(maxsize=50)
        self._restaurants.setdefault(restaurant_id, set()).add(q)
        logger.info("Restaurant #%d subscribed to SSE (active queues: %d)", restaurant_id, len(self._restaurants[restaurant_id]))
        return q

    def unregister_restaurant(self, restaurant_id: int, q: SSEQueue) -> None:
        if restaurant_id in self._restaurants:
            self._restaurants[restaurant_id].discard(q)
            if not self._restaurants[restaurant_id]:
                del self._restaurants[restaurant_id]
        logger.info("Restaurant #%d disconnected from SSE", restaurant_id)

    def _evict_saturated_queue(self, bucket: dict[int, set[SSEQueue]], key: int, q: SSEQueue) -> None:
        """Close a saturated client queue cleanly so EventSource reconnects and resyncs."""
        try:
            q.get_nowait()
        except asyncio.QueueEmpty:
            pass
        try:
            q.put_nowait(None)
        except asyncio.QueueFull:
            pass
        if key in bucket:
            bucket[key].discard(q)
            if not bucket[key]:
                del bucket[key]

    async def fan_out_to_students(self, event: dict[str, Any]) -> None:
        """Broadcast an event to all connected student clients."""
        for sid, queues in list(self._students.items()):
            for q in list(queues):
                try:
                    q.put_nowait(event)
                except asyncio.QueueFull:
                    logger.warning("Student #%d SSE queue full; closing stale stream for resync", sid)
                    self._evict_saturated_queue(self._students, sid, q)

    async def notify_student(self, student_id: int, event: dict[str, Any]) -> None:
        """Send an event to all active sessions for a specific student."""
        queues = self._students.get(student_id, set())
        for q in list(queues):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                logger.warning("Student #%d SSE queue full; closing stale stream for resync", student_id)
                self._evict_saturated_queue(self._students, student_id, q)

    async def notify_restaurant(self, restaurant_id: int, event: dict[str, Any]) -> None:
        """Send an event to all active sessions for a specific restaurant dashboard."""
        queues = self._restaurants.get(restaurant_id, set())
        for q in list(queues):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                logger.warning("Restaurant #%d SSE queue full; closing stale stream for resync", restaurant_id)
                self._evict_saturated_queue(self._restaurants, restaurant_id, q)


# Global singleton dispatcher
dispatcher = SSEDispatcher()
