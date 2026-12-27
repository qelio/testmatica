"""Опубликованные отчёты доступны только автору назначения при действующем согласии."""

from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import defer
from testmatica_common.errors import ApiError

from .behavior import repeated_pauses
from .api import Input, teacher
from .deps import assessment, db, identity, outbox
from .models import Estimate, Item, Job, Order, TaskReport

router = APIRouter(tags=["Отчёты"])


def missing():
    return ApiError(404, "report_missing", "Отчёт недоступен")


async def accessible(session, uid, assignment_id=None, attempt_id=None):
    query = select(Order, Job, Item, Estimate).join(Estimate, Estimate.id == Order.estimate_id)
    query = query.join(Job, Job.order_id == Order.id).join(
        Item, (Item.order_id == Job.order_id) & (Item.attempt_id == Job.attempt_id)).where(
        Order.teacher_id == uid, Order.status == "completed", Order.expires_at > datetime.now(UTC),
        Job.status == "completed")
    if attempt_id:
        query = query.where(Job.attempt_id == attempt_id)
    else:
        query = query.where(Order.assignment_id == assignment_id).options(defer(Job.manifest))
    rows = (await session.execute(query.order_by(Job.attempt_id))).all()
    if not rows:
        return []
    members = set(await assessment.post("/internal/proctoring/report-access", json={
        "teacher_id": str(uid), "assignment_id": str(rows[0][0].assignment_id)}))
    active = await identity.post("/internal/ai-consents/active", json=list({str(i.consent_id) for _, _, i, _ in rows}))
    return [(o, j, i, q) for o, j, i, q in rows if str(i.student_id) in members
            and active.get(str(i.consent_id)) == str(i.student_id)]


def summary(order, job, item, quote):
    number = next(i["number"] for i in quote.items if i["attempt_id"] == str(job.attempt_id))
    return dict(order_id=order.id, student_id=item.student_id, attempt_id=job.attempt_id,
                assignment_id=order.assignment_id, attempt_number=number, risk=job.risk, demo=job.demo,
                model=job.model_version, expires_at=order.expires_at,
                notice="Демонстрация без визуального анализа." if job.demo else "Окончательное решение принимает педагог.")


@router.get("/assignments/{assignment_id}/reports")
async def reports(assignment_id: UUID, response: Response, p=Depends(teacher), session=Depends(db.session)):
    response.headers["Cache-Control"] = "private, no-store"
    rows = await accessible(session, p.user_id, assignment_id=assignment_id)
    if not rows:
        return []
    metrics = {}
    detail = TaskReport.details
    for oid, aid, tid, number, risk, reviewed, duration, away, frames, pastes, tabs in await session.execute(select(
        TaskReport.order_id, TaskReport.attempt_id, TaskReport.id, TaskReport.number, TaskReport.risk, TaskReport.feedback,
        detail["duration_ms"], detail["away_ms"], detail["frame_count"],
        detail["counts"]["paste"], detail["counts"]["tab_hidden"]
    ).where(TaskReport.order_id.in_({o.id for o, *_ in rows})).order_by(TaskReport.number, TaskReport.id)):
        totals = metrics.setdefault((oid, aid), dict(grid=[], tasks=0, flagged=0, reviewed=0, duration_ms=0,
                                                      away_ms=0, frames=0, pastes=0, tabs=0))
        totals["grid"].append(dict(id=tid, number=number, risk=risk, reviewed=bool(reviewed),
                                   duration_ms=duration, frames=frames))
        totals["tasks"] += 1
        totals["flagged"] += int(risk in ("high", "questions"))
        totals["reviewed"] += int(reviewed is not None)
        for key, value in zip(("duration_ms", "away_ms", "frames", "pastes", "tabs"),
                              (duration, away, frames, pastes, tabs)):
            totals[key] += value or 0
    return [dict(**summary(*row), metrics=metrics.get((row[0].id, row[1].attempt_id))) for row in rows]


@router.get("/attempts/{attempt_id}/report")
async def report(attempt_id: UUID, response: Response, p=Depends(teacher), session=Depends(db.session)):
    response.headers["Cache-Control"] = "private, no-store"
    rows = await accessible(session, p.user_id, attempt_id=attempt_id)
    if not rows:
        raise missing()
    order, job, item, quote = rows[0]
    tasks = []
    for row in await session.scalars(select(TaskReport).where(
            TaskReport.order_id == order.id, TaskReport.attempt_id == attempt_id).order_by(TaskReport.number, TaskReport.id)):
        available = bool(job.manifest) and datetime.fromisoformat(row.details["evidence_expires_at"]) > datetime.now(UTC)
        details = {k: v for k, v in row.details.items() if k != "control"}
        if not available:
            details.update(reel=[], evidence=[])
        tasks.append(dict(**details, id=row.id, task_id=row.task_id, number=row.number,
                          rule_version=row.rule_version, risk=row.risk, feedback=row.feedback,
                          comment=row.comment, reviewed_at=row.reviewed_at, evidence_available=available))
    return dict(**summary(order, job, item, quote), tasks=tasks, repeated_pauses=repeated_pauses(tasks))


class Feedback(Input):
    verdict: Literal["correct", "false_positive"]
    comment: str | None = Field(default=None, max_length=1000)


@router.put("/task-reports/{report_id}/feedback")
async def feedback(report_id: UUID, body: Feedback, p=Depends(teacher), session=Depends(db.session)):
    target = await session.get(TaskReport, report_id)
    if not target or not any(o.id == target.order_id for o, *_ in await accessible(session, p.user_id, attempt_id=target.attempt_id)):
        raise missing()
    row = await session.get(TaskReport, report_id, with_for_update=True, populate_existing=True)
    if not row:
        raise missing()
    comment = (body.comment or "").strip() or None
    if (row.feedback, row.comment) != (body.verdict, comment):
        if (control := row.details.get("control")) and not control.get("label"):
            row.details = dict(row.details, control=dict(control, reviewed=True))
        row.feedback, row.comment = body.verdict, comment
        row.reviewer_id, row.reviewed_at = p.user_id, datetime.now(UTC)
        await outbox.event(session, "proctoring.feedback.created", {"task_report_id": str(row.id)}, actor_id=p.user_id)
        await session.commit()
    return dict(verdict=row.feedback, comment=row.comment, reviewed_at=row.reviewed_at)


@router.get("/admin/lab/attempts")
async def laboratory_attempts(response: Response, p=Depends(teacher), session=Depends(db.session)):
    """В лаборатории доступны только собственные отчёты администратора-педагога."""
    from testmatica_common.auth import ROLE_ADMIN

    if not p.has_any(ROLE_ADMIN):
        raise ApiError(403, "forbidden", "Только для администратора")
    response.headers["Cache-Control"] = "private, no-store"
    groups = await session.scalars(select(Order.assignment_id).where(
        Order.teacher_id == p.user_id, Order.status == "completed", Order.expires_at > datetime.now(UTC))
        .group_by(Order.assignment_id).order_by(func.max(Order.created_at).desc()).limit(12))
    result = []
    for assignment in groups:
        for order, job, _, _ in await accessible(session, p.user_id, assignment_id=assignment):
            if not job.demo:
                result.append(dict(id=job.attempt_id, order=order.id, created=order.created_at, model=job.model_version))
    return result


class FrameLabel(Input):
    category: Literal["normal", "ai_chat", "search", "solutions", "messenger", "unreadable", "uncertain"] | None


@router.put("/admin/lab/{report_id}/{frame_id}")
async def label_frame(report_id: UUID, frame_id: UUID, body: FrameLabel, p=Depends(teacher), session=Depends(db.session)):
    from testmatica_common.auth import ROLE_ADMIN
    if not p.has_any(ROLE_ADMIN):
        raise ApiError(403, "forbidden", "Только для администратора")
    target = await session.get(TaskReport, report_id)
    if not target or not any(o.id == target.order_id for o, *_ in await accessible(session, p.user_id, attempt_id=target.attempt_id)):
        raise missing()
    row = await session.get(TaskReport, report_id, with_for_update=True, populate_existing=True)
    if (not row or datetime.fromisoformat(row.details["evidence_expires_at"]) <= datetime.now(UTC)
            or not any(f["media_id"] == str(frame_id) for f in row.details.get("reel", []))):
        raise missing()
    labels = dict(row.details.get("frame_labels", {}))
    if body.category:
        labels[str(frame_id)] = body.category
    else:
        labels.pop(str(frame_id), None)
    details = dict(row.details, frame_labels=labels)
    if (control := details.get("control")) and not control.get("label"):
        details["control"] = dict(control, reviewed=True)
    row.details = details
    await outbox.event(session, "proctoring.frame.reviewed", {"task_report_id": str(report_id)}, actor_id=p.user_id)
    await session.commit()
    return body


async def control_access(session, p, order_id):
    from testmatica_common.auth import ROLE_ADMIN

    if not p.has_any(ROLE_ADMIN):
        raise ApiError(403, "forbidden", "Только для администратора")
    order = await session.get(Order, order_id)
    if not order or order.teacher_id != p.user_id:
        raise missing()
    allowed = {job.attempt_id for o, job, *_ in await accessible(
        session, p.user_id, assignment_id=order.assignment_id) if o.id == order_id and not job.demo}
    if not allowed:
        raise missing()
    return allowed


@router.get("/admin/lab/control/{order_id}")
async def control_batch(order_id: UUID, response: Response, p=Depends(teacher), session=Depends(db.session)):
    """Снимки запрашиваются отдельно через защищённую выдачу. Не передаём ленту и объяснения."""
    allowed = await control_access(session, p, order_id)
    response.headers["Cache-Control"] = "private, no-store"
    d = TaskReport.details
    rows = await session.execute(select(TaskReport.id, TaskReport.attempt_id, TaskReport.number,
        d["control"], d["evidence_expires_at"], TaskReport.feedback).where(
        TaskReport.order_id == order_id, TaskReport.attempt_id.in_(allowed)).order_by(TaskReport.id))
    samples, excluded = [], 0
    now = datetime.now(UTC)
    for rid, aid, number, item, expiry, feedback in rows:
        if (not item or item.get("protocol") != 1 or item.get("reviewed") or
                (feedback and not item["label"]) or not expiry or datetime.fromisoformat(expiry) <= now):
            excluded += 1
            continue
        samples.append(dict(id=rid, attempt=aid, number=number, **item))
    complete = bool(samples) and all(x["label"] for x in samples)
    if not complete:
        for x in samples:
            x.pop("predicted")
    return dict(samples=samples, excluded=excluded, complete=complete)


class ControlLabel(Input):
    category: Literal["normal", "ai_chat", "search", "solutions", "messenger", "unreadable", "uncertain"]


@router.put("/admin/lab/control/{order_id}/{report_id}/{frame_id}")
async def control_label(order_id: UUID, report_id: UUID, frame_id: UUID, body: ControlLabel,
                        p=Depends(teacher), session=Depends(db.session)):
    allowed = await control_access(session, p, order_id)
    row = await session.scalar(select(TaskReport).where(
        TaskReport.id == report_id, TaskReport.order_id == order_id, TaskReport.attempt_id.in_(allowed)
    ).with_for_update())
    if not row:
        raise missing()
    item = row.details.get("control")
    if (not item or item.get("protocol") != 1 or item["media_id"] != str(frame_id) or item.get("reviewed")
            or (row.feedback and not item["label"])
            or datetime.fromisoformat(row.details["evidence_expires_at"]) <= datetime.now(UTC)):
        raise missing()
    if item["label"] and item["label"] != body.category:
        raise ApiError(409, "fixed_label", "Контрольная оценка уже зафиксирована")
    if not item["label"]:
        row.details = dict(row.details, control=dict(item, label=body.category))
        await outbox.event(session, "proctoring.frame.controlled", {"task_report_id": str(row.id)}, actor_id=p.user_id)
        await session.commit()
    return body
