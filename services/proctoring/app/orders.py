"""Состав заказа фиксируется при расчёте и повторно проверяется до оплаты."""

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import DateTime, cast, delete, select, update
from testmatica_common.errors import ApiError
from testmatica_common.messaging import Envelope

from .config import MAC_MODEL, settings
from .deps import assessment, billing, db, identity, outbox, video
from .models import Estimate, Item, Job, Order


async def eligible(teacher_id: UUID, assignment_id: UUID) -> dict:
    key = str(teacher_id)
    if key != settings.ai_pilot_teacher_id:
        raise ApiError(403, "pilot_closed", "ИИ-прокторинг недоступен")
    plans = await billing.post("/internal/plans", json={"user_ids": [key]})
    if plans.get(key) != "basic":
        raise ApiError(403, "plus_required", "Для заказа нужна педагогическая подписка Plus")
    scope = dict(assignment_id=str(assignment_id), teacher_id=key)
    attempts = await assessment.post("/internal/proctoring/eligible-attempts", json=scope)
    if not attempts:
        return {}
    consents = await identity.post("/internal/ai-consents/active", json=list({a["consent_id"] for a in attempts}))
    attempts = [a for a in attempts if consents.get(a["consent_id"]) == a["student_id"]]
    if not attempts:
        return {}
    records = await video.post("/internal/proctoring/recordings", json={
        **scope, "attempt_ids": [a["attempt_id"] for a in attempts]})
    grouped = defaultdict(list)
    for r in records:
        grouped[r["attempt_id"]].append(r)
    result = {}
    for a in attempts:
        parts = grouped[a["attempt_id"]]
        if not parts or any(r["status"] != "ready" or r["student_id"] != a["student_id"]
                            or not r["expires_at"] or not r["size"] or not r["duration_s"] for r in parts):
            continue
        end = min(datetime.fromisoformat(a["started_at"]) + timedelta(days=14),
                  *(datetime.fromisoformat(r["expires_at"]) for r in parts))
        if end <= datetime.now(UTC):
            continue
        result[a["attempt_id"]] = dict(**a, recordings=sorted(r["id"] for r in parts),
                                       duration_s=sum(r["duration_s"] for r in parts), expires_at=end.isoformat())
    return result


def selection(available: dict, ids: list[str]) -> list[dict]:
    if len(set(ids)) != len(ids) or not set(ids) <= available.keys():
        raise ApiError(409, "attempt_unavailable", "Состав изменился или попытки повторяются. Обновите список")
    return [available[i] for i in sorted(ids)]


def deadline(items, totals):
    # Оставляем время на подготовку и анализ до удаления первого фрагмента.
    return min(datetime.fromisoformat(i["expires_at"]) for i in items) - timedelta(
        seconds=totals["estimated_processing_seconds"] + 300)


async def recheck(estimate):
    available = await eligible(estimate.teacher_id, estimate.assignment_id)
    items = selection(available, [item["attempt_id"] for item in estimate.items])
    if items != estimate.items or estimate.expires_at <= datetime.now(UTC):
        raise ApiError(409, "estimate_expired", "Данные или срок расчёта изменились. Пересчитайте стоимость")


async def discard(session, run_id):
    if run_id:
        await outbox.command(session, "media.frames", "media.frames.discard", {"run_id": str(run_id)})


async def cancel(session, order, status):
    order.status = status
    # После отмены достаточно итоговой суммы и количества попыток.
    # Удаляем связку ученика, согласия и фрагментов вместе с резервом.
    estimate = await session.get(Estimate, order.estimate_id)
    estimate.items = []
    await session.execute(delete(Item).where(Item.order_id == order.id))
    runs = await session.scalars(delete(Job).where(Job.order_id == order.id).returning(Job.run_id))
    for run_id in runs:
        await discard(session, run_id)
    await outbox.event(session, "proctoring.order." + status, {"order_id": str(order.id)})


async def payment(envelope: Envelope, session):
    d = envelope.data
    if envelope.producer != "billing" or envelope.type not in ("billing.payment.failed", "billing.payment.succeeded"):
        return
    if settings.environment == "prod":
        return
    if d.get("purpose") != "proctoring" or d.get("provider") != "fake":
        return
    order = await session.get(Order, UUID(d["order_id"]), with_for_update=True)
    if not order or order.status != "paying":
        return
    if (str(order.payment_id), str(order.teacher_id), order.amount_kop) != (d.get("payment_id"), d.get("user_id"), d.get("amount_kop")):
        return
    if envelope.type == "billing.payment.failed":
        await cancel(session, order, "failed")
        return
    if order.expires_at <= datetime.now(UTC):
        await cancel(session, order, "expired")
        return
    order.status = "paid"
    await outbox.command(session, "proctoring.prepare", "proctoring.prepare", {"order_id": str(order.id)})


async def prepare(envelope: Envelope, session):
    if envelope.producer != "proctoring" or envelope.type != "proctoring.prepare":
        return
    order = await session.get(Order, UUID(envelope.data["order_id"]), with_for_update=True)
    if not order or order.status != "paid":
        return
    estimate = await session.get(Estimate, order.estimate_id)
    try:
        await recheck(estimate)
    except ApiError as exc:
        if exc.status >= 500:
            raise
        await cancel(session, order, "canceled")
        return
    distributed = estimate.totals.get("scope")
    if settings.environment == "prod" and (distributed != "personal" or order.amount_kop != 0
            or not settings.personal_enabled(order.teacher_id)):
        return await cancel(session, order, "canceled")
    if bool(distributed) != (settings.proctoring_mode == "compute"):
        return await cancel(session, order, "canceled")
    order.status = "queued"
    order.expires_at = deadline(estimate.items, estimate.totals)
    for item in estimate.items:
        job = Job(order_id=order.id, attempt_id=UUID(item["attempt_id"]))
        if settings.proctoring_mode == "mac":
            job.status, job.model_version, job.demo = "waiting_mac", MAC_MODEL, False
        if distributed:
            from .distributed import MODEL
            job.model_version, job.demo = MODEL, False
        session.add(job)
    if settings.proctoring_mode == "mac":
        await outbox.event(session, "proctoring.order.requested", {"order_id": str(order.id)})
    await outbox.event(session, "proctoring.order.queued", {"order_id": str(order.id)})


async def invalidate(envelope: Envelope, session):
    d = envelope.data
    if envelope.producer != envelope.type.split(".")[0]:
        return
    affected = None
    query = select(Order).where(Order.status.in_(("pending", "paying", "paid", "queued", "completed")))
    if envelope.type == "identity.consent.revoked":
        if d["kind"] != "ai_proctoring":
            return
        affected = Item.consent_id == UUID(d["consent_id"])
    else:
        query = query.where(Order.assignment_id == UUID(d["assignment_id"]))
        if envelope.type == "assessment.assignment.students_removed":
            affected = Item.student_id.in_([UUID(i) for i in d["student_ids"]])
    if affected is not None:
        query = query.where(Order.id.in_(select(Item.order_id).where(affected)))
    for order in await session.scalars(query.order_by(Order.id).with_for_update()):
        if order.status == "completed" and affected is not None:
            # Отзыв одного ученика не уничтожает опубликованные отчёты одноклассников.
            ids = list(await session.scalars(delete(Item).where(
                Item.order_id == order.id, affected).returning(Item.attempt_id)))
            runs = await session.scalars(delete(Job).where(
                Job.order_id == order.id, Job.attempt_id.in_(ids)).returning(Job.run_id))
            for run in runs:
                await discard(session, run)
            quote = await session.get(Estimate, order.estimate_id)
            quote.items = [i for i in quote.items if UUID(i["attempt_id"]) not in ids]
            if await session.scalar(select(Item.attempt_id).where(Item.order_id == order.id)):
                continue
        await cancel(session, order, "canceled")


async def expire():
    now = datetime.now(UTC)
    async with db.sessionmaker() as session, session.begin():
        rows = await session.scalars(select(Order).where(Order.expires_at <= now,
            Order.status.in_(("pending", "paying", "paid", "queued", "completed"))).with_for_update(skip_locked=True))
        for order in rows:
            await cancel(session, order, "expired")
        await session.execute(update(Job).where(Job.status == "completed",
            cast(Job.manifest["expires_at"].astext, DateTime(timezone=True)) <= now
        ).values(manifest=None, run_id=None).execution_options(synchronize_session=False))
        await session.execute(delete(Estimate).where(Estimate.expires_at <= now,
            ~Estimate.id.in_(select(Order.estimate_id))))
