"""Закрытые кадры прокторинга. Отдельный путь S3 без публичной выдачи вложений."""

import logging
from datetime import UTC, datetime, timedelta
from io import BytesIO
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import AwareDatetime
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from . import storage
from .config import settings
from .deps import db
from .models import FrameBatch, PrivateFrame

router = APIRouter(prefix="/internal/frames", dependencies=[Depends(internal_guard(settings.internal_token))])
log = logging.getLogger(__name__)


def key(fid):
    return f"proctoring/{fid}.jpg"


async def batch(session, batch_id, expires_at):
    await session.execute(insert(FrameBatch).values(id=batch_id, expires_at=expires_at).on_conflict_do_nothing())
    return await session.get(FrameBatch, batch_id, with_for_update=True)


@router.post("/{batch_id}")
async def upload(batch_id: UUID, expires_at: AwareDatetime, request: Request, session=Depends(db.session)):
    now = datetime.now(UTC)
    if not now < expires_at <= now + timedelta(days=14):
        raise ApiError(422, "invalid_expiry", "Некорректный срок хранения")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 2_000_000:
            raise ApiError(413, "large_frame", "Слишком большой кадр")
        body.extend(chunk)
    if not body.startswith(b"\xff\xd8") or not body.endswith(b"\xff\xd9"):
        raise ApiError(422, "invalid_frame", "Ожидается JPEG")
    # Фиксируем ключ до загрузки. Даже при падении между S3 и коммитом очистка найдёт файл.
    async with session.begin():
        group = await batch(session, batch_id, expires_at)
        if group.expires_at != expires_at:
            raise ApiError(409, "batch_closed", "Серия закрыта")
        frame = PrivateFrame(batch_id=batch_id)
        session.add(frame)
        await session.flush()
        fid = frame.id
    async with session.begin():
        group = await session.get(FrameBatch, batch_id, with_for_update=True, populate_existing=True)
        if not group or group.expires_at <= datetime.now(UTC):
            raise ApiError(410, "batch_closed", "Серия закрыта")
        await storage.put(key(fid), BytesIO(body), "image/jpeg")
        frame.ready = True
    return {"media_id": fid}


async def discard(envelope, session):
    if envelope.producer == "proctoring" and envelope.type == "media.frames.discard":
        now = datetime.now(UTC)
        group = await batch(session, UUID(envelope.data["run_id"]), now)
        group.expires_at = min(now, group.expires_at)


async def expire():
    now = datetime.now(UTC)
    async with db.sessionmaker() as session, session.begin():
        rows = await session.scalars(select(PrivateFrame).join(FrameBatch, FrameBatch.id == PrivateFrame.batch_id)
            .where(FrameBatch.expires_at <= now).order_by(PrivateFrame.id).limit(500)
            .with_for_update(of=PrivateFrame, skip_locked=True))
        for frame in rows:
            try:
                await storage.delete(key(frame.id))
            except Exception:
                log.warning("Не удалось удалить кадр", extra={"frame_id": str(frame.id)})
                continue
            await session.delete(frame)
        await session.flush()
        # Отменённый запуск не должен возобновиться с запоздалым запросом.
        await session.execute(delete(FrameBatch).where(FrameBatch.expires_at < now - timedelta(days=1),
            ~FrameBatch.id.in_(select(PrivateFrame.batch_id))))


@router.get("/{batch_id}/{frame_id}")
async def read(batch_id: UUID, frame_id: UUID, session=Depends(db.session)):
    from base64 import b64encode

    frame = await session.scalar(select(PrivateFrame).join(FrameBatch, FrameBatch.id == PrivateFrame.batch_id)
        .where(PrivateFrame.id == frame_id, PrivateFrame.batch_id == batch_id, PrivateFrame.ready.is_(True),
               FrameBatch.expires_at > datetime.now(UTC)))
    if not frame:
        raise ApiError(404, "frame_missing", "Кадр недоступен")
    data = b"".join([chunk async for chunk in storage.stream_content(key(frame.id))])
    return {"jpeg": b64encode(data).decode("ascii")}
