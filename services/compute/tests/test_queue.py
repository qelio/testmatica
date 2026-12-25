import asyncio
from hashlib import sha256
from secrets import token_urlsafe
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import select
from unittest.mock import AsyncMock

from app import queue
from app.deps import db, proctoring
from app.models import Batch, Unit, Sample
from conftest import bearer


async def register(client, user):
    secret = token_urlsafe(32)
    res = await client.post("/v1/devices", json={"name":"Mac","fingerprint":sha256(secret.encode()).hexdigest()}, headers=bearer(user))
    assert res.status_code == 200, res.text
    return res.json()["id"], {"X-Device-Key": secret}


async def setup(user, count=2, scope="personal"):
    async with db.sessionmaker() as s, s.begin():
        oid = uuid4()
        s.add(Batch(id=oid, owner=user, scope=scope, expires=queue.now()+timedelta(days=1)))
        await s.flush()
        for _ in range(count):
            s.add(Unit(batch=oid, attempt=uuid4(), task=uuid4(), frames=2))
    return oid


async def test_parallel(client):
    owner = uuid4()
    await setup(owner)
    devices = [await register(client,owner) for _ in range(6)]
    for _, h in devices:
        assert (await client.post("/v1/claim", headers=h)).json() is None

    claims = await asyncio.gather(*(client.post("/v1/claim?automatic=personal",headers=h) for _,h in devices))
    taken = [r.json()["unit"] for r in claims if r.json()]
    assert len(set(taken)) == len(taken) == 2


async def test_handover(client, monkeypatch):
    owner = uuid4()
    oid = await setup(owner,1)
    first, second = [await register(client,owner) for _ in range(2)]
    for _, h in (first,second):
        assert (await client.post(f"/v1/orders/{oid}/join", headers=h)).is_success
    h = first[1]
    lease = (await client.post("/v1/claim",headers=h)).json()
    path = "/v1/units/"+lease["unit"]+"/checkpoint"
    msg = dict(token=lease["token"],position=0,observation="{}")
    monkeypatch.setattr(proctoring, "post", AsyncMock(return_value={"category":"normal"}))
    assert (await client.post(path, headers=h,json=msg)).json()["position"] == 1
    assert (await client.post(path, headers=h,json=msg)).status_code == 409
    async with db.sessionmaker() as s, s.begin():
        u = await s.scalar(select(Unit))
        u.until = queue.now()-timedelta(minutes=1)
    new = (await client.post("/v1/claim",headers=second[1])).json()
    assert new["position"] == 1 and new["token"] != lease["token"]
    snapshot = (await client.get("/v1/activity", headers=bearer(owner))).json()
    assert len(snapshot["work"]) == 1 and snapshot["work"][0]["device"] == second[0]
    assert snapshot["work"][0]["checked"] == 1
    assert len(snapshot["decisions"]) == 2
    msg["position"] = 1
    assert (await client.post(path, headers=h,json=msg)).status_code == 409
    msg["token"] = new["token"]
    assert (await client.post(path, headers=second[1],json=msg)).json()["done"]
    async with db.sessionmaker() as s:
        assert list(await s.scalars(select(Sample.result))) == [None,None]
    res = await client.get("/v1/admin",headers=bearer(owner,["admin"]))
    assert len(res.json()["history"]) == 2
    data = (await client.get("/v1/activity", headers=bearer(owner))).json()
    assert not data["work"] and data["orders"][0]["checked"] == 2
    assert sorted(row["count"] for row in data["history"]) == [1, 1]
    other = (await client.get("/v1/activity", headers=bearer(uuid4()))).json()
    assert not any(other[k] for k in ("orders", "devices", "work", "history", "decisions"))


async def test_access(client):
    owner, other = uuid4(), uuid4()
    await setup(owner)
    oid = await setup(owner,1,"network")
    uid,h = await register(client,other)
    assert (await client.get("/v1/admin",headers=bearer(other))).status_code == 403
    assert (await client.get("/v1/orders",headers=h)).json() == []
    path = "/v1/devices/"+uid
    assert (await client.post(path,headers=bearer(other),json={"action":"grant"})).status_code == 403
    admin = bearer(owner,["admin"])
    assert (await client.post(path,headers=admin,json={"action":"grant"})).is_success
    assert len((await client.get("/v1/orders",headers=h)).json()) == 1

    assert (await client.post(f"/v1/orders/{oid}/leave",headers=h)).is_success
    assert (await client.post("/v1/claim?automatic=all",headers=h)).json() is None
    await client.post(path,headers=admin,json={"action":"revoke"})
    assert (await client.post("/v1/claim",headers=h)).status_code == 403


async def test_auto_is_local_only(client):
    owner = uuid4()
    await setup(owner, 1, "network")
    uid,h = await register(client,owner)
    path = "/v1/devices/"+uid
    admin = bearer(uuid4(),["admin"])
    await client.post(path, headers=admin, json={"action":"grant"})
    for actor in (admin, bearer(owner)):
        for mode in ("manual", "auto"):
            assert (await client.post(path,headers=actor,json={"action":mode})).status_code == 422
        assert (await client.post("/v1/claim?automatic=all", headers=actor)).status_code == 403
    await client.post("/v1/heartbeat",headers=h,json=dict(chip="M4",ram=16,version="1",auto=True))
    assert (await client.get("/v1/admin",headers=admin)).json()["devices"][0]["auto"]
    for path in ("/v1/claim","/v1/claim?automatic=personal"):
        assert (await client.post(path,headers=h)).json() is None
    assert (await client.post("/v1/claim?automatic=all",headers=h)).json()["unit"]


async def test_batch_is_idempotent_and_private(client):
    from testmatica_common.testing import make_envelope

    owner, oid, aid = uuid4(), uuid4(), uuid4()
    body = dict(order_id=str(oid), owner=str(owner), scope="personal",
                expires=(queue.now()+timedelta(days=1)).isoformat(),
                units=[dict(attempt=str(aid),task=str(uuid4()),frames=7) for _ in range(3)])
    for _ in range(2):
        async with db.sessionmaker() as s, s.begin():
            await queue.enqueue(make_envelope("compute.batch.enqueue", body, producer="proctoring"),s)
    _,h = await register(client,owner)
    stranger,key = await register(client,uuid4())
    await client.post("/v1/devices/"+stranger,headers=bearer(uuid4(),["admin"]),json={"action":"grant"})
    assert (await client.post("/v1/claim?automatic=all", headers=key)).json() is None
    offers = (await client.get("/v1/orders",headers=h)).json()
    assert len(offers)==1 and offers[0]["remaining"]==21
    lease = (await client.post("/v1/claim?automatic=personal",headers=h)).json()
    assert (await client.post("/v1/units/"+lease["unit"]+"/renew",
                             headers=key,json={"token":lease["token"]})).status_code==409
    async with db.sessionmaker() as s, s.begin():
        await queue.close(make_envelope("proctoring.order.canceled",dict(order_id=str(oid)),producer="proctoring"),s)
    assert (await client.get("/v1/orders",headers=h)).json()==[]
    assert (await client.post("/v1/units/"+lease["unit"]+"/frame",
                             headers=h,json={"token":lease["token"]})).status_code==409


async def test_revoke_during_read(client,monkeypatch):
    owner = uuid4()
    await setup(owner,1)
    uid,h = await register(client,owner)
    lease = (await client.post("/v1/claim?automatic=personal", headers=h)).json()

    async def delayed(*args, **kwargs):
        result = await client.post("/v1/devices/"+uid,headers=bearer(owner),json={"action":"revoke"})
        assert result.is_success
        return {"frame":"private"}

    monkeypatch.setattr(proctoring,"post",delayed)
    r = await client.post("/v1/units/"+lease["unit"]+"/frame",headers=h,json={"token":lease["token"]})
    assert r.status_code==409 and "private" not in r.text


async def test_production_owner_only(client,monkeypatch):
    from app.config import settings
    owner = uuid4()
    monkeypatch.setattr(settings, "environment", "prod")
    monkeypatch.setattr(settings, "ai_pilot_teacher_id",str(owner))
    body = dict(name="Mac",fingerprint="a"*64)
    assert (await client.post("/v1/devices", headers=bearer(owner),json=body)).status_code==403
    monkeypatch.setattr(settings, "proctoring_mode","compute")
    assert (await client.post("/v1/devices", headers=bearer(uuid4(),["admin"]),json=body)).status_code==403
    uid,h = await register(client,owner)
    other = bearer(uuid4(), ["admin"])
    assert (await client.get("/v1/admin", headers=other)).status_code == 403
    assert (await client.get("/v1/devices", headers=other)).status_code == 403
    assert (await client.post("/v1/devices/"+uid, headers=other, json={"action":"revoke"})).status_code == 403
    assert (await client.get("/v1/admin", headers=bearer(owner, ["admin"]))).status_code == 200
    assert (await client.get("/v1/devices", headers=bearer(owner))).status_code == 200
    assert (await client.post("/v1/devices/"+uid,headers=bearer(owner,["admin"]),json={"action":"grant"})).status_code==403
    await setup(owner,1,"network")
    assert (await client.post("/v1/claim?automatic=all",headers=h)).json() is None
    own = await setup(owner,1)
    assert (await client.post("/v1/claim?automatic=personal",headers=h)).json()["order"]==str(own)
    monkeypatch.setattr(settings,"ai_pilot_teacher_id","")
    assert (await client.get("/v1/orders",headers=h)).status_code==403
