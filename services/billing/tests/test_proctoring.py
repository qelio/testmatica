from uuid import uuid4

from sqlalchemy import select
from testmatica_common.testing import make_envelope

from app import proctoring
from app.config import settings
from app.deps import db
from app.models import Payment, Subscription
from .conftest import outbox


async def test_simulated_payment_never_renews_plus(monkeypatch):
    payload = dict(user_id=str(uuid4()), order_id=str(uuid4()), payment_id=str(uuid4()), amount_kop=18900, success=True)
    env = make_envelope("billing.proctoring.simulate", payload, producer="proctoring")
    async with db.sessionmaker() as s, s.begin():
        await proctoring.test_payment(env, s)
        assert not await s.scalar(select(Payment))
        assert not await s.scalar(select(Subscription))
    event, = await outbox("billing.payment.succeeded")
    assert event["data"]["purpose"] == "proctoring" and event["data"]["order_id"] == payload["order_id"]
    monkeypatch.setattr(settings, "environment", "prod")
    async with db.sessionmaker() as s, s.begin():
        await proctoring.test_payment(env, s)
    assert len(await outbox("billing.payment.succeeded")) == 1
    assert len(await outbox("billing.payment.failed")) == 1
