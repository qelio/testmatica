import asyncio
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import select

from app import catalog, deps, orders
from app.config import settings
from app.models import Estimate, Job, Order
from .conftest import apply, bearer, outbox


@pytest.fixture
def case(monkeypatch):
    uid, aid, sid, cid = [str(uuid4()) for _ in range(4)]
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", uid)
    now = datetime.now(UTC)
    attempts = [dict(student_id=sid, attempt_id=str(uuid4()), consent_id=cid, started_at=now.isoformat(),
                     numbers=[17, 18], number=n, has_alerts=n == 2) for n in (1, 2)]
    parts = [dict(id=str(uuid4()), attempt_id=a["attempt_id"], student_id=sid, duration_s=2700,
                  size=1000, status="ready", expires_at=(now + timedelta(days=14)).isoformat()) for a in attempts]
    state = dict(user=uid, assignment=aid, parts=parts, attempts=attempts, plans={uid: "basic"}, consents={cid: sid})

    def handle(req):
        data = json.loads(req.content)
        if req.url.path == "/internal/plans":
            return httpx.Response(200, json=state["plans"])
        if req.url.path == "/internal/ai-consents/active":
            return httpx.Response(200, json=state["consents"])
        if data["teacher_id"] != uid or data["assignment_id"] != aid:
            return httpx.Response(404, json={"error": {"code": "missing", "message": "Нет доступа"}})
        if req.url.path == "/internal/proctoring/eligible-attempts":
            return httpx.Response(200, json=attempts)
        assert req.url.path == "/internal/proctoring/recordings"
        return httpx.Response(200, json=parts)

    for client in (deps.assessment, deps.video, deps.identity, deps.billing):
        monkeypatch.setattr(client, "transport", httpx.MockTransport(handle))
    return state


async def quote(client, case):
    resp = await client.post("/estimates", headers=bearer(case["user"]), json={
        "assignment_id": case["assignment"], "attempt_ids": [a["attempt_id"] for a in case["attempts"]]})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def create(client, case):
    q = await quote(client, case)
    r = await client.post("/orders", json={"estimate_id": q["estimate_id"], "idempotency_key": str(uuid4())},
                          headers=bearer(case["user"]))
    assert r.status_code == 200, r.text
    return r.json()


async def test_order_and_duplicates(client, case):
    q = await quote(client, case)
    assert (q["students_count"], q["attempts_count"], q["recording_seconds"], q["amount_kop"]) == (1, 2, 5400, 18900)
    headers = bearer(case["user"])
    payload = dict(estimate_id=q["estimate_id"], idempotency_key=str(uuid4()))
    first, second = await asyncio.gather(*(client.post("/orders", json=payload, headers=headers) for _ in range(2)))
    assert first.status_code == 200 and first.json() == second.json()
    assert len(await outbox("proctoring.order.created")) == 1
    path = "/orders/" + first.json()["order_id"]
    assert (await client.get(path, headers=bearer(uuid4(), ("teacher", "admin")))).status_code == 403
    assert (await client.get(path, headers=bearer(uuid4(), ("admin",)))).status_code == 403
    for _ in range(2):
        r = await client.post(path + "/test-payment", headers=headers, json={"success": True})
        assert r.json()["status"] == "paying"
    commands = await outbox("billing.proctoring")
    assert len(commands) == 1
    data = commands[0]["data"] | dict(purpose="proctoring", provider="fake")
    for field in ("payment_id", "amount_kop", "user_id", "purpose", "provider"):
        await apply(orders.payment, "billing.payment.succeeded", **(data | {field: "wrong"}))
    assert not await outbox("proctoring.prepare")
    for _ in range(2):
        await apply(orders.payment, "billing.payment.succeeded", **data)
    assert len(await outbox("proctoring.prepare")) == 1
    for _ in range(2):
        await apply(orders.prepare, "proctoring.prepare", order_id=data["order_id"])
    assert (await client.get(path, headers=headers)).json()["status"] == "queued"
    async with deps.db.sessionmaker() as s:
        assert len(list(await s.scalars(select(Job)))) == 2
    await apply(orders.invalidate, "identity.consent.revoked", consent_id=case["attempts"][0]["consent_id"],
                kind="ai_proctoring")
    assert (await client.get(path, headers=headers)).json()["status"] == "canceled"
    async with deps.db.sessionmaker() as s:
        assert not await s.scalar(select(Job))


async def test_access_and_recordings(client, case):
    path = f"/assignments/{case['assignment']}/eligibility"
    headers = bearer(case["user"])
    assert (await client.get(path, headers=bearer(uuid4()))).status_code == 403
    other = uuid4()
    case["plans"][str(other)] = "basic"
    assert (await client.get(path, headers=bearer(other))).status_code == 403
    rows = (await client.get(path, headers=headers)).json()
    assert len(rows) == 2 and "consent_id" not in rows[0] and "recordings" not in rows[0]
    case["parts"][0]["expires_at"] = datetime.now(UTC).isoformat()
    case["parts"].append(case["parts"][1] | {"status": "recording"})
    assert not (await client.get(path, headers=headers)).json()
    case["parts"].pop()
    assert len((await client.get(path, headers=headers)).json()) == 1
    case["consents"].clear()
    assert not (await client.get(path, headers=headers)).json()


async def test_recheck_before_payment(client, case):
    order = await create(client, case)
    case["consents"].clear()
    result = await client.post("/orders/" + order["order_id"] + "/test-payment",
                               headers=bearer(case["user"]), json={"success": True})
    assert result.status_code == 409 and not await outbox("billing.proctoring")


async def test_expiry_and_failure(client, case):
    order = await create(client, case)
    async with deps.db.sessionmaker() as s, s.begin():
        (await s.get(Order, UUID(order["order_id"]))).expires_at = datetime.now(UTC)
    await orders.expire()
    order = await create(client, case)
    path = "/orders/" + order["order_id"]
    headers = bearer(case["user"])
    await client.post(path + "/test-payment", headers=headers, json={"success": False})
    data = (await outbox("billing.proctoring"))[0]["data"]
    await apply(orders.payment, "billing.payment.failed", **data, provider="fake", purpose="proctoring")
    assert (await client.get(path, headers=headers)).json()["status"] == "failed"
    assert not await outbox("proctoring.prepare")
    await create(client, case)


async def test_racing_reservations(client, case):
    quotes = [await quote(client, case), await quote(client, case)]
    results = await asyncio.gather(*(client.post("/orders", headers=bearer(case["user"]),
        json=dict(estimate_id=q["estimate_id"], idempotency_key=str(uuid4()))) for q in quotes))
    assert sorted(r.status_code for r in results) == [200, 409]


async def test_admin_and_price_lock(client, case, monkeypatch):
    admin = bearer(case["user"], ("admin",))
    assert (await client.get("/admin/rules", headers=bearer(case["user"]))).status_code == 403
    rules = (await client.get("/admin/rules", headers=admin)).json()["profiles"]
    assert len(rules) == 27 and "табличный" in rules[21]["instruction"]
    q = await quote(client, case)
    rule = dict(number=22, version=1, instruction="Только таблицы")
    assert (await client.patch("/admin/rules", json=rule, headers=admin)).json()["version"] == 2
    assert (await client.patch("/admin/rules", json=rule, headers=admin)).status_code == 409
    price = (await client.get("/admin/pricing", headers=admin)).json()
    price["parameters"]["minimum_kop"] = 25000
    assert (await client.patch("/admin/pricing", json=price, headers=admin)).json()["version"] == 2
    assert (await quote(client, case))["amount_kop"] == 25000
    async with deps.db.sessionmaker() as s:
        old = await s.get(Estimate, UUID(q["estimate_id"]))
        assert old.rules["22"] == 1 and old.totals["amount_kop"] == 18900
    monkeypatch.setattr(settings, "environment", "prod")
    assert (await client.post("/orders", headers=bearer(case["user"]),
        json=dict(estimate_id=q["estimate_id"], idempotency_key=str(uuid4())))).status_code == 503


def test_pricing():
    tariff = catalog.Pricing()
    for count, amount in [(1, 18900), (25, 18900), (40, 36960)]:
        assert tariff.calculate([dict(student_id="1", duration_s=2700)] * count)["amount_kop"] == amount


@pytest.mark.parametrize("event", ["assessment.assignment.deleted", "assessment.assignment.students_removed"])
async def test_removal_cancels_pending_order(client, case, event):
    order = await create(client, case)
    await apply(orders.invalidate, event, assignment_id=case["assignment"],
                student_ids=[case["attempts"][0]["student_id"]])
    status = (await client.get("/orders/" + order["order_id"], headers=bearer(case["user"]))).json()
    assert status["status"] == "canceled"
    async with deps.db.sessionmaker() as s:
        assert (await s.scalar(select(Estimate))).items == []
    assert not await outbox("billing.proctoring")


async def test_changed_files_and_expired_quote(client, case):
    headers = bearer(case["user"])
    q = await quote(client, case)
    request = dict(estimate_id=q["estimate_id"], idempotency_key=str(uuid4()))
    case["parts"].append(case["parts"][0] | {"id": str(uuid4())})
    assert (await client.post("/orders", json=request, headers=headers)).status_code == 409
    case["parts"].pop()
    async with deps.db.sessionmaker() as s, s.begin():
        (await s.get(Estimate, UUID(q["estimate_id"]))).expires_at = datetime.now(UTC)
    assert (await client.post("/orders", json=request, headers=headers)).status_code == 409
    assert not await outbox("proctoring.order.created")


async def queued(client, case):
    order = await create(client, case)
    oid = order["order_id"]
    await client.post(f"/orders/{oid}/test-payment", json={"success": True}, headers=bearer(case["user"]))
    data = (await outbox("billing.proctoring"))[0]["data"]
    await apply(orders.payment, "billing.payment.succeeded", **data, purpose="proctoring", provider="fake")
    await apply(orders.prepare, "proctoring.prepare", order_id=oid)
    return oid


async def test_worker_access_and_cancellation(client, case, monkeypatch):
    from app import worker

    oid = await queued(client, case)
    first, second = await asyncio.gather(worker.claim(), worker.claim())
    assert first[1] != second[1]
    assert not await worker.claim()
    fid = str(uuid4())
    manifest = dict(expires_at=first[3]["item"]["expires_at"], tasks={"a": {"frames": [{"media_id": fid}]}})
    await worker.finish(*first[:3], manifest)
    await worker.finish(*first[:3], manifest)
    assert len(await outbox("proctoring.attempt.prepared")) == 1
    url = f"/orders/{oid}/attempts/{first[1]}"
    teacher = bearer(case["user"])
    assert (await client.get(f"/orders/{oid}", headers=teacher)).json()["prepared"] == 1
    assert (await client.get(url + "/preparation", headers=teacher)).json() == manifest
    assert (await client.get(url + "/frames/" + fid, headers=bearer(uuid4(), ("teacher", "admin")))).status_code == 403
    assert (await client.get(url + "/frames/" + str(uuid4()), headers=teacher)).status_code == 404
    monkeypatch.setattr(deps.media, "transport", httpx.MockTransport(lambda req: httpx.Response(200, json={"jpeg": "/9j/2Q=="})))
    img = await client.get(url + "/frames/" + fid, headers=teacher)
    assert img.content == b"\xff\xd8\xff\xd9" and "no-store" in img.headers["cache-control"]
    case["consents"].clear()
    assert (await client.get(url + "/frames/" + fid, headers=teacher)).status_code == 404
    await apply(orders.invalidate, "identity.consent.revoked", consent_id=case["attempts"][0]["consent_id"],
                kind="ai_proctoring")
    await worker.finish(*second[:3], manifest)
    assert len(await outbox("proctoring.attempt.prepared")) == 1
    assert {m["data"]["run_id"] for m in await outbox("media.frames")} == {str(first[2]), str(second[2])}


async def test_worker_lease_and_retries(client, case):
    from app import worker

    case["attempts"].pop()
    oid = await queued(client, case)
    first = await worker.claim()
    async with deps.db.sessionmaker() as s, s.begin():
        (await s.get(Job, first[:2])).available_at = datetime.now(UTC)
    second = await worker.claim()
    assert first[2] != second[2]
    await worker.finish(*first[:3], {"stale": True})
    assert not await outbox("proctoring.attempt.prepared")
    await worker.finish(*second[:3])
    assert not await worker.claim()
    async with deps.db.sessionmaker() as s, s.begin():
        (await s.get(Job, first[:2])).available_at = datetime.now(UTC)
    third = await worker.claim()
    await worker.finish(*third[:3])
    assert (await client.get(f"/orders/{oid}", headers=bearer(case["user"]))).json()["status"] == "failed"
    assert len(await outbox("media.frames")) == 3


async def test_resume_publish_feedback_and_expiry(client, case, monkeypatch):
    from app import analyzer, worker
    from app.models import TaskReport

    monkeypatch.setattr(settings, "proctoring_mode", "demo")
    case["attempts"].pop()
    oid = await queued(client, case)
    work = await worker.claim()
    aid = str(work[1])
    ids = [str(uuid4()), str(uuid4())]
    manifest = dict(tasks={tid: dict(number=n, duration_ms=10000, rule_version=1, frames=[])
                           for n, tid in enumerate(ids, 17)}, parts=[], expires_at=case["parts"][0]["expires_at"])
    await worker.finish(*work[:3], manifest)
    headers = bearer(case["user"])
    other = bearer(uuid4(), ("teacher", "admin"))
    url = f"/attempts/{aid}/report"
    now = datetime.now(UTC)
    timeline = dict(started_at=now.isoformat(), submitted_at=(now + timedelta(seconds=20)).isoformat(),
                    events=[], intervals=[], tasks={tid: {"statement": "Задача"} for tid in ids})

    def handle(req):
        if req.url.path.endswith("report-access"):
            return httpx.Response(200, json=[case["attempts"][0]["student_id"]])
        assert req.url.path.endswith("/timeline")
        return httpx.Response(200, json=timeline)

    monkeypatch.setattr(deps.assessment, "transport", httpx.MockTransport(handle))
    assert await analyzer.once()
    assert (await client.get(url, headers=headers)).status_code == 404
    lost = await analyzer.claim()
    assert not await analyzer.claim()
    async with deps.db.sessionmaker() as s, s.begin():
        assert str((await s.scalar(select(TaskReport))).task_id) != lost["tid"]
        (await s.get(Job, work[:2])).available_at = now
    assert await analyzer.once()
    await analyzer.save(lost, ("high", {}))
    assert len(await outbox("proctoring.order.completed")) == 1
    assert (await client.get(url, headers=other)).status_code == 403
    report = (await client.get(url, headers=headers)).json()
    assert report["repeated_pauses"] is None
    assert all(t["analysis_version"] == 3 and not t["behavior"]["answer_only"] for t in report["tasks"])
    assert report["demo"] and report["risk"] == "insufficient" and len(report["tasks"]) == 2
    assert (await client.get(f"/orders/{oid}", headers=headers)).json()["checked"] == 1
    base = f"/assignments/{case['assignment']}"
    history = (await client.get(base + "/orders", headers=headers)).json()
    assert history["test_mode"] and history["orders"][0]["checked"] == 1
    assert (await client.get(base + "/orders", headers=other)).status_code == 403
    assert (await client.get(f"/assignments/{uuid4()}/orders", headers=headers)).json()["orders"] == []
    metrics = (await client.get(base + "/reports", headers=headers)).json()[0]["metrics"]
    assert [x["id"] for x in metrics["grid"]] == [t["id"] for t in report["tasks"]]
    assert metrics["tasks"] == 2 and metrics["reviewed"] == 0
    assert all(len(t["reel"]) == t["frame_count"] for t in report["tasks"])
    path = "/task-reports/" + report["tasks"][0]["id"] + "/feedback"
    payload = dict(verdict="false_positive", comment="Комментарий")
    assert (await client.put(path, headers=other, json=payload)).status_code == 403
    for _ in range(2):
        assert (await client.put(path, headers=headers, json=payload)).status_code == 200
    events = await outbox("proctoring.feedback.created")
    assert len(events) == 1 and "comment" not in events[0]["data"]
    async with deps.db.sessionmaker() as s, s.begin():
        (await s.get(Job, work[:2])).manifest = dict(expires_at=now.isoformat())
    await orders.expire()
    task = (await client.get(url, headers=headers)).json()["tasks"][0]
    assert task["reel"] == task["evidence"] == []
    assert not task["evidence_available"] and task["feedback"] == "false_positive"
    case["consents"].clear()
    assert (await client.get(url, headers=headers)).status_code == 404
    async with deps.db.sessionmaker() as s, s.begin():
        (await s.get(Order, UUID(oid))).expires_at = now
    await orders.expire()
    async with deps.db.sessionmaker() as s:
        assert not await s.scalar(select(TaskReport))


async def test_class_publication_and_individual_revocation(client, case, monkeypatch):
    from app import analyzer, worker
    from app.models import TaskReport

    monkeypatch.setattr(settings, "proctoring_mode", "demo")
    other = case["attempts"][1]
    other["student_id"], other["consent_id"] = str(uuid4()), str(uuid4())
    case["parts"][1]["student_id"] = other["student_id"]
    case["consents"][other["consent_id"]] = other["student_id"]
    oid = await queued(client, case)
    for _ in range(2):
        work = await worker.claim()
        await worker.finish(*work[:3], dict(tasks={str(uuid4()): dict(number=17, rule_version=1)},
                                           expires_at=case["parts"][0]["expires_at"]))
    monkeypatch.setattr(deps.assessment, "transport", httpx.MockTransport(
        lambda req: httpx.Response(200, json=[a["student_id"] for a in case["attempts"]])))
    headers = bearer(case["user"])
    path = f"/assignments/{case['assignment']}/reports"
    for i in range(2):
        work = await analyzer.claim()
        await analyzer.save(work, ("insufficient", {"evidence_expires_at": case["parts"][0]["expires_at"]}))
        rows = (await client.get(path, headers=headers)).json()
        assert len(rows) == (0 if i == 0 else 2)
    assert (await client.get(path, headers=bearer(uuid4()))).status_code == 403
    await apply(orders.invalidate, "identity.consent.revoked", consent_id=other["consent_id"], kind="ai_proctoring")
    rows = (await client.get(path, headers=headers)).json()
    assert [r["attempt_id"] for r in rows] == [case["attempts"][0]["attempt_id"]]
    async with deps.db.sessionmaker() as s:
        assert len(list(await s.scalars(select(TaskReport)))) == 1
        assert (await s.get(Order, UUID(oid))).status == "completed"


async def test_pilot_closed_even_for_admin(client, case, monkeypatch):
    for owner in ("", "invalid", str(uuid4())):
        monkeypatch.setattr(settings, "ai_pilot_teacher_id", owner)
        headers = bearer(case["user"], ("admin", "teacher"))
        for path in ("/admin/rules", "/admin/pricing", "/orders/" + str(uuid4())):
            r = await client.get(path, headers=headers)
            assert r.status_code == 403 and r.json()["error"]["code"] == "pilot_closed"


@pytest.mark.parametrize("approve", [True, False])
async def test_mac_decision(client, case, monkeypatch, approve):
    from app import analyzer, mac, worker

    monkeypatch.setattr(settings, "proctoring_mode", "mac")
    oid = UUID(await queued(client, case))
    assert not await worker.claim() and not await analyzer.once()
    assert (await mac.queue())[0]["state"] == "waiting"
    path = f"/assignments/{case['assignment']}/orders"
    assert (await client.get(path, headers=bearer(case["user"]))).json()["orders"][0]["status"] == "waiting_mac"
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(uuid4()))
    assert not await mac.queue() and not await mac.decide(oid, True)
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", case["user"])
    assert await mac.decide(oid, approve)
    assert not await mac.decide(oid, not approve)
    if approve:
        work = await worker.claim()
        await worker.finish(*work[:3], dict(tasks={str(uuid4()): dict(number=17, rule_version=1)}))
        assert not await analyzer.claim()
        assert (await mac.queue())[0]["state"] == "ready"
        assert not await analyzer.claim(uuid4())
        assert (await analyzer.claim(oid))["demo"] is False
    else:
        assert not await worker.claim() and not await mac.queue()
        assert len(await outbox("proctoring.order.rejected")) == 1


async def test_local_frame_bridge(monkeypatch):
    from app import inference, mac
    from io import StringIO

    received = []
    monkeypatch.setattr(mac, "emit", received.append)
    answer = dict(application="Calc", category="normal", action="use", activity="workspace",
                  alongside="", external_digits="", risk="clean")
    message = dict(content=json.dumps(answer))
    monkeypatch.setattr(mac.sys, "stdin", StringIO(json.dumps(dict(choices=[
        dict(finish_reason="stop", message=message)]))))
    monkeypatch.setattr(settings, "proctoring_vllm_url", "http://local.invalid/v1")

    async def frame(_):
        return {"jpeg": "/9g="}

    async with httpx.AsyncClient(transport=httpx.MockTransport(mac.bridge)) as api:
        result = await inference.infer(api, None, {}, [dict(media_id="pixel", at_ms=90)], False, frame)
    assert result.observations[0].frame_id == "pixel" and result.observations[0].at_ms == 90
    schema = received[0]["inference"]["response_format"]["json_schema"]["schema"]
    assert "frame_id" not in schema["properties"] and "risk" in schema["required"]


def test_mac_selection():
    from app.mac_archive import selection

    frames = [dict(at_ms=i*500, media_id=str(i), recording_id=i//39) for i in range(100)]
    chosen = selection(frames, [dict(at=12000)], {"7"})
    assert {"0", "7", "12", "18", "22", "24", "26", "38", "39", "99"} <= {f["media_id"] for f in chosen}
    assert max(b["at_ms"]-a["at_ms"] for a,b in zip(chosen,chosen[1:])) <= 8000
    assert selection([],[],set()) == []


async def test_mac_approved_to_teacher_report(client, case, monkeypatch):
    from app import mac, worker
    from io import StringIO

    case["attempts"].pop()
    monkeypatch.setattr(settings, "proctoring_mode", "mac")
    monkeypatch.setattr(settings, "proctoring_vllm_url", "")
    monkeypatch.setattr(settings, "proctoring_vllm_model", "")
    oid = await queued(client, case)
    await mac.main("approve", oid)
    work = await worker.claim()
    tid, aid = str(uuid4()), str(work[1])
    frame = dict(media_id=str(uuid4()), at_ms=1000, signals=[])
    group = dict(number=18, duration_ms=5000, rule_version=1, frames=[frame])
    await worker.finish(*work[:3], dict(tasks={tid: group}, parts=[], expires_at=case["parts"][0]["expires_at"]))
    now = datetime.now(UTC)
    finish = (now + timedelta(seconds=5)).isoformat()
    timeline = dict(started_at=now.isoformat(), submitted_at=finish, events=[],
                    intervals=[dict(task_id=tid, start=now.isoformat(), end=finish)],
                    tasks={tid: dict(statement="Задача")})

    def handle(req):
        if req.url.path.endswith("report-access"):
            return httpx.Response(200, json=[case["attempts"][0]["student_id"]])
        if req.url.path.endswith("/timeline"):
            return httpx.Response(200, json=timeline)
        assert req.url.path.endswith(frame["media_id"])
        return httpx.Response(200, json={"jpeg": "/9g="})

    for service in (deps.assessment, deps.media):
        monkeypatch.setattr(service, "transport", httpx.MockTransport(handle))
    answer = dict(application="LibreOffice Calc", category="normal", action="use",
                  activity="workspace", alongside="", external_digits="", risk="clean")
    response = dict(choices=[dict(finish_reason="stop", message=dict(content=json.dumps(answer)))])
    monkeypatch.setattr(mac.sys, "stdin", StringIO(json.dumps(response)))
    await mac.main("run", oid)
    assert not await mac.queue()
    report = (await client.get(f"/attempts/{aid}/report", headers=bearer(case["user"]))).json()
    assert report["model"] == mac.MAC_MODEL and not report["demo"]
    assert report["tasks"][0]["applications"] == ["LibreOffice Calc"]
    assert report["risk"] == "insufficient"


@pytest.mark.parametrize("env", ["dev", "prod"])
async def test_compute_order(client, case, monkeypatch, env):
    from app import distributed, worker

    monkeypatch.setattr(settings, "proctoring_mode", "compute")
    monkeypatch.setattr(settings, "environment", env)
    if env == "prod":
        headers = bearer(case["user"])
        network = await client.post("/estimates",headers=headers,json=dict(
            assignment_id=case["assignment"],attempt_ids=[case["attempts"][0]["attempt_id"]],scope="network"))
        assert network.status_code == 503
        history = (await client.get(f"/assignments/{case['assignment']}/orders", headers=headers)).json()
        assert history["personal_enabled"] and not history["test_mode"]
    case["attempts"].pop()
    response = await client.post("/estimates", headers=bearer(case["user"]), json=dict(
        assignment_id=case["assignment"], attempt_ids=[case["attempts"][0]["attempt_id"]], scope="personal"))
    assert response.json()["amount_kop"] == 0
    created = await client.post("/orders", headers=bearer(case["user"]), json=dict(
        estimate_id=response.json()["estimate_id"], idempotency_key=str(uuid4())))
    oid = created.json()["order_id"]
    assert created.json()["status"] == "paid"
    if env == "prod":
        assert not created.json()["test_mode"]
        assert (await client.post(f"/orders/{oid}/test-payment",headers=headers,json={"success":True})).status_code==404
    assert not await outbox("billing.proctoring")
    await apply(orders.prepare, "proctoring.prepare", order_id=oid)
    work = await worker.claim()
    active = (await client.get("/personal-orders", headers=bearer(case["user"]))).json()
    assert active[0]["order_id"] == oid and active[0]["prepared"] == 0
    assert (await client.get("/personal-orders", headers=bearer(uuid4()))).status_code == 403
    tid, aid = str(uuid4()), str(work[1])
    frame = dict(media_id=str(uuid4()), at_ms=1000, signals=[])
    first = dict(media_id=str(uuid4()), at_ms=100, signals=[])
    group = dict(number=18, duration_ms=5000, rule_version=1, frames=[first, frame])
    await worker.finish(*work[:3], dict(tasks={tid: group}, parts=[], expires_at=case["parts"][0]["expires_at"]))
    now = datetime(2026, 12, 27, tzinfo=UTC)
    finish = (now + timedelta(seconds=5)).isoformat()
    timeline = dict(started_at=now.isoformat(), submitted_at=finish, events=[],
                    intervals=[dict(task_id=tid, start=now.isoformat(), end=finish)],
                    tasks={tid: dict(statement="Задача", learning=True, exam="oge")})

    compared = []
    timeline["events"] = [dict(kind=kind, at=(now + timedelta(milliseconds=ms)).isoformat(),
                               size=size, task_id=tid)
                          for kind, ms, size in [("focus_back", 1800, None), ("answer_delta", 3500, 4),
                                                  ("answer_saved", 3500, None)]]

    def handle(req):
        if req.url.path.endswith("/compare-number"):
            compared.append(json.loads(req.content)["digits"])
            return httpx.Response(200, json={"matched": True})
        if req.url.path.endswith("report-access"):
            return httpx.Response(200, json=[case["attempts"][0]["student_id"]])
        if req.url.path.endswith("/timeline"):
            return httpx.Response(200, json=timeline)
        assert req.url.path.endswith(frame["media_id"])
        return httpx.Response(200, json={"jpeg": "/9g="})

    for service in (deps.assessment, deps.media):
        monkeypatch.setattr(service, "transport", httpx.MockTransport(handle))
    answer = dict(application="LibreOffice Calc", category="normal", action="use",
                  activity="workspace", method="formula", snippet="=A1+B1", alongside="", external_digits="", risk="clean")
    batch = (await outbox("compute.enqueue"))[0]["data"]
    assert batch["scope"] == "personal" and len(batch["units"]) == 1
    args = dict(order_id=oid, attempt=aid, task=tid, position=1)
    url = "/internal/compute/frame"
    assert (await client.post(url, json=args)).status_code == 403
    headers = {"X-Internal-Token": settings.internal_token}
    payload = (await client.post(url, headers=headers, json=args)).json()
    assert "messages" in payload and aid not in str(payload)
    assert payload["screen_evidence"] == 1 and payload["verify_number"] is True
    reading = dict(answer, application="Алиса AI", activity="solution", category="ai_chat",
                   external_digits="0263", visual_check="number")
    other = dict(args, position=0)
    await client.post(url, headers=headers, json=dict(**other, observation=json.dumps(reading)))
    assert not compared
    for digits in ("0263", "1156"):
        res = await client.post(url, headers=headers, json=dict(**args, observation=json.dumps(
            dict(reading, external_digits=digits))))
        assert res.status_code == 200 and digits not in res.text and "matched" not in res.text
    assert compared == ["0263"]
    assert "formula_visible" not in str(payload["response_format"])
    checked = dict(answer, snippet="", formula_visible=True)
    evidence = await client.post(url, headers=headers, json=dict(**args, observation=json.dumps(checked)))
    assert evidence.json()["method"] == "formula" and not evidence.json()["snippet"]
    solution = res.json()
    answer["visual_check"] = "plain"
    edited = (await client.post(url, headers=headers, json=dict(**other, observation=json.dumps(answer)))).json()
    for _ in range(2):
        from testmatica_common.testing import make_envelope
        async with deps.db.sessionmaker() as s, s.begin():
            await distributed.receive(make_envelope("proctoring.observations.submit", dict(
                order_id=oid, attempt=aid, task=tid, results=[edited, solution]), producer="compute"), s)
    report = (await client.get(f"/attempts/{aid}/report", headers=bearer(case["user"]))).json()
    assert report["model"] == distributed.MODEL
    assert report["tasks"][0]["applications"] == ["LibreOffice Calc", "Алиса AI"]
    assert report["tasks"][0]["behavior"]["episodes"][0]["status"] == "matched"
    assert report["risk"] == "questions" and "external_digits" not in str(report)
    owner = bearer(case["user"], ("admin", "teacher"))
    path = "/admin/lab/attempts"
    assert (await client.get(path, headers=bearer(case["user"]))).status_code == 403
    assert (await client.get(path, headers=bearer(uuid4(), ("admin", "teacher")))).status_code == 403
    listing = (await client.get(path, headers=owner)).json()
    assert listing[0]["id"] == aid and listing[0]["order"] == oid
    control = "/admin/lab/control/"+oid
    assert "control" not in report["tasks"][0]
    assert (await client.get(control, headers=bearer(case["user"]))).status_code == 403
    result = await client.get(control, headers=owner)
    assert "no-store" in result.headers["cache-control"]
    sample, = result.json()["samples"]
    assert "predicted" not in sample and not result.json()["complete"]
    url = control+"/"+sample["id"]+"/"
    label = dict(category="normal")
    assert (await client.put(url+str(uuid4()), headers=owner, json=label)).status_code == 404
    url += sample["media_id"]
    assert (await client.put(url, headers=bearer(case["user"]), json=label)).status_code == 403
    for _ in range(2):
        assert (await client.put(url, headers=owner, json=label)).is_success
    assert (await client.put(url, headers=owner, json=dict(category="search"))).status_code == 409
    final = (await client.get(control, headers=owner)).json()
    assert final["complete"] and final["samples"][0]["predicted"] in {"ai_chat", "normal"}
    assert final["samples"][0]["label"] == "normal"
    mark = "/admin/lab/"+report["tasks"][0]["id"]+"/"
    assert (await client.put(mark+str(uuid4()), headers=owner, json={"category":"normal"})).status_code == 404
    assert (await client.put(mark+frame["media_id"], headers=owner, json={"category":"normal"})).is_success
    saved = (await client.get(f"/attempts/{aid}/report", headers=owner)).json()
    assert saved["tasks"][0]["frame_labels"] == {frame["media_id"]: "normal"}
    assert report["risk"] == saved["risk"]
    body = dict(attempts=[aid], student=case["attempts"][0]["student_id"], teacher=None)
    summary = await client.post("/internal/compute/learning", headers=headers, json=body)
    assert summary.json()[0]["observations"][0]["tool"] == "LibreOffice Calc"
    assert "risk" not in summary.text and "frame_labels" not in summary.text
    [technique] = await outbox("analytics.techniques")
    assert technique["data"]["tools"] == [dict(tool="LibreOffice Calc", method="formula", at=100)]
    assert "snippet" not in str(technique)
    assert summary.json()[0]["observations"][0]["snippet"] == "=A1+B1"
    assert report["tasks"][0]["exam"] == "oge"
