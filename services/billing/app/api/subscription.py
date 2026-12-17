"""Подписка ТестМатика Plus: тариф, оплата, автопродление, история платежей."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import ROLE_STUDENT, ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from .. import receipts, subscriptions, yookassa
from ..config import settings
from ..deps import auth, db
from ..models import PAYMENT_PENDING, Payment, Subscription
from ..providers import FakeProvider, mode
from ..schemas import AutoRenewIn, CheckoutIn, FakeResultIn, PaymentOut, PlansIn, SubscriptionOut

router = APIRouter(tags=["subscription"])
internal = APIRouter(prefix="/internal", dependencies=[Depends(internal_guard(settings.internal_token))], tags=["internal"])
subscriber = auth.require(ROLE_TEACHER, ROLE_STUDENT)

PENDING_TTL = timedelta(minutes=30)  # незавершённый платёж можно продолжить, потом создаётся новый


def payment_out(p: Payment) -> PaymentOut:
    return PaymentOut(id=p.id, purpose=p.purpose, description=p.description, amount_rub=p.amount_kop / 100, status=p.status,
                      recurring=p.recurring, confirmation_url=p.confirmation_url if p.status == PAYMENT_PENDING else None,
                      error=p.error, created_at=p.created_at, paid_at=p.paid_at)


async def _pending(session: AsyncSession, user_id: UUID) -> Payment | None:
    return await session.scalar(
        select(Payment).where(Payment.user_id == user_id, Payment.status == PAYMENT_PENDING, Payment.recurring.is_(False),
                              Payment.provider == settings.payment_provider, Payment.shop_id == yookassa.shop(),
                              True if yookassa.shop() else Payment.created_at > datetime.now(UTC) - PENDING_TTL)
        .order_by(Payment.created_at.desc()).limit(1)
    )


def _offer(principal: Principal) -> str:
    # Для совмещённых ролей действует цена педагога. Тариф из тела запроса не принимаем.
    return subscriptions.BASIC if principal.has_any(ROLE_TEACHER) else subscriptions.STUDENT


def _payment_mode(offer: str) -> str:
    # До запуска персонализации ученические покупки доступны только в локальных тестах.
    current = mode()
    return "disabled" if offer == subscriptions.STUDENT and current == "live" else current


async def _state(session: AsyncSession, principal: Principal) -> SubscriptionOut:
    user_id = principal.user_id
    offer = _offer(principal)
    provider = _payment_mode(offer)
    sub = await session.get(Subscription, user_id)
    active = subscriptions.plan_of(sub)
    pending = await _pending(session, user_id) if provider != "disabled" else None
    email = pending.receipt_email if pending else None
    if not email and provider != "disabled":
        email = await receipts.address(user_id)
    return SubscriptionOut(
        receipt_email=email,
        payment_mode=provider, plan=active, period_end=sub.period_end if sub else None,
        plus_active=active != subscriptions.FREE,
        teacher_benefits=active == subscriptions.BASIC and principal.has_any(ROLE_TEACHER),
        auto_renew=bool(provider == "fake" and sub and sub.auto_renew),
        payment_method_title=sub.payment_method_title if sub and mode() == "fake" else None,
        price_rub=await subscriptions.price_rub(session, offer),
        pending_payment=payment_out(pending) if pending else None,
    )


@router.get("/subscription", response_model=SubscriptionOut)
async def my_subscription(principal: Principal = Depends(subscriber), session: AsyncSession = Depends(db.session)) -> SubscriptionOut:
    return await _state(session, principal)


# Редакция оферты (web/src/lib/legal.ts, «offer»).
OFFER_VERSION = "2026-09-30"


@router.post("/subscription/checkout", response_model=PaymentOut, status_code=201)
async def checkout(body: CheckoutIn, principal: Principal = Depends(subscriber), session: AsyncSession = Depends(db.session)) -> PaymentOut:
    """Оплатить месяц «ТестМатика Plus» (или продлить досрочно): платёж у провайдера и ссылка на страницу оплаты."""
    offer = _offer(principal)
    if _payment_mode(offer) == "disabled":
        raise ApiError(503, "payments_unavailable", "Оплата пока недоступна")
    # Параллельные вкладки должны получить один и тот же заказ.
    await session.execute(select(func.pg_advisory_xact_lock(principal.user_id.int % (2**63 - 1))))
    pending = await _pending(session, principal.user_id)
    active = subscriptions.plan_of(await session.get(Subscription, principal.user_id))
    if active not in (subscriptions.FREE, offer) or (pending and pending.plan != offer):
        raise ApiError(409, "plan_changed", "Роль изменилась. Обратитесь в поддержку для смены тарифа.")
    email = pending.receipt_email if pending else None
    if not email:
        email = await receipts.address(principal.user_id, body.receipt_email)
    if not email:
        raise ApiError(422, "email_required", "Укажите почту для получения чека")
    if pending:
        pending.receipt_email = email
    if yookassa.shop():
        if body.auto_renew:
            raise ApiError(409, "recurring_disabled", "Автопродление пока недоступно")
        if pending is None:
            pending = await subscriptions.new_payment(session, principal.user_id, plan=offer, recurring=False, save_method=False)
            pending.receipt_email = email
            pending.offer_version = OFFER_VERSION
            pending.shop_id = yookassa.shop()
            session.add(pending)
            # Сохраняем ключ идемпотентности до первого обращения к провайдеру.
            await session.commit()
        current = await session.get(Payment, pending.id, with_for_update=True, populate_existing=True)
        await yookassa.sync(session, current)
        await session.commit()
        return payment_out(current)
    if pending is not None and pending.save_method == body.auto_renew:
        await session.commit()
        return payment_out(pending)
    if pending is not None:  # передумали насчёт автопродления — старый платёж отменяем
        pending.status, pending.error = "canceled", "Заменён новым платежом"
    payment = await subscriptions.new_payment(session, principal.user_id, plan=offer, recurring=False, save_method=body.auto_renew)
    payment.receipt_email = email
    payment.offer_version = OFFER_VERSION
    session.add(payment)
    await session.flush()
    created = await FakeProvider().create(payment)
    payment.provider_payment_id, payment.confirmation_url = created.provider_payment_id, created.confirmation_url
    await session.commit()
    return payment_out(payment)


@router.put("/subscription/auto-renew", response_model=SubscriptionOut)
async def set_auto_renew(body: AutoRenewIn, principal: Principal = Depends(subscriber), session: AsyncSession = Depends(db.session)) -> SubscriptionOut:
    sub = await session.get(Subscription, principal.user_id, with_for_update=True)
    if sub is None or subscriptions.plan_of(sub) == subscriptions.FREE:
        raise ApiError(409, "no_subscription", "Сначала подключите тариф «ТестМатика Plus»")
    if body.enabled and mode() != "fake":
        raise ApiError(409, "recurring_disabled", "Автопродление пока недоступно")
    if body.enabled and not sub.payment_method_id:
        raise ApiError(409, "no_payment_method", "Нет сохранённого способа оплаты — продлите подписку с галочкой «Продлевать автоматически»")
    if sub.auto_renew != body.enabled:
        sub.auto_renew, sub.renew_failures, sub.reminded_at = body.enabled, 0, None
        await subscriptions.changed(session, sub, "auto_renew_on" if body.enabled else "auto_renew_off")
    await session.commit()
    return await _state(session, principal)


@router.delete("/subscription/payment-method", response_model=SubscriptionOut)
async def forget_method(principal: Principal = Depends(subscriber), session: AsyncSession = Depends(db.session)) -> SubscriptionOut:
    """Отвязать карту: автопродление выключается, оплаченный период остаётся."""
    sub = await session.get(Subscription, principal.user_id, with_for_update=True)
    if sub is not None and sub.payment_method_id:
        was = sub.auto_renew
        sub.payment_method_id = sub.payment_method_title = None
        sub.auto_renew = False
        if was:
            await subscriptions.changed(session, sub, "auto_renew_off")
    await session.commit()
    return await _state(session, principal)


@router.get("/payments", response_model=list[PaymentOut])
async def my_payments(principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> list[PaymentOut]:
    rows = (await session.execute(
        select(Payment).where(Payment.user_id == principal.user_id).order_by(Payment.created_at.desc()).limit(100)
    )).scalars()
    return [payment_out(p) for p in rows]


async def _own_payment(session: AsyncSession, payment_id: UUID, principal: Principal, lock: bool = False) -> Payment:
    p = await session.get(Payment, payment_id, with_for_update=lock)
    if p is None or p.user_id != principal.user_id:
        raise ApiError(404, "payment_not_found", "Платёж не найден")
    return p


@router.get("/payments/{payment_id}", response_model=PaymentOut)
async def payment(payment_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> PaymentOut:
    p = await _own_payment(session, payment_id, principal, lock=True)
    if p.provider_payment_id:
        await yookassa.sync(session, p)
        await session.commit()
    return payment_out(p)


@router.post("/yookassa/notifications")
async def notification(body: dict, session: AsyncSession = Depends(db.session)) -> dict:
    obj = body.get("object")
    if not yookassa.shop() or body.get("event") not in ("payment.succeeded", "payment.canceled") or not isinstance(obj, dict):
        return {}
    remote = obj.get("id")
    if isinstance(remote, str) and 0 < len(remote) <= 100:
        p = await session.scalar(select(Payment).where(
            Payment.provider == "yookassa", Payment.shop_id == yookassa.shop(),
            Payment.provider_payment_id == remote, Payment.status == PAYMENT_PENDING).with_for_update())
        if p:
            await yookassa.sync(session, p)
            await session.commit()
    return {}


@router.post("/fake-provider/payments/{payment_id}", response_model=PaymentOut)
async def fake_result(
    payment_id: UUID, body: FakeResultIn, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> PaymentOut:
    """Тестовая страница оплаты сообщает результат — так же, как настоящий провайдер присылал бы уведомление."""
    if mode() != FakeProvider.name:
        raise ApiError(404, "not_found", "Не найдено")
    p = await _own_payment(session, payment_id, principal, lock=True)
    if p.provider != FakeProvider.name:
        raise ApiError(404, "payment_not_found", "Платёж не найден")
    if p.status != PAYMENT_PENDING:
        raise ApiError(409, "payment_finished", "Платёж уже завершён")
    if body.outcome == "cancel":
        await subscriptions.payment_failed(session, p, "Оплата отменена")
    elif body.card_last4 == FakeProvider.DECLINED_SUFFIX:
        await subscriptions.payment_failed(session, p, "Банк отклонил оплату")
    else:
        await subscriptions.payment_succeeded(session, p, f"fake_card_{body.card_last4}", f"Карта •• {body.card_last4}")
    await session.commit()
    return payment_out(p)


@internal.get("/settings", response_model=dict[str, int])
async def platform_settings(session: AsyncSession = Depends(db.session)) -> dict[str, int]:
    """Настройки платформы для сервисов с лимитами (кэшируются в testmatica_common.plans)."""
    return await subscriptions.platform_settings(session)


@internal.post("/plans", response_model=dict[str, str])
async def plans(body: PlansIn, session: AsyncSession = Depends(db.session)) -> dict[str, str]:
    """Тариф педагогов для проверки лимитов в других сервисах: free / basic."""
    active = await plus_plans(body, session)
    return {user: plan if plan == subscriptions.BASIC else subscriptions.FREE for user, plan in active.items()}


@internal.post("/plus", response_model=dict[str, str])
async def plus_plans(body: PlansIn, session: AsyncSession = Depends(db.session)) -> dict[str, str]:
    """Доступ к общим функциям Plus для обоих вариантов подписки."""
    if not body.user_ids:
        return {}
    subs = {s.user_id: s for s in (await session.execute(select(Subscription).where(Subscription.user_id.in_(body.user_ids)))).scalars()}
    now = datetime.now(UTC)
    return {str(u): subscriptions.plan_of(subs.get(u), now) for u in body.user_ids}
