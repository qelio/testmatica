"""Аналитика решений. Доступ определяется владельцем данных при каждом чтении."""
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import Depends, FastAPI, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from testmatica_common.auth import ROLE_ADMIN, ROLE_TEACHER
from testmatica_common.errors import ApiError, install_error_handlers
from testmatica_common.messaging import COMMANDS_EXCHANGE, EVENTS_EXCHANGE
from testmatica_common.service import ServiceRuntime, health_router

from .config import settings
from .deps import assessment, auth, db, identity, outbox, proctoring
from .models import Correction, Label, Technique

runtime = ServiceRuntime(settings, db)
admin = auth.require(ROLE_ADMIN)
teacher = auth.require(ROLE_TEACHER)


async def removed(event, session):
    if event.producer == "assessment" and event.type == "assessment.attempt.removed":
        await session.execute(delete(Correction).where(Correction.attempt == UUID(event.data["attempt_id"])))
        await session.execute(delete(Technique).where(Technique.attempt == UUID(event.data["attempt_id"])))
    if event.producer == "identity" and event.type == "identity.consent.revoked" and event.data["kind"] == "ai_proctoring":
        await session.execute(delete(Technique).where(Technique.consent == UUID(event.data["consent_id"])))


def public_tools(samples, *, archived=False, staff=False):
    """Переносим только учебные признаки. Архив не хранит текст и адреса кадров."""
    fields = {"tool", "method", "at"}
    if not archived:
        fields.add("snippet")
        if staff:
            fields.update(("order", "frame"))
    return [{key: value for key, value in sample.items() if key in fields} for sample in samples]


async def record(event, session):
    if (event.producer, event.type) != ("proctoring", "proctoring.technique.record"):
        return
    data = event.data
    cid = data["consent"]
    if cid not in await identity.post("/internal/ai-consents/active", json=[cid]):
        return
    values = dict(consent=UUID(cid), tools=public_tools(data["tools"], archived=True))
    await session.execute(insert(Technique).values(attempt=UUID(data["attempt"]), task=UUID(data["task"]), **values)
                          .on_conflict_do_update(index_elements=["attempt", "task"], set_=values))


runtime.consumer("analytics.cleanup", [(EVENTS_EXCHANGE, "assessment.attempt.removed"),
                                      (EVENTS_EXCHANGE, "identity.consent.revoked")], removed)
runtime.consumer("analytics.techniques", [(COMMANDS_EXCHANGE, "analytics.techniques")], record)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await runtime.start()
    yield
    await runtime.stop()


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


app = FastAPI(title="ТестМатика · Аналитика решений", root_path=settings.root_path,
              openapi_url=settings.openapi_url, lifespan=lifespan, dependencies=[Depends(private)])
install_error_handlers(app)
app.include_router(health_router(db))


async def source(p, staff, **kwargs):
    if staff and not p.has_any(ROLE_TEACHER):
        raise ApiError(403, "teacher_only", "Нужна роль педагога")
    return await assessment.get("/internal/learning", params=dict(
        viewer=str(p.user_id), teacher=staff, **{k: str(v) for k, v in kwargs.items()}))


@app.get("/students")
async def students(staff: bool = False, p=Depends(auth.principal)):
    return await source(p, staff)


@app.get("/students/{student}")
async def history(student: UUID, staff: bool = False, attempt: UUID | None = None, p=Depends(auth.principal), s=Depends(db.session)):
    if not staff and student != p.user_id:
        raise ApiError(403, "own_only", "Доступна только своя история")
    rows = await source(p, staff, student=student, **({"attempt": attempt} if attempt else {}))
    if not rows:
        return dict(rows=[], incomplete=False)
    ids = [row["id"] for row in rows]
    methods = {(str(r.attempt), str(r.task)): r.method for r in await s.scalars(
        select(Correction).where(Correction.attempt.in_([UUID(i) for i in ids])))}
    observations, incomplete = {}, False
    for start in range(0, len(ids), 200):
        try:
            batch = await proctoring.post("/internal/compute/learning", json=dict(student=str(student),
                teacher=str(p.user_id) if staff else None, attempts=ids[start:start+200]))
        except ApiError:
            incomplete = True
            break
        for obs in batch:
            observations[obs["attempt"], obs["task"]] = dict(
                observations=public_tools(obs["observations"], staff=staff),
                frames=obs.get("frames"), readable=obs.get("readable"))
    archive = list(await s.scalars(select(Technique).where(Technique.attempt.in_([UUID(i) for i in ids]))))
    if archive:
        try:
            active = await identity.post("/internal/ai-consents/active", json=list({str(r.consent) for r in archive}))
            for r in archive:
                if active.get(str(r.consent)) == str(student):
                    observations.setdefault((str(r.attempt), str(r.task)), dict(
                        observations=public_tools(r.tools, archived=True), archived=True))
        except ApiError:
            incomplete = True
    for row in rows:
        intervals = {}
        for task_id, start, end in row["visits"]:
            intervals.setdefault(task_id, []).append([start, end])
        for task in row["tasks"]:
            if not staff:
                task.pop("peers", None)
            key = row["id"], task["id"]
            parts = intervals.get(task["id"], [])
            task.update(duration=sum(b-a for a,b in parts) if parts else None,
                        intervals=parts, correction=methods.get(key), visual=observations.get(key))
    return dict(rows=rows, incomplete=incomplete)


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: str = Field(max_length=160)


@app.put("/students/{student}/{attempt}/{task}")
async def correct(student: UUID, attempt: UUID, task: UUID, body: Edit, p=Depends(teacher), s=Depends(db.session)):
    rows = await source(p, True, student=student, attempt=attempt)
    if not any(r["id"] == str(attempt) and any(t["id"] == str(task) for t in r["tasks"]) for r in rows):
        raise ApiError(404, "missing", "Решение недоступно")
    method = body.method.strip()
    if method:
        values = dict(author=p.user_id, method=method, updated=datetime.now(UTC))
        await s.execute(insert(Correction).values(attempt=attempt, task=task, **values)
                        .on_conflict_do_update(index_elements=["attempt", "task"], set_=values))
    else:
        await s.execute(delete(Correction).where(Correction.attempt == attempt, Correction.task == task))
    await outbox.event(s, "analytics.method.updated", dict(attempt_id=str(attempt), task_id=str(task)),
                       actor_id=p.user_id)
    await s.commit()
    return dict(method=method or None)


class Mark(BaseModel):
    expected: Literal["normal", "unreadable", "search", "solutions", "messenger", "ai_chat"] | None


@app.get("/lab")
async def lab(p=Depends(admin), s=Depends(db.session)):
    cases = await proctoring.get("/internal/compute/lab")
    labels = {x.scenario: x.expected for x in await s.scalars(select(Label).where(Label.reviewer == p.user_id))}
    return [dict(**case, label=labels.get(case["id"])) for case in cases]


@app.put("/lab/{scenario}")
async def label(scenario: str, body: Mark, p=Depends(admin), s=Depends(db.session)):
    cases = await proctoring.get("/internal/compute/lab")
    if not any(case["id"] == scenario for case in cases):
        raise ApiError(404, "missing", "Пример не найден")
    if body.expected is None:
        await s.execute(delete(Label).where(Label.reviewer == p.user_id, Label.scenario == scenario))
    else:
        await s.execute(insert(Label).values(reviewer=p.user_id, scenario=scenario, expected=body.expected)
                        .on_conflict_do_update(index_elements=["reviewer", "scenario"], set_=body.model_dump()))
    await outbox.event(s, "analytics.label.updated", {"scenario": scenario}, actor_id=p.user_id)
    await s.commit()
    return body


class Example(BaseModel):
    application: str = Field(max_length=100)
    activity: Literal["workspace", "reference", "idle", "request", "solution", "copied", "other"]
    action: Literal["none", "notification", "open", "use"]


@app.post("/lab")
async def replay(body: Example, p=Depends(admin)):
    return await proctoring.post("/internal/compute/lab", json=dict(
        **body.model_dump(), frame_id="test", at_ms=0, description="Проверка", category="normal"))


@app.get("/classes")
async def classes(p=Depends(teacher)):
    return await assessment.get("/internal/learning/classes", params={"viewer": str(p.user_id)})


@app.get("/classes/{group}")
async def class_profile(group: UUID, p=Depends(teacher), s=Depends(db.session)):
    data = await assessment.get("/internal/learning/classes",
                                params={"viewer": str(p.user_id), "group": str(group)})
    data["incomplete"] = False
    rows = {UUID(row["id"]): row for row in data["rows"]}
    ids = list(rows)
    for start in range(0, len(ids), 1000):
        batch = ids[start:start+1000]
        tasks = {(aid, UUID(t["id"])): t for aid in batch for t in rows[aid]["tasks"]}
        for edit in await s.scalars(select(Correction).where(Correction.attempt.in_(batch),
                                                            Correction.author == p.user_id)):
            if (edit.attempt, edit.task) in tasks:
                tasks[edit.attempt, edit.task]["correction"] = edit.method
        archive = list(await s.scalars(select(Technique).where(Technique.attempt.in_(batch))))
        if not archive:
            continue
        try:
            active = await identity.post("/internal/ai-consents/active",
                                         json=list({str(r.consent) for r in archive}))
        except ApiError:
            data["incomplete"] = True
            continue
        for r in archive:
            task = tasks.get((r.attempt, r.task))
            if task is None or active.get(str(r.consent)) != rows[r.attempt]["student"]:
                continue
            # В общий обзор не передаём ни фрагменты экрана, ни текст, ни идентификаторы согласий.
            for field in ("tool", "method"):
                task[field + "s"] = sorted({o[field] for o in r.tools if o.get(field)})
    return data
