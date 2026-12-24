"""Последовательная отправка завершённых дорожек без перекодирования."""
import asyncio
import logging
import time
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import or_, select, text

from . import storage
from .config import settings
from .deps import db
from .models import EXPIRED, FAILED, READY, RECORDING, ProctorRecording

log = logging.getLogger(__name__)
ROOT = Path("/spool/ready")
PART = 5 * 1024 * 1024
RETRY_DELAYS = (10, 30, 120, 600, 1800)


def retry_marker(error: str | None, now: int) -> str:
    # Время в начале метки позволяет выбирать созревшие повторы без ожидания в транзакции.
    count = int(error.rsplit(":", 1)[1]) if error and error.startswith("upload:") else 0
    if count >= len(RETRY_DELAYS):
        return "upload_failed"
    return f"upload:{now + RETRY_DELAYS[count]:012d}:{count + 1}"


async def upload(path: Path, key: str, size: int) -> None:
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        raise ValueError("Размер записи не подтверждён")
    target = dict(Bucket=settings.s3_bucket, Key=key)
    mime = "video/mp4" if key.endswith(".mp4") else "video/webm"
    async with storage._client(settings.s3_endpoint) as s3:
        with path.open("rb") as stream:
            if size <= PART:
                await s3.put_object(**target, ContentType=mime, Body=await asyncio.to_thread(stream.read, PART))
            else:
                job = await s3.create_multipart_upload(**target, ContentType=mime)
                args = dict(**target, UploadId=job["UploadId"])
                parts = []
                try:
                    while data := await asyncio.to_thread(stream.read, PART):
                        number = len(parts) + 1
                        result = await s3.upload_part(**args, PartNumber=number, Body=data)
                        parts.append(dict(PartNumber=number, ETag=result["ETag"]))
                        del data
                    await s3.complete_multipart_upload(**args, MultipartUpload={"Parts": parts})
                except BaseException:
                    # При обрыве сети первая попытка отмены тоже может не пройти.
                    for delay in (0, 3, 10):
                        try:
                            await asyncio.sleep(delay)
                            async with asyncio.timeout(8):
                                await s3.abort_multipart_upload(**args)
                            break
                        except Exception:
                            if delay == 10:
                                log.warning("S3 не подтвердил отмену незавершённой загрузки")
                    raise
        if (await s3.head_object(**target))["ContentLength"] != size:
            raise ValueError("Размер объекта S3 не совпадает")


async def drain() -> None:
    # Общий лимит на все экземпляры video. Очередь переживает перезапуск процесса.
    async with db.sessionmaker() as session, session.begin():
        rec = await session.scalar(select(ProctorRecording).where(
            ProctorRecording.status == RECORDING, ProctorRecording.ended_at.is_not(None),
            ProctorRecording.size > 0,
            or_(ProctorRecording.error.is_(None), ProctorRecording.error.in_(("upload:1", "upload:2")),
                ProctorRecording.error < f"upload:{int(time.time()) + 1:012d}:")
        ).order_by(ProctorRecording.error.is_not(None), ProctorRecording.ended_at)
            .limit(1).with_for_update(skip_locked=True))
        if not rec or not await session.scalar(text("SELECT pg_try_advisory_xact_lock(774582319)")):
            return
        path = ROOT / Path(rec.key).name
        try:
            if rec.expires_at <= datetime.now(UTC):
                await storage.delete(rec.key)
                rec.status = EXPIRED
            else:
                # Оставляем время на медленный канал для длинных записей.
                async with asyncio.timeout(180 + rec.size / (1024 * 1024)):
                    await upload(path, rec.key, rec.size)
                rec.status, rec.error = READY, None
        except Exception:
            log.exception("Ошибка отправки записи %s", rec.id)
            rec.error = retry_marker(rec.error, int(time.time()))
            if rec.error == "upload_failed":
                rec.status = FAILED
            return
    # При откате транзакции файл всё ещё нужен следующему обработчику.
    path.unlink(missing_ok=True)


async def cleanup() -> None:
    cutoff = time.time() - settings.proctor_recording_days * 86400
    for path in ROOT.glob("*"):
        if path.is_file() and path.stat().st_mtime < cutoff:
            path.unlink(missing_ok=True)
