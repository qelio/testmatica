"""Один CPU-процесс на контейнер. Захват задания не удерживает транзакцию при обработке видео."""

import asyncio
import logging
import tempfile
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select
from testmatica_common.errors import ApiError
from testmatica_common.ids import uuid7
from testmatica_common.logging import configure_logging

from . import orders
from .deps import assessment, db, media, outbox, video
from .models import Estimate, Job, Order
from .sampling import Timeline, sample

log = logging.getLogger(__name__)
MAX_FILE = 1024 ** 3
TIMEOUT = 1800


async def claim():
    now = datetime.now(UTC)
    async with db.sessionmaker() as s, s.begin():
        job = await s.scalar(select(Job).join(Order).where(
            Order.status == "queued", Order.expires_at > now, Job.status.in_(("queued", "preparing")),
            Job.available_at <= now).order_by(Job.available_at, Job.attempt_id).limit(1)
            .with_for_update(skip_locked=True, of=Job))
        if not job:
            return
        order = await s.get(Order, job.order_id)
        if job.tries >= 3:
            # При повторных авариях процесса не оставляем заказ в вечном ожидании.
            return job.order_id, job.attempt_id, job.run_id, None
        await orders.discard(s, job.run_id)
        job.tries += 1
        job.status, job.run_id = "preparing", uuid7()
        job.available_at = now + timedelta(seconds=TIMEOUT + 60)
        quote = await s.get(Estimate, order.estimate_id)
        item = next(i for i in quote.items if i["attempt_id"] == str(job.attempt_id))
        return order.id, job.attempt_id, job.run_id, dict(
            item=item, teacher=order.teacher_id, assignment=order.assignment_id, rules=quote.rules)


async def finish(oid, aid, run, manifest=None, denied=False):
    async with db.sessionmaker() as s, s.begin():
        order = await s.get(Order, oid, with_for_update=True)
        job = await s.get(Job, (oid, aid), with_for_update=True)
        if not job or job.run_id != run or job.status != "preparing":
            return
        if denied or order.expires_at <= datetime.now(UTC):
            await orders.cancel(s, order, "canceled" if denied else "expired")
        elif manifest:
            job.status, job.manifest = "prepared", manifest
            job.available_at = datetime.now(UTC)
            from .distributed import MODEL, dispatch
            if job.model_version == MODEL:
                await s.flush()
                await dispatch(s, order)
            await outbox.event(s, "proctoring.attempt.prepared", {"order_id": str(oid), "attempt_id": str(aid)})
        elif job.tries >= 3:
            await orders.cancel(s, order, "failed")
        else:
            await orders.discard(s, job.run_id)
            job.status, job.run_id = "queued", None
            job.available_at = datetime.now(UTC) + timedelta(seconds=10 * job.tries)


async def download(source, file):
    if not 0 < source["size"] <= MAX_FILE:
        raise ValueError("Недопустимый размер записи")
    async with httpx.AsyncClient(timeout=45, trust_env=False) as client:
        async with client.stream("GET", source["url"]) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes(256 * 1024):
                if file.tell() + len(chunk) > source["size"]:
                    raise ValueError("Размер записи изменился")
                file.write(chunk)
    if file.tell() != source["size"]:
        raise ValueError("Неполный файл")
    file.seek(0)


async def verify(context):
    item = context["item"]
    available = await orders.eligible(context["teacher"], context["assignment"])
    if available.get(item["attempt_id"]) != item:
        raise ApiError(409, "source_changed", "Данные попытки больше недоступны")


async def process(aid, run, context):
    await verify(context)
    item = context["item"]
    scope = dict(teacher_id=str(context["teacher"]), assignment_id=str(context["assignment"]),
                 student_id=item["student_id"], attempt_id=str(aid))
    data = await assessment.get(f"/internal/proctoring/attempts/{aid}/timeline",
                                params={"teacher_id": scope["teacher_id"]})
    timeline = Timeline(data)
    groups = {tid: dict(number=t["number"], rule_version=context["rules"][str(t["number"])],
                        duration_ms=data["duration_ms"][tid], frames=[]) for tid, t in data["tasks"].items()}
    parts = []
    missing = []
    count = size = 0
    for rid in item["recordings"]:
        source = await video.post(f"/internal/proctoring/recordings/{rid}/source", json=scope)
        stats = dict(recording_id=rid, size=source["size"])
        parts.append(stats)
        with tempfile.TemporaryFile() as file:
            try:
                await download(source, file)
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code != 404:
                    raise
                # S3 уже потерял объект, хотя video ещё считает запись готовой.
                missing.append(rid)
                parts.pop()
                continue
            await verify(context)
            for candidate in sample(file, source, timeline, stats, checkpoints=True):
                if candidate is None:
                    async with db.sessionmaker() as session:
                        if not await session.scalar(select(Job.run_id).where(
                                Job.attempt_id == aid, Job.run_id == run, Job.status == "preparing")):
                            raise ApiError(409, "source_changed", "Обработка остановлена")
                    continue
                tid, frame, jpeg = candidate
                if count >= 1500 or size + len(jpeg) > 256 * 1024 ** 2:
                    raise ValueError("Превышен лимит кадров")
                result = await media.post(f"/internal/frames/{run}", params={"expires_at": item["expires_at"]},
                                          content=jpeg, headers={"Content-Type": "image/jpeg"})
                groups[tid]["frames"].append(dict(**frame, recording_id=rid, media_id=result["media_id"]))
                count += 1
                size += len(jpeg)
    await verify(context)
    if not parts:
        raise ValueError("Все фрагменты недоступны")
    parts.sort(key=lambda p: p["start_ms"])
    gaps = []
    until = 0
    for part in parts:
        if part["start_ms"] > until:
            gaps.append([until, min(timeline.end, part["start_ms"])])
        until = max(until, part["end_ms"])
        if until >= timeline.end:
            break
    if until < timeline.end:
        gaps.append([until, timeline.end])
    for group in groups.values():
        group["frames"].sort(key=lambda f: f["at_ms"])
    return dict(tasks=groups, parts=parts, gaps=gaps, missing_recordings=missing, frame_count=count, jpeg_bytes=size,
                expires_at=item["expires_at"])


async def once():
    work = await claim()
    if not work:
        return False
    oid, aid, run, context = work
    manifest = None
    denied = False
    if context:
        try:
            async with asyncio.timeout(TIMEOUT):
                manifest = await process(aid, run, context)
        except Exception as exc:
            denied = isinstance(exc, ApiError) and exc.code in (
                "source_changed", "timeline_missing", "assignment_not_found", "plus_required")
            # Исключение HTTP может содержать подписанный URL.
            log.warning("Сбой подготовки", extra={"run_id": str(run), "reason": type(exc).__name__})
    await finish(oid, aid, run, manifest, denied)
    return True


async def main():
    configure_logging("proctoring-cpu")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    while True:
        try:
            if await once():
                continue
        except Exception as exc:
            log.error("Очередь недоступна", extra={"reason": type(exc).__name__})
        await asyncio.sleep(5)


if __name__ == "__main__":
    asyncio.run(main())
