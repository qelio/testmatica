import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import select, update

from app import analyzer, deps, gpu, gpu_guard, immers, worker
from app.config import settings
from app.models import GpuLease, Order
from .conftest import outbox
from .test_orders import case, queued


@pytest.fixture
def cloud(monkeypatch):
    cfg = immers.Cloud(immers_project_id=uuid4(), immers_owner=uuid4(), immers_flavor_id=uuid4(),
        immers_image_id=uuid4(), immers_network_id=uuid4(), immers_key_name="test", immers_app_id="app",
        immers_app_secret="test", immers_budget_confirmed=True, immers_hour_kop=8700, immers_extras_kop=5000,
        immers_limit_kop=30000)
    monkeypatch.setattr(settings, "proctoring_mode", "immers")
    monkeypatch.setattr(settings, "proctoring_vllm_url", "https://gpu.test/v1")
    monkeypatch.setattr(gpu, "guard_ready", lambda c, now: True)
    return cfg


def machine(cfg, state=immers.PARKED):
    return dict(name=cfg.name, tenant_id=cfg.immers_project_id.hex, id=str(uuid4()), status=state,
                metadata={"tm_owner": str(cfg.immers_owner)}, flavor={"id": str(cfg.immers_flavor_id)})


def test_budget(cloud):
    assert cloud.reserve() == 14425
    cloud.immers_limit_kop = 14424
    with pytest.raises(ValueError):
        cloud.reserve()
    cloud.immers_limit_kop = 30000
    cloud.immers_budget_confirmed = False
    with pytest.raises(ValueError):
        cloud.reserve()


async def test_guard_does_not_depend_on_database(cloud):
    actions = []
    row = machine(cloud, "ACTIVE")
    row["metadata"].update(tm_deadline="1100", tm_seen="999")

    def handle(req):
        if req.url.path.endswith("/detail"):
            return httpx.Response(200, json={"servers": [row]})
        actions.append(json.loads(req.content))
        return httpx.Response(202)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
        nova = immers.Nova(cloud, client)
        nova.expires = datetime.now(UTC) + timedelta(days=1)
        await gpu_guard.inspect(nova, 1000)
        assert not actions
        await gpu_guard.inspect(nova, 1100)
        row["status"] = "SHUTOFF"
        row["metadata"]["tm_deadline"] = "2000"
        await gpu_guard.inspect(nova, 1200)
        assert actions == [{"shelve": None}] * 2
        row["status"] = immers.PARKED
        await gpu_guard.inspect(nova, 1300)
        assert len(actions) == 2
        row["metadata"]["tm_owner"] = str(uuid4())
        with pytest.raises(ValueError):
            await nova.action(row, "unshelve")


@pytest.mark.parametrize("existing", [True, False])
async def test_lease(client, case, cloud, existing):
    case["attempts"].pop()
    oid = UUID(await queued(client, case))
    work = await worker.claim()
    await worker.finish(*work[:3], dict(frame_count=2, tasks={str(uuid4()): dict(number=17, rule_version=1)},
                                       expires_at=case["parts"][0]["expires_at"]))
    assert not await analyzer.claim()
    await gpu.approve(cloud, oid)
    assert not await analyzer.claim()
    servers = [machine(cloud)] if existing else []
    calls = []

    def handle(req):
        path = req.url.path
        if path.endswith("/tokens"):
            return httpx.Response(201, headers={"X-Subject-Token": "token"}, json={"token": dict(
                project={"id": cloud.immers_project_id.hex}, expires_at="2099-01-01T00:00:00Z")})
        if path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": settings.proctoring_vllm_model}]})
        assert req.headers["X-Auth-Token"] == "token"
        if path.endswith("/detail"):
            return httpx.Response(200, json={"servers": servers})
        body = json.loads(req.content)
        if path.endswith("/servers"):
            calls.append("create")
            servers.append(machine(cloud, "BUILD") | {"metadata": body["server"]["metadata"]})
            raise httpx.ReadTimeout("Ответ потерян")
        if path.endswith("/metadata"):
            servers[0]["metadata"].update(body["metadata"])
        else:
            calls.append(next(iter(body)))
        return httpx.Response(202)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        nova = immers.Nova(cloud, http)
        await gpu.tick(nova, http)
        assert not calls
        async with deps.db.sessionmaker() as s, s.begin():
            await s.execute(update(GpuLease).values(heartbeat=datetime.now(UTC)))
        if existing:
            await gpu.tick(nova, http)
        else:
            with pytest.raises(httpx.ReadTimeout):
                await gpu.tick(nova, http)
        await gpu.tick(nova, http)
        assert not await analyzer.claim()
        assert calls == ["unshelve" if existing else "create"]
        servers[0]["status"] = "ACTIVE"
        await gpu.tick(nova, http)
        task = await analyzer.claim()
        assert task["oid"] == oid and not task["demo"]
        await analyzer.save(task, ("insufficient", {}))
        await gpu.tick(nova, http)
        assert len(calls) == 1
        async with deps.db.sessionmaker() as s, s.begin():
            await s.execute(update(GpuLease).values(idle_since=datetime.now(UTC) - timedelta(minutes=4)))
        await gpu.tick(nova, http)
        assert calls[-1] == "shelve"
        assert not await outbox("proctoring.gpu.parked")
        servers[0]["status"] = immers.PARKED
        await gpu.tick(nova, http)
        assert len(await outbox("proctoring.gpu.parked")) == 1
        async with deps.db.sessionmaker() as s:
            assert not await s.scalar(select(GpuLease.active))
            assert (await s.get(Order, oid)).status == "completed"


async def test_stale_worker_and_unavailable_api(cloud, client, case, monkeypatch):
    case["attempts"].pop()
    oid = UUID(await queued(client, case))
    work = await worker.claim()
    await worker.finish(*work[:3], {"frame_count": 1})
    with monkeypatch.context() as patch:
        patch.setattr(gpu, "guard_ready", lambda *args: False)
        with pytest.raises(ValueError):
            await gpu.approve(cloud, oid)
    await gpu.approve(cloud, oid)
    server = machine(cloud, "ACTIVE")
    async with deps.db.sessionmaker() as s, s.begin():
        lease = await s.get(GpuLease, oid)
        lease.state = "ready"
        lease.heartbeat = datetime.now(UTC) - timedelta(minutes=4)
        server["metadata"]["tm_lease"] = str(lease.id)
    attempts = []

    def handle(req):
        if req.url.path.endswith("/detail"):
            return httpx.Response(200, json={"servers": [server]})
        attempts.append(json.loads(req.content))
        return httpx.Response(503 if len(attempts) == 1 else 202)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        nova = immers.Nova(cloud, http)
        nova.expires = datetime.now(UTC) + timedelta(days=1)
        with pytest.raises(httpx.HTTPStatusError):
            await gpu.tick(nova, http)
        await gpu.tick(nova, http)
        assert attempts == [{"shelve": None}] * 2
        server["status"] = immers.PARKED
        await gpu.tick(nova, http)
        async with deps.db.sessionmaker() as s:
            assert (await s.get(Order, oid)).status == "failed"
            assert not (await s.get(GpuLease, oid)).active
