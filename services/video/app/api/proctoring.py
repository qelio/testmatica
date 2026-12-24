"""Прокторинг: вход в комнату наблюдения и записи экранов учеников (ТЗ, раздел 7)."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError

from .. import people, proctoring, storage
from ..config import settings
from ..deps import assessment, auth, db, livekit
from ..models import FAILED, READY, RECORDING, ProctorRecording
from ..schemas import ProctorJoinOut, ProctorRecordingOut, ProctorStudentOut

log = logging.getLogger(__name__)
router = APIRouter(prefix="/proctoring", tags=["proctoring"])

# Ученики класса, педагог и запас на переподключения (старое соединение уходит не сразу — departure_timeout).
MAX_PARTICIPANTS = settings.proctor_capacity + 1 + 5


_next_join: dict[str, float] = {}


async def _pace_join(room: str) -> None:
    # Одновременная публикация всего класса приводила к таймаутам ещё до запуска Egress.
    # Резервируем слот до первого await, без захвата соединения БД и ожидания других классов.
    loop = asyncio.get_running_loop()
    now = loop.time()
    for key in list(_next_join):
        if _next_join[key] <= now:
            del _next_join[key]
    slot = min(now + 8, _next_join.get(room, now))
    _next_join[room] = slot + 0.2
    if slot > now:
        await asyncio.sleep(slot - now)


async def _access(assignment_id: UUID, p: Principal) -> dict:
    """Кто пользователь в прокторинге — решает assessment (педагог назначения или ученик с идущей попыткой)."""
    return await assessment.get(f"/internal/proctoring/{assignment_id}", params={"user_id": str(p.user_id)})


@router.post("/{assignment_id}/join", response_model=ProctorJoinOut)
async def join(assignment_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> ProctorJoinOut:
    access = await _access(assignment_id, principal)
    teacher = access["role"] == "teacher"
    if access["closed"] and not teacher:
        raise ApiError(409, "assignment_closed", "Тест завершён")
    if not teacher and not access["attempt_id"]:
        raise ApiError(409, "no_attempt", "Сначала начните тест")
    room = proctoring.room_name(assignment_id)
    if not teacher:
        await _pace_join(room)
    await livekit.create_room(room, MAX_PARTICIPANTS)
    name = (await people.names(session, [principal.user_id])).get(principal.user_id, "Педагог" if teacher else "Ученик")
    meta = {"role": access["role"], "teacher_id": access["teacher_id"], "title": access["title"], "attempt_id": access.get("attempt_id")}
    token = livekit.proctor_token(room, str(principal.user_id), name, teacher, meta, timedelta(hours=6))
    return ProctorJoinOut(
        url=livekit.public_url, token=token, role=access["role"], title=access["title"],
        students=[ProctorStudentOut(**s) for s in access.get("students", [])],
    )


def _quality(row, screens, jobs, recordings, now):
    def age(iso):
        return max(0, int((now - datetime.fromisoformat(iso)).total_seconds()))

    sid, tid = row["student_id"], row["attempt_id"]
    # При одновременном входе 16 учеников последняя группа ждёт два окна запуска.
    waiting = age(row["started_at"]) < 50
    seconds = age(row["received_at"]) if row["received_at"] else None
    if not row["expected"]:
        telemetry = "revoked" if row["required"] else "off"
    elif seconds is None:
        telemetry = "starting" if waiting else "missing"
    else:
        telemetry = "delayed" if seconds >= 20 else "ok"

    width = height = None
    if screens is None:
        recording = "unknown"
    elif sid not in screens:
        recording = "starting" if waiting and not row["screen_changed_at"] else "no_screen"
    else:
        track, width, height = screens[sid]
        rec = recordings.get((sid, tid, track))
        state = jobs.get(rec.egress_id) if rec else None
        if rec and rec.status == RECORDING and state == "EGRESS_ACTIVE":
            recording = "active"
        elif rec and rec.status == FAILED:
            recording = "failed"
        elif rec and rec.status == RECORDING and (now - rec.started_at).total_seconds() < 15:
            recording = "starting"
        elif not rec and (waiting or proctoring.awaiting_start(track) or age(row["screen_changed_at"] or row["started_at"]) < 15):
            recording = "starting"
        else:
            recording = "missing"
    return dict(student_id=sid, attempt_id=tid, recording=recording, width=width, height=height,
                telemetry=telemetry, age_s=seconds)


@router.get("/{assignment_id}/quality")
async def quality(assignment_id: UUID, response: Response, p: Principal = Depends(auth.require(ROLE_TEACHER)),
                  session: AsyncSession = Depends(db.session)):
    """Сводка автора пилота без подписки на видеопотоки и доступа к файлам."""
    response.headers["Cache-Control"] = "private, no-store"
    rows = await assessment.get(f"/internal/proctoring/{assignment_id}/quality", params={"user_id": str(p.user_id)})
    screens, jobs, recordings = {}, {}, {}
    if rows:
        try:
            screens, jobs = await livekit.screen_status(proctoring.room_name(assignment_id))
        except Exception as exc:
            log.warning("Не удалось проверить запись LiveKit", extra={"reason": type(exc).__name__})
            screens = None
        if screens:
            ids = [UUID(r["attempt_id"]) for r in rows]
            records = await session.scalars(select(ProctorRecording).where(
                ProctorRecording.assignment_id == assignment_id, ProctorRecording.teacher_id == p.user_id,
                ProctorRecording.attempt_id.in_(ids)).order_by(ProctorRecording.started_at))
            recordings = {(str(r.student_id), str(r.attempt_id), r.track_sid): r for r in records}
    now = datetime.now(UTC)
    return dict(checked_at=now, rows=[_quality(r, screens, jobs, recordings, now) for r in rows])


@router.get("/{assignment_id}/recordings", response_model=list[ProctorRecordingOut])
async def recordings(assignment_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> list[ProctorRecordingOut]:
    """Записи экранов — только педагогу назначения."""
    access = await _access(assignment_id, principal)
    if access["role"] != "teacher":
        raise ApiError(404, "assignment_not_found", "Тест не найден")
    rows = (await session.execute(
        select(ProctorRecording).where(ProctorRecording.assignment_id == assignment_id,
                                       ProctorRecording.status.in_((RECORDING, READY, FAILED)))
        .order_by(ProctorRecording.started_at)
    )).scalars().all()
    names = await people.names(session, [r.student_id for r in rows])
    out = []
    for r in rows:
        if r.expires_at and r.expires_at <= datetime.now(UTC):
            continue
        ext = r.key.rsplit(".", 1)[1] if "." in r.key.rsplit("/", 1)[-1] else "webm"
        filename = f"Прокторинг — {names.get(r.student_id, 'ученик')} — {r.started_at:%d.%m.%Y %H-%M}.{ext}"
        ready = r.status == READY
        out.append(ProctorRecordingOut(
            id=r.id, student_id=r.student_id, student_name=names.get(r.student_id, "Ученик"), attempt_id=r.attempt_id, status=r.status,
            started_at=r.started_at, duration_s=r.duration_s, expires_at=r.expires_at,
            url=await storage.url(r.key, filename, download=False) if ready else None,
            download_url=await storage.url(r.key, filename, download=True) if ready else None,
        ))
    return out


