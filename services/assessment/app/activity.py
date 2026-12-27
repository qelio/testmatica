"""Добровольная хронология. Отказ или недоступность identity не мешают сдаче."""

from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.errors import ApiError
from testmatica_common.messaging import Envelope

from .config import settings
from .deps import db, identity
from .models import ActivityEvent, Attempt, CodeRevision, Exam, ExamItem, Task


def pilot(teacher_id: UUID) -> bool:
    return str(teacher_id) == settings.ai_pilot_teacher_id


def enabled(assignment) -> bool:
    return bool(assignment.ai_proctoring and pilot(assignment.teacher_id))


class Signal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_id: UUID | None
    sequence: int = Field(ge=0, le=2_000_000_000)
    elapsed_ms: int = Field(ge=0, le=604_800_000)
    client_at: AwareDatetime
    kind: Literal["task_enter", "task_leave", "heartbeat", "paste", "focus_lost", "focus_back", "tab_hidden", "tab_visible"]
    size: int | None = Field(None, ge=0, le=100_000_000)


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: UUID
    events: list[Signal] = Field(min_length=1, max_length=50)


async def snapshot(session: AsyncSession, items: list[dict], variants: list | None) -> dict:
    groups = [items] + [v["items"] for v in variants or []]
    ids = {UUID(i["task_id"]) for group in groups for i in group}
    records = (await session.execute(
        select(ExamItem.id, ExamItem.number, Exam.kind).join(Exam).where(
            Exam.kind.in_(("ege", "oge")), Exam.subject_name == "Информатика", ExamItem.number.between(1, 27))
    )).all()
    numbers = {i: (n, kind) for i, n, kind in records}
    result = {}
    for task in await session.scalars(select(Task).where(Task.id.in_(ids))):
        matches = set(task.exam_item_ids).intersection(numbers)
        if len(matches) == 1:
            item = matches.pop()
            result[str(task.id)] = {"exam_item_id": str(item), "number": numbers[item][0], "exam": numbers[item][1], "learning": True,
                                    "title": task.title, "statement": task.statement}
    if not ids or len(result) != len(ids):
        raise ApiError(422, "ai_exam_only", "Для ИИ-прокторинга у каждой задачи всех вариантов нужен один номер ОГЭ или ЕГЭ по информатике")
    return result


async def consent(user_id: UUID, *, optional: bool = False) -> dict:
    try:
        return await identity.get(f"/internal/users/{user_id}/ai-consent", timeout=2)
    except ApiError:
        if optional:
            return {}
        raise


async def authorized(t: Attempt) -> bool:
    if not t.ai_consent_id:
        return False
    state = await consent(t.student_id)
    return state.get("consent_id") == str(t.ai_consent_id) and state.get("version") == t.ai_consent_version


async def revoke(envelope: Envelope, session: AsyncSession) -> None:
    if envelope.data["kind"] != "ai_proctoring":
        return
    await clear(session, Attempt.ai_consent_id == UUID(envelope.data["consent_id"]))


async def clear(session: AsyncSession, condition) -> None:
    rows = await session.scalars(select(Attempt).where(condition).with_for_update())
    for t in rows:
        t.ai_consent_id = t.ai_consent_version = t.ai_snapshot = None
        await session.execute(delete(ActivityEvent).where(ActivityEvent.attempt_id == t.id))


async def expire() -> None:
    """Сырые данные нужны только в пределах окна доступности записи экрана."""
    cutoff = datetime.now(UTC) - timedelta(days=14)
    async with db.sessionmaker() as session, session.begin():
        await clear(session, Attempt.ai_consent_id.is_not(None) & (Attempt.started_at < cutoff))


def record(session: AsyncSession, t: Attempt, kind: str, task_id=None, size=None, at=None) -> None:
    if t.ai_consent_id:
        session.add(ActivityEvent(attempt_id=t.id, kind=kind, task_id=task_id, size=size,
                                  received_at=at or datetime.now(UTC)))


def saved(session: AsyncSession, t: Attempt, task_id: UUID, old: dict | None, new: dict) -> None:
    if not t.ai_consent_id:
        return
    record(session, t, "answer_saved", task_id)
    for field in ("code", "text"):
        if field in new:
            delta = len(new[field] or "") - len((old or {}).get(field) or "")
            if delta:
                record(session, t, "code_delta" if field == "code" else "answer_delta", task_id, delta)


async def append(session: AsyncSession, t: Attempt, batch: Batch) -> None:
    if any((e.task_id and str(e.task_id) not in t.task_order) or
           (not e.task_id and e.kind in ("task_enter", "paste")) or
           (e.kind == "paste") != (e.size is not None) for e in batch.events):
        raise ApiError(422, "invalid_activity", "Проверьте задание и тип события")
    count = await session.scalar(select(func.count()).select_from(ActivityEvent).where(ActivityEvent.attempt_id == t.id))
    if count + len(batch.events) > 20000:
        raise ApiError(429, "activity_limit", "Достигнут лимит событий")
    now = datetime.now(UTC)
    await session.execute(insert(ActivityEvent).values([
        dict(attempt_id=t.id, session_id=batch.session_id, received_at=now, **e.model_dump()) for e in batch.events
    ]).on_conflict_do_nothing(constraint="uq_activity_sequence"))


async def timeline(session: AsyncSession, t: Attempt) -> dict:
    """Привязываем монотонное время к пакету с наименьшей задержкой, разрывы не заполняем."""
    end = t.submitted_at or datetime.now(UTC)
    rows = list(await session.scalars(select(ActivityEvent).where(ActivityEvent.attempt_id == t.id)
                                      .order_by(ActivityEvent.received_at, ActivityEvent.sequence, ActivityEvent.id)))
    origins = {}
    for e in rows:
        if e.session_id:
            base = e.received_at - timedelta(milliseconds=e.elapsed_ms)
            origins[e.session_id] = min(base, origins.get(e.session_id, base))
    events = []
    for e in rows:
        at = origins[e.session_id] + timedelta(milliseconds=e.elapsed_ms) if e.session_id else e.received_at
        events.append(dict(at=max(t.started_at, min(end, at)), kind=e.kind, task_id=e.task_id,
                           session=e.session_id, size=e.size, received_at=e.received_at))
    for rev in await session.scalars(select(CodeRevision).where(CodeRevision.attempt_id == t.id, CodeRevision.created_at <= end)):
        events.append(dict(at=rev.created_at, kind="code_revision", task_id=rev.task_id,
                           version=rev.version, teacher=rev.teacher, size=len(rev.source)))
    events.sort(key=lambda e: e["at"])
    intervals = []
    active = None
    for e in events + [dict(kind="end", at=end)]:
        kind, at = e["kind"], e["at"]
        if kind == "task_leave" and active and e["session"] != active["session"]:
            continue  # Запоздалое закрытие старой страницы после переподключения.
        if kind not in ("task_enter", "task_leave", "heartbeat", "screen_gap", "end"):
            continue
        target = e.get("task_id") if kind in ("task_enter", "heartbeat") else None
        if active:
            until = min(at, active["last"] + timedelta(seconds=15))
            if until == at and target == active["task_id"] and active["session"] == e.get("session"):
                active["last"] = at
                continue
            if until > active["start"]:
                intervals.append(dict(task_id=active["task_id"], start=active["start"], end=until))
            active = None
        if target:
            active = dict(task_id=target, start=at, last=at, session=e["session"])
    totals = {key: 0 for key in t.task_order}
    for span in intervals:
        totals[str(span["task_id"])] += round((span["end"] - span["start"]).total_seconds() * 1000)
    return {"started_at": t.started_at, "submitted_at": end, "tasks": t.ai_snapshot, "events": events, "intervals": intervals, "duration_ms": totals}
