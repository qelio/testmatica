"""Локальная имитация разовой оплаты. Не затрагивает подписки и реальные платежи."""

from testmatica_common.messaging import Envelope

from .deps import outbox
from .providers import mode


async def test_payment(envelope: Envelope, session):
    if envelope.producer != "proctoring" or envelope.type != "billing.proctoring.simulate":
        return
    d = envelope.data
    success = mode() == "fake" and d["success"] is True
    payload = {key: d[key] for key in ("order_id", "payment_id", "user_id", "amount_kop")}
    await outbox.event(session, "billing.payment.succeeded" if success else "billing.payment.failed",
                       dict(**payload, purpose="proctoring", provider="fake", recurring=False))
