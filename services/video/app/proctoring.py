"""Прокторинг тестов: комната на назначение, запись экрана каждого ученика, хранение 14 дней (ТЗ, раздел 7)."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from time import monotonic
from uuid import UUID

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from . import storage
from .config import settings
from testmatica_common.errors import ApiError

from .deps import assessment, db, livekit, outbox
from .lk import LiveKitError, WebhookEvent
from .models import EXPIRED, FAILED, READY, RECORDING, ProctorRecording

log = logging.getLogger(__name__)

PREFIX = "proctor-"


def room_name(assignment_id: UUID) -> str:
    return f"{PREFIX}{assignment_id}"


async def _screen(session: AsyncSession, ev: WebhookEvent, sharing: bool) -> None:
    """Показ экрана начался или прекратился — сообщаем assessment: без показа ответы в тесте не принимаются.
    Источник — сервер видеосвязи, а не страница ученика (её можно подправить)."""
    try:
        student_id = UUID(ev.identity or "")
    except ValueError:
        return  # служебный участник (запись)
    await outbox.event(session, "video.proctor.screen", {
        "assignment_id": ev.room.removeprefix(PREFIX), "student_id": str(student_id), "sharing": sharing,
        "at": datetime.now(UTC).isoformat(),
    })


async def _lock_screen(session: AsyncSession, ev: WebhookEvent) -> None:
    # Остановка показа не должна обогнать запоздалый результат запуска Egress.
    await session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:screen, 0))"),
                          {"screen": f"{ev.room}:{ev.identity}"})


async def on_webhook(session: AsyncSession, ev: WebhookEvent) -> None:
    """Ученик начал показывать экран — пишем эту дорожку в отдельный файл.
    В событиях о дорожках LiveKit передаёт об участнике только идентификатор (без метаданных пропуска),
    поэтому роль и попытку уточняем у assessment."""
    if not ev.room or not ev.identity:
        return
    # Показ прекратился: остановил дорожку или вышел из комнаты (закрыл вкладку, пропала сеть).
    if (ev.event == "track_unpublished" and ev.track_source == "SCREEN_SHARE") or ev.event == "participant_left":
        await _lock_screen(session, ev)
        await _screen(session, ev, sharing=False)
        return
    if ev.event != "track_published":
        return
    if ev.track_source != "SCREEN_SHARE" or not ev.track_sid:
        log.info("proctor track skipped", extra={"room": ev.room, "source": ev.track_source})
        return
    await _ensure_recording(session, ev)


# Вебхуки принимаем сразу. Сверка с LiveKit восстанавливает очередь после рестарта.
_queue: dict[str, tuple[WebhookEvent, float]] = {}


def awaiting_start(track: str) -> bool:
    pending = _queue.get(track)
    return bool(pending and monotonic() - pending[1] < 50)


def enqueue(ev: WebhookEvent) -> None:
    if ev.track_sid and ev.identity:
        _queue.setdefault(ev.track_sid, (ev, monotonic()))


async def start_next() -> None:
    if not _queue:
        return
    async with db.sessionmaker() as session, session.begin():
        # Egress резервирует CPU на первые 15 секунд каждой дорожки.
        # Оставляем запас для других сервисов на двух ядрах, в том числе при рестарте video.
        if not await session.scalar(text("SELECT pg_try_advisory_xact_lock(774582320)")):
            return
        recent = await session.scalar(select(func.count()).select_from(ProctorRecording).where(
            ProctorRecording.started_at > datetime.now(UTC) - timedelta(seconds=16)))
        if recent >= 6:
            return
        track = next(iter(_queue))
        try:
            await _start_queued(session, track)
        finally:
            _queue.pop(track, None)


async def _start_queued(session: AsyncSession, track: str) -> None:
    ev, _ = _queue[track]
    screens, jobs = await livekit.recording_snapshot(ev.room, True)
    if track not in screens or screens[track][0] != ev.identity:
        return
    running = next((job for job in jobs.values()
                    if job.track_sid == track and job.event == "egress_updated"), None)
    await _ensure_recording(session, ev, attempt=screens[track][1], running=running)


async def _ensure_recording(session: AsyncSession, ev: WebhookEvent, *, attempt: str | None = None,
                            running: WebhookEvent | None = None) -> None:
    # Вебхук, его повтор и сверка могут прийти одновременно на разные экземпляры сервиса.
    assignment_id, student_id = UUID(ev.room.removeprefix(PREFIX)), UUID(ev.identity)
    await _lock_screen(session, ev)
    previous = (await session.scalars(select(ProctorRecording).where(
        ProctorRecording.assignment_id == assignment_id, ProctorRecording.student_id == student_id,
        ProctorRecording.track_sid == ev.track_sid))).all()
    # Повторный вебхук сам по себе не подтверждает, что показ ещё идёт.
    # После досрочной остановки сохраняем готовый файл и начинаем следующий.
    if previous and attempt is None:
        return
    if len(previous) >= 3 or any(r.status not in (FAILED, READY) and not r.ended_at for r in previous):
        return
    if running:
        known = next((r for r in previous if r.egress_id == running.egress_id), None)
        if known:
            # Redis может помнить остановленное задание до очистки истории LiveKit.
            if known.error != "egress_timeout" or running.egress_status == "EGRESS_ACTIVE":
                return
            running = None
    try:
        access = await assessment.get(f"/internal/proctoring/{assignment_id}", params={"user_id": ev.identity})
    except ApiError as e:
        log.warning("Не удалось проверить доступ к прокторингу", extra={"room": ev.room, "error": e.message})
        return
    if access["role"] != "student" or access["closed"] or not access.get("attempt_id"):
        return
    if attempt is not None:
        # Снимок комнаты мог устареть за время обработки других учеников.
        if attempt != access["attempt_id"] or not await livekit.has_screen(ev.room, ev.identity, ev.track_sid):
            return
    if any(str(r.attempt_id) != access["attempt_id"] for r in previous):
        return
    prefix = f"proctoring/{assignment_id}/{student_id}/"
    if running:
        # Ответ запуска потерян после успешного старта. Привязываем уже идущую запись.
        key = running.file_name or ""
        if key.startswith("/spool/ready/"):
            key = prefix + key.removeprefix("/spool/ready/")
        if not key.startswith(prefix) or not key.endswith(f"-{ev.track_sid}") or "/" in key[len(prefix):]:
            return
        egress_id = running.egress_id
    else:
        key = f"{prefix}{datetime.now(UTC):%Y%m%d-%H%M%S-%f}-{ev.track_sid}"
        try:
            async with asyncio.timeout(6):
                egress_id = await livekit.start_track_recording(ev.room, ev.track_sid, key)
        except (LiveKitError, TimeoutError, OSError) as exc:
            log.warning("Не удалось запустить запись экрана", extra={"room": ev.room, "reason": type(exc).__name__})
            if attempt is None:
                await _screen(session, ev, sharing=True)
            return
    if not previous:
        await _screen(session, ev, sharing=True)
    session.add(ProctorRecording(
        assignment_id=assignment_id, teacher_id=UUID(access["teacher_id"]), student_id=student_id,
        attempt_id=UUID(access["attempt_id"]), title=access["title"][:200],
        track_sid=ev.track_sid, egress_id=egress_id, key=key, status=RECORDING,
    ))


async def on_egress(session: AsyncSession, ev: WebhookEvent, now: datetime) -> bool:
    """Запись дорожки закончилась. True — это была запись прокторинга."""
    rec = await session.scalar(select(ProctorRecording).where(ProctorRecording.egress_id == ev.egress_id).with_for_update())
    if rec is None:
        return False
    late = rec.status == FAILED and rec.error == "egress_timeout" and ev.egress_status == "EGRESS_COMPLETE"
    if ev.event != "egress_ended" or (not late and (rec.status != RECORDING or rec.ended_at)):
        return True
    rec.ended_at = now
    if ev.egress_status == "EGRESS_COMPLETE" and ev.file_size:
        # Если egress не дал длительность — по нашим отметкам начала и конца записи.
        if ev.file_started_at and abs((ev.file_started_at - rec.started_at).total_seconds()) < 120:
            rec.started_at = ev.file_started_at
        rec.status, rec.size, rec.error = READY, ev.file_size, None
        local = "/spool/ready/" + rec.key.rsplit("/", 1)[-1]
        if ev.file_name in (local + ".mp4", local + ".webm"):
            rec.key += ev.file_name[len(local):]
            rec.status = RECORDING
        elif ev.file_name and ev.file_name not in (rec.key, rec.key + ".mp4", rec.key + ".webm"):
            rec.status, rec.error = FAILED, "unexpected_path"
            return True
        rec.duration_s = ev.file_duration_s or max(1, int((now - rec.started_at).total_seconds()))
        if ev.file_name and ev.file_name.startswith(rec.key):
            rec.key = ev.file_name  # с расширением, которое выбрал egress
        rec.expires_at = min(now, rec.started_at) + timedelta(days=settings.proctor_recording_days)
    else:
        rec.status, rec.error = FAILED, (ev.egress_error or ev.egress_status or "")[:300]
    return True


async def expire_old(session: AsyncSession, now: datetime) -> None:
    old = (await session.execute(
        select(ProctorRecording).where(ProctorRecording.status.in_((READY, FAILED)), ProctorRecording.expires_at < now).with_for_update(skip_locked=True)
    )).scalars().all()
    for rec in old:
        try:
            await storage.delete(rec.key)
            # Ранние версии Egress писали сопутствующий JSON даже для одной дорожки.
            await storage.delete(f"{rec.key.rsplit('/', 1)[0]}/{rec.egress_id}.json")
            rec.status = EXPIRED
        except Exception:
            log.warning("proctor recording file not deleted", extra={"recording_id": str(rec.id)})


async def resume_after_end(egress_id: str) -> None:
    """Быстрый путь после фиксации результата. Сверка подстрахует при потере уведомления."""
    try:
        async with db.sessionmaker() as session, session.begin():
            rec = await session.scalar(select(ProctorRecording).where(ProctorRecording.egress_id == egress_id))
            if not rec or not rec.attempt_id or not rec.ended_at:
                return
            room = room_name(rec.assignment_id)
            identity = str(rec.student_id)
            if not await livekit.has_screen(room, identity, rec.track_sid):
                return
            ev = WebhookEvent("track_published", room, identity=identity, track_sid=rec.track_sid, track_source="SCREEN_SHARE")
            if settings.run_background:
                enqueue(ev)
            else:
                await _ensure_recording(session, ev, attempt=str(rec.attempt_id))
    except Exception:
        log.exception("Не удалось сразу возобновить запись экрана")


async def reconcile_recordings() -> None:
    """Повторяем пропущенные запуски и завершения независимо от присутствия учителя."""
    active = await livekit.published_rooms(PREFIX)
    now = datetime.now(UTC)
    async with db.sessionmaker() as session:
        pending = await session.scalars(select(ProctorRecording.assignment_id).where(
            ProctorRecording.status == RECORDING,
            ProctorRecording.ended_at.is_(None)).distinct())
        rooms = active | {room_name(aid) for aid in pending}
    for room in rooms:
        try:
            screens, jobs = await livekit.recording_snapshot(room, room in active)
            aid = UUID(room.removeprefix(PREFIX))
            async with db.sessionmaker() as session, session.begin():
                records = await session.scalars(select(ProctorRecording).where(
                    ProctorRecording.assignment_id == aid, ProctorRecording.status == RECORDING,
                    ProctorRecording.ended_at.is_(None)).with_for_update(skip_locked=True))
                known = set()
                for rec in records:
                    job = jobs.get(rec.egress_id)
                    if job and job.event == "egress_ended":
                        await on_egress(session, job, now)
                    elif (not job or job.egress_status in ("EGRESS_STARTING", "EGRESS_ENDING")
                          or rec.track_sid not in screens):
                        # Два успешных снимка и выдержка. Сбой запроса не равен исчезновению дорожки.
                        reason = job.egress_status if job else "missing"
                        marker = f"watch:{reason}:"
                        if not (rec.error or "").startswith(marker):
                            rec.error = marker + str(int(now.timestamp()))
                        limit = 120 if reason == "EGRESS_ENDING" else 45
                        since, _, attempts = rec.error[len(marker):].partition(":")
                        if now.timestamp() - int(since) >= limit:
                            if job:
                                try:
                                    async with asyncio.timeout(4):
                                        await livekit.stop_recording(rec.egress_id)
                                except Exception:
                                    # После аварии Egress в Redis остаётся STARTING, хотя
                                    # процесс уже исчез и никогда не ответит на StopEgress.
                                    count = int(attempts or 0) + 1
                                    log.warning("Остановка записи %s не подтверждена, попытка %d", rec.id, count)
                                    if count < 3:
                                        rec.error = f"{marker}{since}:{count}"
                                        known.add(rec.track_sid)
                                        continue
                            rec.status, rec.error, rec.ended_at = FAILED, "egress_timeout", now
                        else:
                            known.add(rec.track_sid)
                    else:
                        rec.error = None
                        known.add(rec.track_sid)
            running = {j.track_sid: j for j in jobs.values() if j.event == "egress_updated"}
            for track, (identity, attempt) in screens.items():
                if track in known:
                    continue
                ev = WebhookEvent("track_published", room, identity=identity, track_sid=track, track_source="SCREEN_SHARE")
                if settings.run_background:
                    enqueue(ev)
                else:
                    async with db.sessionmaker() as session, session.begin():
                        await _ensure_recording(session, ev, attempt=attempt, running=running.get(track))
        except Exception:
            log.exception("Не удалось сверить записи прокторинга", extra={"room": room})
