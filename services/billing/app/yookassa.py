"""Оплата месяца с переходом на страницу ЮKassa. Данные карты остаются у провайдера."""

import logging
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.errors import ApiError

from . import subscriptions
from .config import settings
from .deps import db
from .models import PAYMENT_PENDING, Payment
from .providers import mode

log = logging.getLogger(__name__)


def shop() -> str | None:
    return f"{mode()}:{settings.yookassa_shop_id}" if mode() in ("test", "live") else None


def unavailable() -> ApiError:
    return ApiError(503, "provider_unavailable", "Не удалось подтвердить статус в ЮKassa. Повторите проверку позже.")


async def request(payment: Payment) -> dict:
    url = "https://api.yookassa.ru/v3/payments"
    auth = (settings.yookassa_shop_id, settings.yookassa_secret_key.get_secret_value())
    try:
        async with httpx.AsyncClient(auth=auth, timeout=8) as client:
            if payment.provider_payment_id:
                response = await client.get(f"{url}/{payment.provider_payment_id}")
            else:
                # После тайм-аута повторяем исходный запрос только в пределах срока идемпотентности.
                if payment.created_at < datetime.now(UTC) - timedelta(hours=23):
                    raise ApiError(409, "check_payment", "Обратитесь в поддержку для сверки платежа.")
                response = await client.post(url, headers={"Idempotence-Key": str(payment.id)}, json={
                    "amount": {"value": amount(payment), "currency": "RUB"},
                    "capture": True,
                    "description": payment.description,
                    "metadata": {"payment_id": str(payment.id)},
                    "confirmation": {"type": "redirect", "return_url":
                        f"{settings.web_base_url}/dashboard/subscription?payment={payment.id}"},
                })
            response.raise_for_status()
            return response.json()
    except (httpx.HTTPError, ValueError):
        raise unavailable() from None


def amount(payment: Payment) -> str:
    return f"{payment.amount_kop // 100}.{payment.amount_kop % 100:02d}"


async def sync(session: AsyncSession, payment: Payment) -> None:
    """Вызывается под блокировкой платежа. Уведомление лишь запускает сверку по API."""
    if payment.status != PAYMENT_PENDING or payment.provider != "yookassa" or not shop() or payment.shop_id != shop():
        return
    data = await request(payment)
    try:
        remote_id = str(UUID(data["id"]))
        valid = (
            remote_id == data["id"] and (not payment.provider_payment_id or remote_id == payment.provider_payment_id)
            and data["metadata"]["payment_id"] == str(payment.id)
            and data["amount"]["currency"] == "RUB" and data["amount"]["value"] == amount(payment)
            and data["test"] is (mode() == "test")
            and data["recipient"]["account_id"] == settings.yookassa_shop_id
        )
        status = data["status"]
        link = data.get("confirmation", {}).get("confirmation_url")
        if link and (urlsplit(link).scheme != "https" or not urlsplit(link).hostname or len(link) > 500):
            raise unavailable()
    except (KeyError, TypeError, AttributeError, ValueError):
        raise unavailable() from None
    if not valid:
        raise unavailable()
    payment.provider_payment_id = remote_id
    if status == "succeeded" and data.get("paid") is True:
        await subscriptions.payment_succeeded(session, payment, None, None)
    elif status == "canceled":
        await subscriptions.payment_failed(session, payment, "Платёж отменён в ЮKassa")
    elif status in ("pending", "waiting_for_capture"):
        payment.confirmation_url = link or payment.confirmation_url
    else:
        raise unavailable()


async def reconcile() -> None:
    """Восстанавливаем незавершённые запросы и пропущенные уведомления независимо от браузера."""
    if not shop():
        return
    async with db.sessionmaker() as session:
        ids = list(await session.scalars(select(Payment.id).where(
            Payment.provider == "yookassa", Payment.shop_id == shop(), Payment.status == PAYMENT_PENDING)))
    for pid in ids:
        try:
            async with db.sessionmaker() as session, session.begin():
                payment = await session.get(Payment, pid, with_for_update={"skip_locked": True})
                if payment:
                    await sync(session, payment)
        except ApiError:
            log.warning("Не удалось сверить платёж %s", pid)
