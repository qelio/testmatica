import base64
from uuid import uuid4

from testmatica_common.testing import make_envelope

from app import receipts
from app.deps import db

from .conftest import bearer, outbox


async def test_receipt(client):
    teacher, admin = bearer(uuid4()), bearer(uuid4(), ("admin",))
    order = {"accept_offer": True, "receipt_email": "other@example.com"}
    payment = (await client.post("/subscription/checkout", headers=teacher, json=order)).json()["id"]
    url = f"/admin/payments/{payment}/receipt"
    body = {"content": base64.b64encode(b"%PDF-1.7\n%%EOF").decode(), "email": "teacher@example.com"}
    assert (await client.post(url, headers=admin, json=body)).status_code == 409
    await client.post(f"/fake-provider/payments/{payment}", headers=teacher, json={"outcome": "success"})
    assert (await client.post(url, headers=teacher, json=body)).status_code == 403
    assert (await client.post(url, headers=admin, json={**body, "content": "AAAA"})).status_code == 422
    assert (await client.post(url, headers=admin, json={**body, "email": "other@example.com"})).status_code == 409
    assert (await client.post(url, headers=admin, json=body)).status_code == 202
    assert (await client.post(url, headers=admin, json=body)).status_code == 409
    cmd, = await outbox("notification.email")
    assert cmd["data"]["to"] == body["email"]
    result = make_envelope("billing.receipt.result", {"payment_id": payment, "command_id": cmd["event_id"], "sent": True})
    async with db.engine.begin() as conn:
        from sqlalchemy.ext.asyncio import AsyncSession
        async with AsyncSession(conn) as session:
            await receipts.on_result(result, session)
            await session.commit()
    row, = (await client.get("/admin/payments?email=teacher", headers=admin)).json()
    assert row["receipt_state"] == "sent" and row["receipt_sent_at"]


async def test_no_profile_email(client, monkeypatch):
    async def address(user_id, email=None):
        return email
    monkeypatch.setattr(receipts, "address", address)
    teacher = bearer(uuid4())
    body = {"accept_offer": True}
    assert (await client.post("/subscription/checkout", headers=teacher, json=body)).status_code == 422
    body["receipt_email"] = "buyer@example.com"
    assert (await client.post("/subscription/checkout", headers=teacher, json=body)).status_code == 201
    assert (await client.get("/subscription", headers=teacher)).json()["receipt_email"] == body["receipt_email"]
