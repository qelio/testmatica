"""Разовая проверка архива через уже действующие методы сервисов. Только чтение."""
import asyncio
import json
from uuid import UUID

from app import orders
from app.config import settings
from app.deps import assessment, video


async def query(assignment, attempt, sources):
    teacher = settings.ai_pilot_teacher_id
    items = await orders.eligible(UUID(teacher), UUID(assignment))
    if not attempt:
        return [dict(id=k, seconds=i["duration_s"], parts=i["recordings"]) for k, i in items.items()]
    item = items.get(attempt)
    if not item:
        return None
    if not sources:
        return item["recordings"]
    data = await assessment.get(f"/internal/proctoring/attempts/{attempt}/timeline", params={"teacher_id": teacher})
    scope = dict(assignment_id=assignment, teacher_id=teacher, attempt_id=attempt, student_id=item["student_id"])
    parts = {rid: await video.post(f"/internal/proctoring/recordings/{rid}/source", json=scope)
             for rid in item["recordings"]}
    return dict(data=data, sources=parts)
