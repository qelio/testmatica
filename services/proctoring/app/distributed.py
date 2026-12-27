"""Доверенные данные о задании и таймкодах остаются у сервиса прокторинга."""
import json
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from . import analyzer, inference, mac, numeric, orders, verdicts
from .config import settings
from .deps import assessment, db, identity, media, outbox
from .models import Estimate, Job, Order, Rule, TaskReport
from .recognition import identify, normalize

router = APIRouter(prefix="/internal/compute", dependencies=[Depends(internal_guard(settings.internal_token))])
MODEL = "compute:qwen2.5vl:7b"


class FrameRequest(BaseModel):
    order_id: UUID
    attempt: UUID
    task: UUID
    position: int = Field(ge=0)
    observation: str | None = Field(default=None, max_length=2048)


async def dispatch(s, order):
    # CPU-процессы завершают подготовку под блокировкой заказа.
    jobs = list(await s.scalars(select(Job).where(Job.order_id == order.id)))
    if not jobs or any(j.status != "prepared" for j in jobs):
        return
    quote = await s.get(Estimate, order.estimate_id)
    units = []
    for job in jobs:
        for tid, group in job.manifest["tasks"].items():
            part = dict(attempt=str(job.attempt_id), task=tid)
            if group["frames"]:
                units.append(dict(**part, frames=len(group["frames"])))
            else:
                await outbox.command(s, "proctoring.observations", "proctoring.observations.empty",
                                     dict(**part, order_id=str(order.id), results=[]))
    if units:
        await outbox.command(s, "compute.enqueue", "compute.batch.enqueue", dict(
            order_id=str(order.id), scope=quote.totals["scope"], owner=str(order.teacher_id),
            expires=order.expires_at.isoformat(), units=units))


async def consent(s, order, job):
    quote = await s.get(Estimate, order.estimate_id)
    if settings.environment == "prod" and (
        not settings.personal_enabled(order.teacher_id) or quote.totals.get("scope") != "personal"
        or order.amount_kop != 0
    ):
        return False
    item = next(i for i in quote.items if i["attempt_id"] == str(job.attempt_id))
    cid = item["consent_id"]
    result = await identity.post("/internal/ai-consents/active", json=[cid])
    return result.get(cid) == item["student_id"]


async def context(s, order, job, tid):
    group = job.manifest["tasks"][tid]
    rule = await s.get(Rule, (group["number"], group["rule_version"]))
    data = await assessment.get(f"/internal/proctoring/attempts/{job.attempt_id}/timeline",
                                params={"teacher_id": str(order.teacher_id)})
    return verdicts.context(data, tid, group, rule.instruction)


def external_solution(obs):
    return (obs.action == "use" and obs.activity in {"solution", "copied"}
            and obs.category in {"ai_chat", "search", "solutions"}
            and identify(obs.application)[0] in {"ai_chat", "engine", "solutions"})


async def compare_once(s, order, job, tid, obs):
    # При потере ответа сети повторная отправка не должна превращаться в перебор чисел.
    await s.refresh(job, with_for_update=True)
    if job.status != "prepared" or not job.manifest:
        raise ApiError(409, "stale", "Проверка уже закрыта")
    checks = job.manifest.get("number_checks", {})
    if tid in checks:
        return
    ctx = await context(s, order, job, tid)
    if numeric.anchor(ctx, job.manifest["tasks"][tid], job.manifest) != obs.frame_id:
        return
    result = await assessment.post(f"/internal/proctoring/attempts/{job.attempt_id}/compare-number",
                                   json=dict(teacher_id=str(order.teacher_id), task_id=tid, digits=obs.external_digits))
    receipt = dict(frame=obs.frame_id, source=obs.application, matched=result.get("matched") is True)
    job.manifest = {**job.manifest, "number_checks": {**checks, tid: receipt}}
    await s.commit()


@router.post("/frame")
async def frame(body: FrameRequest, s=Depends(db.session)):
    order = await s.get(Order, body.order_id)
    job = await s.get(Job, (body.order_id, body.attempt))
    tid = str(body.task)
    if (settings.proctoring_mode != "compute" or not order
        or order.status != "queued" or order.expires_at <= datetime.now(UTC)
        or not job or job.model_version != MODEL or job.status != "prepared"
        or tid not in job.manifest["tasks"] or not await consent(s, order, job)):
        raise ApiError(403, "closed", "Выдача недоступна")
    group = job.manifest["tasks"][tid]
    if body.position >= len(group["frames"]):
        raise ApiError(409, "stale", "Кадр недоступен")
    f = group["frames"][body.position]
    if body.observation is not None:
        try:
            item = json.loads(body.observation)
            if not isinstance(item, dict):
                raise ValueError
            risk = item.pop("risk", None)
            check = item.pop("visual_check", None)
            if check not in {None, "plain", "related", "unrelated", "unresolved", "ambiguous", "number"}:
                raise ValueError
            obs = inference.Observation(frame_id=f["media_id"], at_ms=f["at_ms"], description="Кадр", **item)
            obs = normalize(obs)
        except (ValueError, TypeError):
            raise ApiError(422, "invalid", "Некорректный ответ модели") from None
        if check == "number" and obs.external_digits and external_solution(obs):
            await compare_once(s, order, job, tid, obs)
        safe = obs.model_dump(exclude={"external_digits"})
        if check:
            safe.update(visual_check=check, insufficient=risk not in ("clean", "questions"))
        return safe
    ctx = await context(s, order, job, tid)
    data = await media.get(f"/internal/frames/{job.run_id}/{f['media_id']}")
    schema = inference.response_schema()
    schema["properties"]["observations"]["maxItems"] = 1
    fields = schema["$defs"]["Observation"]["properties"]
    fields["frame_id"]["enum"] = [f["media_id"]]
    fields["at_ms"]["enum"] = [f["at_ms"]]
    # Передаём один кадр и условие без идентификаторов, ответов и истории ученика.
    payload = dict(response_format=dict(json_schema=dict(name="verdict", schema=schema)),
                   messages=[dict(role="system", content=""), dict(role="user", content=[
                       dict(type="text", text=json.dumps({k: ctx[k] for k in ("number","statement","rule")},
                                                         ensure_ascii=False)),
                       dict(type="image_url", image_url={"url":"data:image/jpeg;base64,"+data["jpeg"]})])])
    mac.compact(payload)
    payload["screen_evidence"] = 1
    payload["verify_number"] = numeric.anchor(ctx, group, job.manifest) == f["media_id"]
    return payload


async def receive(event, s):
    if (event.producer, event.type) not in {("compute","proctoring.observations.submit"),
                                           ("proctoring","proctoring.observations.empty")}:
        return
    data = event.data
    oid, aid, tid = UUID(data["order_id"]), UUID(data["attempt"]), data["task"]
    order = await s.get(Order, oid, with_for_update=True)
    job = await s.get(Job, (oid,aid), with_for_update=True)
    if (not order or order.status != "queued" or not job or job.status != "prepared" or
        job.model_version != MODEL or tid not in job.manifest["tasks"]):
        return
    if await s.scalar(select(TaskReport.id).where(TaskReport.order_id == oid,
        TaskReport.attempt_id == aid, TaskReport.task_id == UUID(tid))):
        return
    if settings.environment == "prod" and not settings.personal_enabled(order.teacher_id):
        return
    if order.expires_at <= datetime.now(UTC) or not await consent(s, order, job):
        return await orders.cancel(s, order, "canceled")
    group = job.manifest["tasks"][tid]
    ctx = await context(s, order, job, tid)
    results, checks = [], {}
    receipt = job.manifest.get("number_checks", {}).get(tid)
    target = numeric.anchor(ctx, group, job.manifest)
    match = None
    legacy = False
    for f, raw in zip(group["frames"], data["results"], strict=True):
        item = dict(raw)
        check = item.pop("visual_check", None)
        insufficient = item.pop("insufficient", True)
        obs = inference.Observation.model_validate(item)
        if (obs.frame_id, obs.at_ms) != (f["media_id"], f["at_ms"]) or obs.external_digits:
            raise ValueError("Нарушена привязка кадра")
        legacy |= check is None
        if check == "number" and receipt and target == obs.frame_id == receipt["frame"] and (
                external_solution(obs) and obs.application == receipt["source"]):
            if receipt["matched"]:
                match = numeric.Match(obs.frame_id, obs.application, True, method="ocr")
            else:
                checks[obs.at_ms] = "different"
        elif check in ("ambiguous", "unrelated", "unresolved"):
            checks[obs.at_ms] = check
        limited = not check or insufficient or obs.category in ("unreadable", "uncertain")
        results.append(inference.Verdict(risk="insufficient" if limited else "clean",
                                         explanation="Кадр", observations=[obs]))
    risk, details = verdicts.summarize(ctx, group, job.manifest, results, False, match, checks)
    if legacy:
        details["limitations"].append("На части кадров устройство не поддерживает сверку адреса и числа.")
    if "unresolved" in checks.values():
        details["limitations"].append("На части кадров не удалось подтвердить адрес активной страницы.")
    from .laboratory import control_sample
    if not legacy:
        details["control"] = control_sample(ctx, details["reel"])
    await analyzer.save_task(s, order, job, tid, risk, details)


@router.get("/lab")
async def laboratory():
    from .laboratory import suite
    return suite()


@router.post("/lab")
async def reproduce(body: inference.Observation):
    from .laboratory import evaluate
    return evaluate(body.application, body.activity, body.action)


class LearningRequest(BaseModel):
    student: UUID
    teacher: UUID | None
    attempts: list[UUID] = Field(max_length=250)


@router.post("/learning")
async def methods(body: LearningRequest, s=Depends(db.session)):
    """Только учебные сведения доступных попыток. Риск, персональные сообщения и ключи остаются в сервисе."""
    from .models import Item
    from .recognition import study_tools

    query = select(TaskReport, Item.consent_id).join(Order, Order.id == TaskReport.order_id).join(
        Item, (Item.order_id == Order.id) & (Item.attempt_id == TaskReport.attempt_id)).where(
        Order.status == "completed", Order.expires_at > datetime.now(UTC), Item.student_id == body.student,
        TaskReport.attempt_id.in_(body.attempts))
    if body.teacher:
        query = query.where(Order.teacher_id == body.teacher)
    rows = (await s.execute(query.order_by(Order.created_at))).all()
    if not rows:
        return []
    active = await identity.post("/internal/ai-consents/active", json=list({str(cid) for _, cid in rows}))
    result = []
    for report, cid in rows:
        if active.get(str(cid)) != str(body.student):
            continue
        data = report.details
        samples = study_tools(data)
        if body.teacher and datetime.fromisoformat(data["evidence_expires_at"]) > datetime.now(UTC):
            for sample in samples:
                sample["order"] = str(report.order_id)
        else:
            for sample in samples:
                sample.pop("frame", None)
        result.append(dict(attempt=report.attempt_id, task=report.task_id, observations=samples,
                           readable=data.get("readable"), frames=data.get("frame_count")))
    return result
