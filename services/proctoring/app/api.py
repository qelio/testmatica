import json
from base64 import b64decode
from datetime import UTC, datetime, timedelta
from uuid import UUID
from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, tuple_
from sqlalchemy.exc import IntegrityError
from testmatica_common.auth import ROLE_ADMIN, ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError
from testmatica_common.ids import uuid7

from . import catalog, orders
from .config import settings
from .deps import auth, db, media, outbox
from .models import Estimate, Item, Job, Order, Rule, Tariff

router = APIRouter()
teacher = auth.require(ROLE_TEACHER)
admin = auth.require(ROLE_ADMIN)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Selection(Input):
    scope: Literal["personal", "network"] = "network"
    assignment_id: UUID
    attempt_ids: list[UUID] = Field(min_length=1, max_length=500)


class Create(Input):
    estimate_id: UUID
    idempotency_key: UUID


class Simulation(Input):
    success: bool


def output(order, estimate, checked=0):
    return dict(order_id=order.id, assignment_id=order.assignment_id, status=order.status,
                amount_kop=order.amount_kop, payment_id=order.payment_id, expires_at=order.expires_at,
                attempts_count=estimate.totals["attempts_count"], checked=checked, test_mode=settings.environment != "prod")


@router.get("/assignments/{assignment_id}/eligibility")
async def eligibility(assignment_id: UUID, p: Principal = Depends(teacher), session=Depends(db.session)):
    available = await orders.eligible(p.user_id, assignment_id)
    reserved = set(await session.scalars(select(Item.attempt_id).where(
        Item.attempt_id.in_([UUID(k) for k in available]), Item.reserved.is_(True))))
    return [{k: v for k, v in i.items() if k not in ("consent_id", "recordings")} | {
        "distributed": settings.personal_enabled(p.user_id),
        "reserved": UUID(i["attempt_id"]) in reserved} for i in available.values()]


@router.post("/estimates")
async def estimate(body: Selection, p: Principal = Depends(teacher), session=Depends(db.session)):
    if settings.environment == "prod" and (body.scope != "personal" or not settings.personal_enabled(p.user_id)):
        raise ApiError(503, "not_available", "Доступны только личные вычисления")
    available = await orders.eligible(p.user_id, body.assignment_id)
    items = orders.selection(available, list(map(str, body.attempt_ids)))
    if await session.scalar(select(Item.attempt_id).where(Item.attempt_id.in_(body.attempt_ids), Item.reserved.is_(True))):
        raise ApiError(409, "already_ordered", "Одна из попыток уже включена в заказ")
    tariff = await session.scalar(select(Tariff).order_by(Tariff.version.desc()).limit(1))
    totals = catalog.Pricing(**tariff.parameters).calculate(items)
    if settings.proctoring_mode == "compute":
        totals["scope"] = body.scope
        if body.scope == "personal":
            totals.update(amount_kop=0, minimum_kop=0)
    elif body.scope == "personal":
        raise ApiError(409, "disabled", "Личные вычисления не включены")
    now = datetime.now(UTC)
    expires = min(now + timedelta(minutes=15), orders.deadline(items, totals))
    if expires <= now or totals["amount_kop"] > 2_000_000_000:
        raise ApiError(409, "estimate_limit", "Недостаточно времени до удаления записи или заказ слишком велик")
    row = Estimate(teacher_id=p.user_id, assignment_id=body.assignment_id, expires_at=expires,
                   items=items, totals=totals, tariff_version=tariff.version, rules=await catalog.versions(session))
    session.add(row)
    await session.commit()
    return dict(estimate_id=row.id, expires_at=expires, tariff_version=row.tariff_version, **totals)


async def existing(session, uid, body):
    row = await session.scalar(select(Order).where(Order.teacher_id == uid, Order.request_id == body.idempotency_key))
    if row and row.estimate_id != body.estimate_id:
        raise ApiError(409, "key_used", "Ключ запроса уже использован для другого расчёта")
    return row


@router.post("/orders")
async def create(body: Create, p: Principal = Depends(teacher), session=Depends(db.session)):
    if settings.environment == "prod" and not settings.personal_enabled(p.user_id):
        raise ApiError(503, "not_available", "Платные заказы пока недоступны")
    quote = await session.scalar(select(Estimate).where(
        Estimate.id == body.estimate_id, Estimate.teacher_id == p.user_id).with_for_update())
    if not quote:
        raise ApiError(404, "estimate_missing", "Расчёт не найден")
    if settings.environment == "prod" and (quote.totals.get("scope") != "personal" or quote.totals["amount_kop"] != 0):
        raise ApiError(403, "personal_only", "На основной площадке доступна только личная проверка")
    previous = await existing(session, p.user_id, body)
    if previous:
        return output(previous, quote)
    await orders.recheck(quote)
    order = Order(id=uuid7(), teacher_id=p.user_id, assignment_id=quote.assignment_id, estimate_id=quote.id,
                  request_id=body.idempotency_key, expires_at=quote.expires_at, amount_kop=quote.totals["amount_kop"])
    session.add(order)
    try:
        await session.flush()
        for i in quote.items:
            session.add(Item(order_id=order.id, attempt_id=UUID(i["attempt_id"]), student_id=UUID(i["student_id"]),
                             consent_id=UUID(i["consent_id"])))
        if quote.totals.get("scope") == "personal":
            if settings.proctoring_mode != "compute":
                raise ApiError(409, "disabled", "Личные вычисления не включены")
            order.status = "paid"
            await outbox.command(session, "proctoring.prepare", "proctoring.prepare", {"order_id": str(order.id)})
        await outbox.event(session, "proctoring.order.created", {"order_id": str(order.id)}, actor_id=p.user_id)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise ApiError(409, "already_ordered", "Расчёт, ключ или попытка уже использованы") from None
    return output(order, quote)


async def owned(session, uid, order_id, lock=False):
    row = await session.get(Order, order_id, with_for_update=lock)
    if not row or row.teacher_id != uid:
        raise ApiError(404, "order_missing", "Заказ не найден")
    return row, await session.get(Estimate, row.estimate_id)


@router.get("/orders/{order_id}")
async def status(order_id: UUID, p: Principal = Depends(teacher), session=Depends(db.session)):
    order, quote = await owned(session, p.user_id, order_id)
    checked = await session.scalar(select(func.count()).select_from(Job).where(
        Job.order_id == order.id, Job.status == "completed"))
    prepared = await session.scalar(select(func.count()).select_from(Job).where(
        Job.order_id == order.id, Job.status.in_(("prepared", "analyzing", "completed"))))
    return dict(**output(order, quote, checked), prepared=prepared)


@router.post("/orders/{order_id}/test-payment")
async def simulate(order_id: UUID, body: Simulation, p: Principal = Depends(teacher), session=Depends(db.session)):
    if settings.environment == "prod":
        raise ApiError(404, "disabled", "Тестовая оплата выключена")
    row, quote = await owned(session, p.user_id, order_id, lock=True)
    if row.status == "pending":
        await orders.recheck(quote)
        row.payment_id, row.status = uuid7(), "paying"
        await outbox.command(session, "billing.proctoring", "billing.proctoring.simulate", {
            "payment_id": str(row.payment_id), "order_id": str(row.id), "user_id": str(p.user_id),
            "amount_kop": row.amount_kop, "success": body.success,
        }, actor_id=p.user_id)
        await session.commit()
    return output(row, quote)


class RuleEdit(Input):
    number: int = Field(ge=1, le=27)
    version: int = Field(ge=1)
    instruction: str = Field(min_length=1, max_length=4000, pattern=r"\S")


class PricingEdit(Input):
    version: int = Field(ge=1)
    parameters: catalog.Pricing


@router.get("/admin/rules")
async def rules(_: Principal = Depends(admin), session=Depends(db.session)):
    latest = select(Rule.number, func.max(Rule.version)).group_by(Rule.number)
    rows = await session.scalars(select(Rule).where(tuple_(Rule.number, Rule.version).in_(latest)).order_by(Rule.number))
    return dict(global_rule=catalog.GLOBAL_RULE, profiles=[
        dict(number=r.number, version=r.version, instruction=r.instruction) for r in rows])


async def publish(session, row, actor, kind):
    session.add(row)
    data = {"version": row.version}
    if isinstance(row, Rule):
        data["number"] = row.number
    try:
        await outbox.event(session, f"proctoring.{kind}.updated", data, actor_id=actor)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise ApiError(409, "stale_version", "Настройки уже изменились. Обновите страницу") from None
    return data


@router.patch("/admin/rules")
async def edit_rule(body: RuleEdit, p: Principal = Depends(admin), session=Depends(db.session)):
    if not await session.get(Rule, (body.number, body.version)):
        raise ApiError(409, "unknown_version", "Редакция правила не найдена")
    row = Rule(number=body.number, version=body.version + 1, instruction=body.instruction.strip(), author_id=p.user_id)
    return await publish(session, row, p.user_id, "rule")


@router.get("/admin/pricing")
async def pricing(_: Principal = Depends(admin), session=Depends(db.session)):
    row = await session.scalar(select(Tariff).order_by(Tariff.version.desc()).limit(1))
    return dict(version=row.version, parameters=row.parameters)


@router.patch("/admin/pricing")
async def edit_pricing(body: PricingEdit, p: Principal = Depends(admin), session=Depends(db.session)):
    if not await session.get(Tariff, body.version):
        raise ApiError(409, "unknown_version", "Редакция тарифа не найдена")
    row = Tariff(version=body.version + 1, parameters=body.parameters.model_dump(), author_id=p.user_id)
    return await publish(session, row, p.user_id, "pricing")


@router.get("/orders/{order_id}/attempts/{attempt_id}/preparation")
async def preparation(order_id: UUID, attempt_id: UUID, p: Principal = Depends(teacher), session=Depends(db.session)):
    job = await prepared_job(session, p.user_id, order_id, attempt_id)
    return Response(content=json.dumps(job.manifest), media_type="application/json",
                    headers={"Cache-Control": "private, no-store"})


async def prepared_job(session, uid, order_id, attempt_id):
    order, quote = await owned(session, uid, order_id)
    job = await session.get(Job, (order_id, attempt_id))
    if (not job or not job.manifest or job.status not in ("prepared", "analyzing", "completed") or order.expires_at <= datetime.now(UTC)
            or datetime.fromisoformat(job.manifest["expires_at"]) <= datetime.now(UTC)):
        raise ApiError(404, "preparation_missing", "Материалы недоступны")
    item = next((i for i in quote.items if i["attempt_id"] == str(attempt_id)), None)
    if not item or (await orders.eligible(uid, order.assignment_id)).get(str(attempt_id)) != item:
        raise ApiError(404, "preparation_missing", "Материалы недоступны")
    return job


@router.get("/orders/{order_id}/attempts/{attempt_id}/frames/{frame_id}")
async def evidence(order_id: UUID, attempt_id: UUID, frame_id: UUID, p: Principal = Depends(teacher),
                   session=Depends(db.session)):
    job = await prepared_job(session, p.user_id, order_id, attempt_id)
    if not any(f["media_id"] == str(frame_id) for g in job.manifest["tasks"].values() for f in g["frames"]):
        raise ApiError(404, "frame_missing", "Кадр недоступен")
    data = await media.get(f"/internal/frames/{job.run_id}/{frame_id}")
    return Response(b64decode(data["jpeg"], validate=True), media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/assignments/{assignment_id}/orders")
async def history(assignment_id: UUID, response: Response, p: Principal = Depends(teacher), session=Depends(db.session)):
    """Восстановление прогресса без хранения заказов в браузере."""
    response.headers["Cache-Control"] = "private, no-store"
    prepared = func.count().filter(Job.status.in_(("prepared", "analyzing", "completed")))
    checked = func.count().filter(Job.status == "completed")
    waiting = func.count().filter(Job.status == "waiting_mac")
    rows = await session.execute(select(Order, Estimate.totals, prepared, checked, waiting)
        .join(Estimate, Order.estimate_id == Estimate.id)
        .outerjoin(Job, Job.order_id == Order.id)
        .where(Order.teacher_id == p.user_id, Order.assignment_id == assignment_id)
        .group_by(Order.id, Estimate.id).order_by(Order.created_at.desc()))
    return dict(test_mode=settings.environment != "prod", personal_enabled=settings.personal_enabled(p.user_id), orders=[
        dict(order_id=o.id, status="waiting_mac" if pending else o.status, created_at=o.created_at, expires_at=o.expires_at,
             amount_kop=o.amount_kop, attempts_count=totals["attempts_count"], prepared=ready, checked=done)
        for o, totals, ready, done, pending in rows])


@router.get("/personal-orders")
async def personal_orders(response: Response, p: Principal = Depends(teacher), session=Depends(db.session)):
    """Подготовка на сервере видна владельцу ещё до отправки задания на компьютеры."""
    response.headers["Cache-Control"] = "private, no-store"
    from .distributed import MODEL
    ready = func.count().filter(Job.status.in_(("prepared", "analyzing", "completed")))
    done = func.count().filter(Job.status == "completed")
    rows = await session.execute(select(Order, ready, done, func.count(Job.attempt_id))
        .join(Job, Job.order_id == Order.id)
        .where(Order.teacher_id == p.user_id, Order.status == "queued",
               Order.expires_at > datetime.now(UTC), Job.model_version == MODEL)
        .group_by(Order.id).order_by(Order.created_at.desc()))
    return [dict(order_id=o.id, assignment_id=o.assignment_id, created_at=o.created_at,
                 prepared=r, checked=c, attempts_count=n) for o,r,c,n in rows]
