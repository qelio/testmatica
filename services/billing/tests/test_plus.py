from uuid import uuid4

from app.api import subscription
from app import subscriptions

from .conftest import INTERNAL, bearer, sql


async def test_student_plus(client):
    user = uuid4()
    auth = bearer(user, ("student",))
    state = (await client.get("/subscription", headers=auth)).json()
    assert state["product"] == "ТестМатика Plus" and state["price_rub"] == 149
    assert not state["plus_active"] and not state["teacher_benefits"]
    order = {"accept_offer": True, "auto_renew": True, "price_rub": 1, "plan": "basic"}
    pay = (await client.post("/subscription/checkout", headers=auth, json=order)).json()
    assert pay["amount_rub"] == 149 and "ТестМатика Plus" in pay["description"]
    assert (await client.post("/subscription/checkout", headers=auth, json=order)).json()["id"] == pay["id"]
    await client.post(f"/fake-provider/payments/{pay['id']}", headers=auth, json={"outcome": "success"})
    state = (await client.get("/subscription", headers=auth)).json()
    assert state["plan"] == "student" and state["plus_active"] and not state["teacher_benefits"]

    ids = {"user_ids": [str(user)]}
    assert (await client.post("/internal/plus", json=ids)).status_code == 403
    assert (await client.post("/internal/plus", headers=INTERNAL, json=ids)).json() == {str(user): "student"}
    assert (await client.post("/internal/plans", headers=INTERNAL, json=ids)).json() == {str(user): "free"}
    assert (await client.post("/subscription/checkout", headers=bearer(user), json=order)).status_code == 409

    await sql("UPDATE subscriptions SET period_end = now() + interval '1 hour'")
    await subscriptions.tick()
    payments = (await client.get("/payments", headers=auth)).json()
    assert payments[0]["recurring"] and payments[0]["amount_rub"] == 149
    await sql("UPDATE subscriptions SET period_end = now() - interval '1 minute'")
    assert not (await client.get("/subscription", headers=auth)).json()["plus_active"]
    assert (await client.post("/internal/plus", headers=INTERNAL, json=ids)).json() == {str(user): "free"}


async def test_plus_teacher_and_student_roles(client):
    user = uuid4()
    auth = bearer(user, ("student", "teacher"))
    order = {"accept_offer": True, "plan": "student", "price_rub": 149}
    pay = (await client.post("/subscription/checkout", headers=auth, json=order)).json()
    assert pay["amount_rub"] == 390
    await client.post(f"/fake-provider/payments/{pay['id']}", headers=auth, json={"outcome": "success"})
    state = (await client.get("/subscription", headers=auth)).json()
    assert state["plan"] == "basic" and state["plus_active"] and state["teacher_benefits"]
    assert (await client.get("/subscription", headers=bearer(uuid4(), ("moderator",)))).status_code == 403


async def test_live_student_offer(client, monkeypatch):
    # Проверяем только показ предложения. Запрос к платёжному провайдеру не нужен.
    monkeypatch.setattr(subscription, "mode", lambda: "live")
    auth = bearer(uuid4(), ("student",))
    state = (await client.get("/subscription", headers=auth)).json()
    assert state["payment_mode"] == "live" and state["offer_plan"] == "student"
    assert state["price_rub"] == 149
    assert (await client.get("/payments", headers=auth)).json() == []


async def test_student_grant(client):
    user = uuid4()
    admin = bearer(uuid4(), ("admin",))
    url = f"/admin/subscriptions/{user}/grant"
    data = {"plan": "student", "days": 7, "reason": "Компенсация"}
    assert (await client.post(url, headers=admin, json=data)).status_code == 200
    state = (await client.get("/subscription", headers=bearer(user, ("student",)))).json()
    assert state["plan"] == "student" and not state["teacher_benefits"]
    assert (await client.post(url, headers=admin, json=data | {"plan": "basic"})).status_code == 409
