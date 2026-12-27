"""Возобновляемая обработка по одному заданию. Публикация только после завершения всего заказа."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx
from sqlalchemy import select, update
from testmatica_common.errors import ApiError
from testmatica_common.ids import uuid7
from testmatica_common.logging import configure_logging

from . import inference, numeric, orders, verdicts
from .config import MAC_MODEL, settings
from .deps import assessment, db, identity, outbox
from .models import Estimate, GpuLease, Item, Job, Order, Rule, TaskReport

log = logging.getLogger(__name__)


async def claim(mac_order=None):
    now = datetime.now(UTC)
    demo = settings.proctoring_mode == "demo"
    model = inference.DEMO_MODEL if demo else settings.proctoring_vllm_model
    if mac_order:
        model, demo = MAC_MODEL, False
    async with db.sessionmaker() as s, s.begin():
        query = select(Job).join(Order)
        if mac_order:
            query = query.where(Order.id == mac_order, Order.teacher_id == UUID(settings.ai_pilot_teacher_id),
                                Job.model_version == MAC_MODEL)
        else:
            query = query.where(Job.model_version.is_distinct_from(MAC_MODEL))
        if settings.proctoring_mode == "immers":
            query = query.join(GpuLease, GpuLease.order_id == Order.id).where(
                GpuLease.active, GpuLease.state == "ready", GpuLease.ready_until > now, GpuLease.deadline > now)
        else:
            query = query.where(~Order.id.in_(select(GpuLease.order_id)))
        job = await s.scalar(query.where(
            Order.status == "queued", Order.expires_at > now,
            (Job.status == "prepared") | ((Job.status == "analyzing") & (Job.available_at <= now)),
            (Job.model_version.is_(None)) | ((Job.model_version == model) & (Job.demo == demo))
        ).order_by(Job.created_at, Job.attempt_id).limit(1).with_for_update(of=Order, skip_locked=True))
        if not job:
            return
        order = await s.get(Order, job.order_id)
        quote = await s.get(Estimate, order.estimate_id)
        item = next(i for i in quote.items if i["attempt_id"] == str(job.attempt_id))
        done = set(await s.scalars(select(TaskReport.task_id).where(
            TaskReport.order_id == order.id, TaskReport.attempt_id == job.attempt_id)))
        tid = next(k for k in job.manifest["tasks"] if UUID(k) not in done)
        group = job.manifest["tasks"][tid]
        rule = await s.get(Rule, (group["number"], group["rule_version"]))
        # При смене конфигурации нельзя объединять имитацию и реальные выводы в одном заказе.
        if job.model_version is None:
            await s.execute(update(Job).where(Job.order_id == order.id).values(model_version=model, demo=demo))
        job.status, job.analysis_token = "analyzing", uuid7()
        job.analysis_tries += 1
        job.available_at = now + timedelta(minutes=16)
        job.demo, job.model_version = demo, model
        return dict(oid=order.id, aid=job.attempt_id, tid=tid, token=job.analysis_token, run=job.run_id,
                    teacher=order.teacher_id, item=item, demo=demo, tries=job.analysis_tries,
                    manifest=job.manifest, instruction=rule.instruction)


async def active(work):
    item = work["item"]
    cid = item["consent_id"]
    result = await identity.post("/internal/ai-consents/active", json=[cid])
    if result.get(cid) != item["student_id"]:
        raise ApiError(403, "consent_missing", "Согласие отозвано")
    async with db.sessionmaker() as s:
        if settings.proctoring_mode == "immers":
            lease = await s.get(GpuLease, work["oid"])
            if not lease or not lease.active or lease.state != "ready" or not lease.ready_until or lease.ready_until <= datetime.now(UTC):
                raise RuntimeError("Нет готовой GPU-ВМ")
        job = await s.get(Job, (work["oid"], work["aid"]))
        if not job or job.analysis_token != work["token"]:
            raise ApiError(409, "stale", "Задание отменено")
        if job.model_version == MAC_MODEL:
            # Длинная запись не должна отдаваться второму процессу, пока первый читает кадры.
            now = datetime.now(UTC)
            if job.available_at < now + timedelta(minutes=10):
                await s.execute(update(Job).where(Job.order_id == work["oid"], Job.attempt_id == work["aid"],
                    Job.analysis_token == work["token"]).values(available_at=now + timedelta(minutes=16)))
                await s.commit()


async def analyze(work, transport=None):
    tid, manifest = work["tid"], work["manifest"]
    group = manifest["tasks"][tid]
    data = await assessment.get(f"/internal/proctoring/attempts/{work['aid']}/timeline",
                                params={"teacher_id": str(work["teacher"])})
    ctx = verdicts.context(data, tid, group, work["instruction"])
    results = []
    async with httpx.AsyncClient(timeout=90, trust_env=False, transport=transport) as client:
        batches = ([f] for f in group["frames"]) if transport else inference.batches(group["frames"])
        for batch in batches:
            await active(work)
            results.append(await inference.infer(client, work["run"], ctx, batch, work["demo"]))
        match = None
        if not work["demo"]:
            await active(work)
            match = await numeric.verify(client, work, ctx, group["frames"], results)
    await active(work)
    return verdicts.summarize(ctx, group, manifest, results, work["demo"], match)


async def save(work, result=None, denied=False):
    now = datetime.now(UTC)
    async with db.sessionmaker() as s, s.begin():
        order = await s.get(Order, work["oid"], with_for_update=True)
        job = await s.get(Job, (work["oid"], work["aid"]), with_for_update=True)
        if not job or job.analysis_token != work["token"] or order.status != "queued":
            return
        job.analysis_token = None
        if denied or order.expires_at <= now:
            await orders.cancel(s, order, "canceled" if denied else "expired")
            return
        if result is None:
            if job.analysis_tries >= 3:
                await orders.cancel(s, order, "failed")
            else:
                job.available_at = now + timedelta(seconds=job.analysis_tries * 10)
            return
        risk, details = result
        await save_task(s, order, job, work["tid"], risk, details)


async def save_task(s, order, job, tid, risk, details):
    now = datetime.now(UTC)
    group = job.manifest["tasks"][tid]
    s.add(TaskReport(order_id=order.id, attempt_id=job.attempt_id, task_id=UUID(tid), number=group["number"],
                     rule_version=group["rule_version"], risk=risk, details=details))
    job.analysis_tries, job.available_at = 0, now
    await s.flush()
    risks = list(await s.scalars(select(TaskReport.risk).where(
        TaskReport.order_id == order.id, TaskReport.attempt_id == job.attempt_id)))
    if len(risks) != len(job.manifest["tasks"]):
        return
    job.status, job.risk = "completed", verdicts.overall(risks)
    await s.flush()
    pending = await s.scalar(select(Job.attempt_id).where(Job.order_id == order.id, Job.status != "completed"))
    if not pending:
        order.status = "completed"
        order.expires_at = now + timedelta(days=90)
        await outbox.event(s, "proctoring.order.completed", {"order_id": str(order.id)})
        # Публикуем только признаки разрешённых инструментов после завершения всего заказа.
        from .recognition import study_tools
        for row, consent in await s.execute(select(TaskReport, Item.consent_id).join(
                Item, (Item.order_id == TaskReport.order_id) & (Item.attempt_id == TaskReport.attempt_id))
                .where(TaskReport.order_id == order.id, TaskReport.details["learning"].as_boolean().is_(True))):
            if not row.details.get("learning"):
                continue
            tools = study_tools(row.details, archive=True)
            if tools:
                await outbox.command(s, "analytics.techniques", "proctoring.technique.record",
                    dict(attempt=str(row.attempt_id), task=str(row.task_id), consent=str(consent), tools=tools))


async def once(mac_order=None, transport=None):
    if (settings.proctoring_mode == "mac") != bool(mac_order):
        return False
    if settings.proctoring_mode in ("off","compute") or (settings.environment == "prod" and settings.proctoring_mode == "demo"):
        return False
    work = await claim(mac_order)
    if not work:
        return False
    result, denied = None, False
    if work["tries"] <= 3:
        try:
            async with asyncio.timeout(6 * 3600 if mac_order else 900):
                result = await analyze(work, transport) if transport else await analyze(work)
        except Exception as exc:
            denied = isinstance(exc, ApiError) and exc.code in ("timeline_missing", "consent_missing", "stale")
            log.warning("Сбой анализа задания", extra={"reason": type(exc).__name__})
    await save(work, result, denied)
    return True


async def beat():
    while True:
        try:
            async with db.sessionmaker() as s, s.begin():
                await s.execute(update(GpuLease).where(GpuLease.active).values(heartbeat=datetime.now(UTC)))
        except Exception as exc:
            log.error("Не удалось подтвердить работу анализатора: %s", type(exc).__name__)
        await asyncio.sleep(20)


async def main():
    configure_logging("proctoring-analysis")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    if settings.proctoring_mode == "vllm" and not settings.proctoring_vllm_url:
        raise RuntimeError("Укажите адрес собственного сервера vLLM")
    if settings.proctoring_mode == "immers":
        if not settings.proctoring_vllm_url.startswith("https://") or not settings.proctoring_vllm_key.get_secret_value():
            raise ValueError("Для GPU требуется защищённый адрес vLLM с ключом")
        heartbeat = asyncio.create_task(beat())
    while True:
        try:
            if await once():
                continue
        except Exception as exc:
            log.error("Ошибка очереди анализа", extra={"reason": type(exc).__name__})
        await asyncio.sleep(5)


if __name__ == "__main__":
    asyncio.run(main())
