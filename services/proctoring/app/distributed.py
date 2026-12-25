"""Доверенные данные о задании и таймкодах остаются у сервиса прокторинга."""
import json
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from . import analyzer, inference, mac, orders, verdicts
from .config import settings
from .deps import assessment, db, identity, media, outbox
from .models import Estimate, Job, Order, Rule, TaskReport
from .recognition import normalize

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
            item.pop("risk", None)
            obs = inference.Observation(frame_id=f["media_id"], at_ms=f["at_ms"], description="Кадр", **item)
            return normalize(obs).model_copy(update={"external_digits": ""}).model_dump()
        except (ValueError, TypeError):
            raise ApiError(422, "invalid", "Некорректный ответ модели") from None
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
    results = []
    for f, raw in zip(group["frames"], data["results"], strict=True):
        obs = inference.Observation.model_validate(raw)
        if (obs.frame_id, obs.at_ms) != (f["media_id"], f["at_ms"]):
            raise ValueError("Нарушена привязка кадра")
        results.append(inference.Verdict(risk="insufficient", explanation="Кадр", observations=[obs]))
    ctx = await context(s, order, job, tid)
    risk, details = verdicts.summarize(ctx, group, job.manifest, results, False)
    details["limitations"].append("Сетевой пилот без повторной сверки чисел и источников.")
    await analyzer.save_task(s, order, job, tid, risk, details)
