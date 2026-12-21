import json
from uuid import uuid4

import httpx
import pytest

from app import yookassa
from app.config import settings

from .conftest import bearer, outbox


@pytest.fixture
def gateway(monkeypatch):
    monkeypatch.setattr(settings, "payment_provider", "yookassa")
    monkeypatch.setattr(settings, "yookassa_shop_id", "123")
    from pydantic import SecretStr
    monkeypatch.setattr(settings, "yookassa_secret_key", SecretStr("test_mock"))
    state = {"id": str(uuid4()), "test": True, "status": "pending", "paid": False,
             "recipient": {"account_id": "123"}, "confirmation": {"confirmation_url": "https://yookassa.ru/mock"}}
    keys = []

    async def send(client, request, **kwargs):
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["capture"] and "save_payment_method" not in body
            keys.append(request.headers["Idempotence-Key"])
            assert body["confirmation"]["return_url"].endswith("?payment=" + keys[0])
            state.update(amount=body["amount"], metadata=body["metadata"])
            if state.pop("timeout", False):
                raise httpx.ReadTimeout("тайм-аут")
        else:
            assert request.url.path == "/v3/payments/" + state["id"]
        return httpx.Response(200, json=state, request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
    return state, keys


async def test_payment(client, gateway):
    state, keys = gateway
    auth = bearer(uuid4())
    async def checkout():
        return await client.post("/subscription/checkout", json={"accept_offer": True}, headers=auth)
    state["timeout"] = True
    assert (await checkout()).status_code == 503
    pay = (await checkout()).json()
    assert keys == [pay["id"]] * 2
    assert (await checkout()).json()["id"] == pay["id"]
    assert len(keys) == 2
    url = "/payments/" + pay["id"]
    assert (await client.get(url, headers=bearer(uuid4()))).status_code == 404
    event = {"event": "payment.succeeded", "object": {"id": state["id"], "paid": True}}
    assert (await client.post("/yookassa/notifications", json=event)).status_code == 200
    assert (await client.get("/subscription", headers=auth)).json()["plan"] == "free"
    state.update(status="succeeded", paid=True)
    for field, value in [("test", False), ("amount", {"currency": "RUB", "value": "0.01"}),
                         ("metadata", {}), ("paid", False), ("recipient", {"account_id": "999"})]:
        old = state[field]
        state[field] = value
        assert (await client.get(url, headers=auth)).status_code == 503
        state[field] = old
    assert not await outbox("billing.payment.succeeded")
    for _ in range(2):
        assert (await client.post("/yookassa/notifications", json=event)).status_code == 200
    assert (await client.get(url, headers=auth)).json()["status"] == "succeeded"
    assert len(await outbox("billing.payment.succeeded")) == 1
    sub = (await client.get("/subscription", headers=auth)).json()
    assert sub["plan"] == "basic" and not sub["auto_renew"]


async def test_cancellation(client, gateway, monkeypatch):
    state, keys = gateway
    auth = bearer(uuid4())
    url = "/subscription/checkout"
    assert (await client.post(url, json={"accept_offer": True, "auto_renew": True}, headers=auth)).status_code == 409
    assert (await client.post(url, json={"accept_offer": True}, headers=auth)).status_code == 201
    state.update(status="canceled")
    await yookassa.reconcile()
    assert len(await outbox("billing.payment.failed")) == 1
    monkeypatch.setattr(settings, "web_base_url", "https://testmatica.ru")
    assert (await client.post(url, json={"accept_offer": True}, headers=auth)).status_code == 503


async def test_student_plus_amount(client, gateway):
    state, _ = gateway
    auth = bearer(uuid4(), ("student",))
    request = await client.post("/subscription/checkout", headers=auth, json={"accept_offer": True})
    assert request.status_code == 201
    assert state["amount"] == {"value": "149.00", "currency": "RUB"}
    state.update(status="succeeded", paid=True)
    await client.get("/payments/" + request.json()["id"], headers=auth)
    assert (await client.get("/subscription", headers=auth)).json()["plan"] == "student"
