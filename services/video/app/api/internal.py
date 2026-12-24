"""Вебхуки LiveKit. Путь /internal наружу не публикуется; подлинность — по подписи LiveKit."""

import logging
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from .. import proctoring, rooms, storage
from ..models import ProctorRecording
from ..config import settings
from ..deps import db, livekit

router = APIRouter(prefix="/internal", tags=["internal"])
log = logging.getLogger(__name__)


@router.post("/webhooks/livekit", status_code=204)
async def livekit_webhook(
    request: Request, background: BackgroundTasks, authorization: str = Header(""), session: AsyncSession = Depends(db.session)
) -> None:
    body = (await request.body()).decode()
    try:
        event = livekit.parse_webhook(body, authorization)
    except Exception as e:
        raise ApiError(401, "invalid_signature", "Неверная подпись вебхука") from e
    if (event.event == "track_published" and event.track_source == "SCREEN_SHARE"
            and (event.room or "").startswith(proctoring.PREFIX)):
        proctoring.enqueue(event)
        return
    await rooms.on_webhook(session, event)
    await session.commit()
    if event.event == "egress_ended" and event.egress_id and (event.room or "").startswith(proctoring.PREFIX):
        background.add_task(proctoring.resume_after_end, event.egress_id)


class RecordingsIn(BaseModel):
    assignment_id: UUID
    teacher_id: UUID
    attempt_ids: list[UUID]


@router.post("/proctoring/recordings", dependencies=[Depends(internal_guard(settings.internal_token))])
async def recordings(body: RecordingsIn, session: AsyncSession = Depends(db.session)):
    """Метаданные всех фрагментов, включая ошибки. Ссылки и ключи S3 не выдаём."""
    rows = await session.scalars(select(ProctorRecording).where(
        ProctorRecording.assignment_id == body.assignment_id, ProctorRecording.teacher_id == body.teacher_id,
        ProctorRecording.attempt_id.in_(body.attempt_ids)).order_by(ProctorRecording.id))
    return [dict(id=r.id, attempt_id=r.attempt_id, student_id=r.student_id, status=r.status,
                 expires_at=r.expires_at, duration_s=r.duration_s, size=r.size) for r in rows]


class SourceIn(BaseModel):
    teacher_id: UUID
    assignment_id: UUID
    student_id: UUID
    attempt_id: UUID


@router.post("/proctoring/recordings/{recording_id}/source", dependencies=[Depends(internal_guard(settings.internal_token))])
async def source(recording_id: UUID, body: SourceIn, session: AsyncSession = Depends(db.session)):
    row = await session.get(ProctorRecording, recording_id)
    ttl = int((row.expires_at - datetime.now(UTC)).total_seconds()) if row and row.expires_at else 0
    if (ttl < 1 or row.status != "ready" or
            any(getattr(row, field) != value for field, value in body.model_dump().items())):
        raise ApiError(404, "recording_missing", "Фрагмент недоступен")
    return dict(url=await storage.cpu_url(row.key, min(ttl, 120)), size=row.size, started_at=row.started_at,
                duration_s=row.duration_s, expires_at=row.expires_at)
