"""Админ-панель: настройки платформы, платежи и выручка, ручное продление подписки."""

from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import ROLE_ADMIN, Principal
from testmatica_common.errors import ApiError
from testmatica_common.plans import PLATFORM_DEFAULTS

from .. import receipts, subscriptions
from ..deps import auth, db, outbox
from ..models import PAYMENT_SUCCEEDED, Payment, PlatformSetting, Subscription
from ..schemas import PaymentOut
from .subscription import payment_out

router = APIRouter(prefix="/admin", tags=["admin"])
admin = auth.require(ROLE_ADMIN)

# Пределы значений: защита от опечаток вроде цены 0 или лимита в 10 000 групп.
LIMITS = {
    "basic_price_rub": (0, 100_000),
    "student_price_rub": (1, 100_000),
    "free_max_groups": (1, 100),
    "free_video_minutes": (10, 300),
    "free_recordings_keep": (0, 100),
    "free_recording_days": (1, 365),
    "basic_recording_days": (1, 365),
    "commission_percent": (0, 50),
    "dispute_window_minutes": (0, 1440),
    "payment_deadline_hours": (0, 72),
    "payout_min_rub": (0, 1_000_000),
}


class SettingsIn(BaseModel):
    values: dict[str, int] = Field(min_length=1)


class AdminPayment(PaymentOut):
    profile_email: str | None
    receipt_email: str | None
    receipt_state: str | None
    receipt_sent_at: datetime | None
    provider_payment_id: str | None
    user_id: UUID
    provider: str


class MonthPoint(BaseModel):
    month: date
    revenue_rub: float
    payments: int


class BillingStats(BaseModel):
    subscribers: int = Field(description="Сейчас на «ТестМатика Plus»")
    auto_renew: int
    ever_paid: int = Field(description="Педагогов, хоть раз оплативших")
    revenue_rub: float = Field(description="Всего оплачено")
    months: list[MonthPoint]


class GrantIn(BaseModel):
    plan: Literal["basic", "student"] = "basic"
    days: int = Field(ge=1, le=366)
    reason: str = Field(min_length=3, max_length=500)


@router.get("/settings", response_model=dict[str, int])
async def get_settings(_: Principal = Depends(admin), session: AsyncSession = Depends(db.session)) -> dict[str, int]:
    return await subscriptions.platform_settings(session)


@router.put("/settings", response_model=dict[str, int])
async def put_settings(body: SettingsIn, principal: Principal = Depends(admin), session: AsyncSession = Depends(db.session)) -> dict[str, int]:
    """Поменять настройки. Сервисы с лимитами подхватывают их в течение 30 секунд."""
    current = await subscriptions.platform_settings(session)
    changes = {}
    for key, value in body.values.items():
        if key not in PLATFORM_DEFAULTS:
            raise ApiError(422, "unknown_setting", f"Неизвестная настройка: {key}")
        lo, hi = LIMITS[key]
        if not lo <= value <= hi:
            raise ApiError(422, "setting_out_of_range", f"{key}: допустимо от {lo} до {hi}", {"key": key})
        if current[key] != value:
            changes[key] = {"from": current[key], "to": value}
            row = await session.get(PlatformSetting, key, with_for_update=True)
            if row is None:
                session.add(PlatformSetting(key=key, value=value, updated_by=principal.user_id))
            else:
                row.value, row.updated_by = value, principal.user_id
    if changes:
        await outbox.event(session, "billing.settings.updated", {"changes": changes}, actor_id=principal.user_id)
        await session.commit()
    return await subscriptions.platform_settings(session)


@router.get("/payments", response_model=list[AdminPayment])
async def payments(
    status: str | None = Query(None, pattern="^(pending|succeeded|canceled)$"),
    user_id: UUID | None = None,
    email: str | None = Query(None, max_length=254),
    missing: bool = False,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    _: Principal = Depends(admin),
    session: AsyncSession = Depends(db.session),
) -> list[AdminPayment]:
    query = select(Payment)
    if status:
        query = query.where(Payment.status == status)
    if user_id:
        query = query.where(Payment.user_id == user_id)
    if email:
        query = query.where(Payment.receipt_email.icontains(email.strip(), autoescape=True))
    if missing:
        query = query.where(Payment.status == PAYMENT_SUCCEEDED,
                            Payment.receipt_state.is_(None) | (Payment.receipt_state == "failed"))
    rows = (await session.execute(query.order_by(Payment.created_at.desc(), Payment.id.desc()).limit(limit).offset(offset))).scalars().all()
    legacy = {str(p.user_id) for p in rows if not p.receipt_email}
    profiles = {}
    if legacy:
        users = await receipts.identity.post("/internal/users/logins", json={"user_ids": list(legacy)})
        profiles = {u["user_id"]: u["email"] for u in users}
    return [AdminPayment(**payment_out(p).model_dump(), user_id=p.user_id, provider=p.provider,
                         provider_payment_id=p.provider_payment_id, receipt_email=p.receipt_email,
                         profile_email=profiles.get(str(p.user_id)),
                         receipt_state=p.receipt_state, receipt_sent_at=p.receipt_sent_at) for p in rows]


class ReceiptIn(BaseModel):
    content: str = Field(max_length=2796204)
    email: str = Field(min_length=3, max_length=254)


@router.post("/payments/{payment_id}/receipt", status_code=202)
async def upload_receipt(payment_id: UUID, body: ReceiptIn, principal: Principal = Depends(admin),
                         session: AsyncSession = Depends(db.session)):
    payment = await session.get(Payment, payment_id, with_for_update=True)
    if not payment:
        raise ApiError(404, "not_found", "Платёж не найден")
    if payment.status != PAYMENT_SUCCEEDED or payment.receipt_state in ("queued", "sent"):
        raise ApiError(409, "receipt_unavailable", "Для этого платежа отправка недоступна")
    ext = receipts.attachment(body.content)
    # Старые платежи могли быть оформлены без адреса.
    email = payment.receipt_email or await receipts.address(payment.user_id, body.email)
    if not email or email != body.email:
        raise ApiError(409, "email_changed", "Проверьте адрес получателя в профиле плательщика")
    payment.receipt_email = email
    payment.receipt_state = "queued"
    payment.receipt_command = await outbox.command(
        session, "notification.email", "notification.email.receipt",
        {"payment_id": str(payment.id), "to": email, "content": body.content, "ext": ext},
        actor_id=principal.user_id,
    )
    await session.commit()
    return {"state": "queued"}


@router.get("/stats", response_model=BillingStats)
async def stats(_: Principal = Depends(admin), session: AsyncSession = Depends(db.session)) -> BillingStats:
    now = datetime.now(UTC)
    subscribers = await session.scalar(select(func.count()).select_from(Subscription).where(Subscription.period_end > now)) or 0
    auto = await session.scalar(select(func.count()).select_from(Subscription).where(
        Subscription.period_end > now, Subscription.auto_renew.is_(True))) or 0
    paid = Payment.status == PAYMENT_SUCCEEDED
    ever = await session.scalar(select(func.count(func.distinct(Payment.user_id))).where(paid)) or 0
    total = await session.scalar(select(func.coalesce(func.sum(Payment.amount_kop), 0)).where(paid)) or 0
    month = func.date_trunc("month", func.timezone("UTC", Payment.paid_at))
    since = (now.replace(day=1) - timedelta(days=335)).replace(day=1)
    rows = (await session.execute(
        select(month, func.sum(Payment.amount_kop), func.count()).where(paid, Payment.paid_at >= since).group_by(month).order_by(month)
    )).all()
    return BillingStats(subscribers=subscribers, auto_renew=auto, ever_paid=ever, revenue_rub=total / 100,
                        months=[MonthPoint(month=m.date(), revenue_rub=s / 100, payments=n) for m, s, n in rows])


@router.post("/subscriptions/{user_id}/grant", response_model=dict[str, datetime])
async def grant(user_id: UUID, body: GrantIn, principal: Principal = Depends(admin), session: AsyncSession = Depends(db.session)) -> dict[str, datetime]:
    """Продлить или подключить «ТестМатика Plus» без оплаты — компенсация, сбой оплаты, акция. Всё в аудите с причиной."""
    now = datetime.now(UTC)
    sub = await session.get(Subscription, user_id, with_for_update=True)
    if sub is None:
        sub = Subscription(user_id=user_id, plan=body.plan, period_start=now, period_end=now, auto_renew=False)
        session.add(sub)
    if sub.period_end > now and sub.plan != body.plan:
        raise ApiError(409, "plan_changed", "Действующая подписка оформлена для другой роли")
    if sub.period_end <= now:
        if sub.plan != body.plan:
            sub.auto_renew = False
        sub.plan = body.plan
        sub.period_start = now
    sub.period_end = max(now, sub.period_end) + timedelta(days=body.days)
    sub.expired_at = sub.reminded_at = None
    await session.flush()
    await outbox.event(session, "billing.subscription.granted", {"user_id": str(user_id), "days": body.days, "plan": sub.plan, "reason": body.reason.strip()},
                       actor_id=principal.user_id)
    await subscriptions.changed(session, sub, "granted")
    await session.commit()
    return {"period_end": sub.period_end}
