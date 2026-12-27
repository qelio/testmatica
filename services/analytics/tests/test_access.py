from unittest.mock import AsyncMock
from uuid import uuid4

from app.deps import assessment, proctoring
from .conftest import bearer


async def test_history(client, monkeypatch):
    person, owner, aid, tid = [uuid4() for _ in range(4)]
    url = f"/students/{person}"
    edit = f"{url}/{aid}/{tid}"
    data = {"id": str(aid), "tasks": [{"id": str(tid)}], "visits": [[str(tid), 0, 1000], [str(tid), 1800, 3600]]}
    monkeypatch.setattr(assessment, "get", AsyncMock(return_value=[data]))
    monkeypatch.setattr(proctoring, "post", AsyncMock(return_value=[]))
    student = bearer(person, ["student"])
    assert (await client.get(url, headers=bearer(owner))).status_code == 403
    assert (await client.get(url+"?staff=true", headers=student)).status_code == 403
    assert (await client.put(edit, json={"method":"Граф"}, headers=student)).status_code == 403
    assert (await client.put(edit, json={"method":"Граф"}, headers=bearer(owner))).is_success
    result = await client.get(url, headers=student)
    assert "no-store" in result.headers["cache-control"]
    task = result.json()["rows"][0]["tasks"][0]
    assert task["duration"] == 2800 and task["correction"] == "Граф"
    assert (await client.put(edit, json={"method":""}, headers=bearer(owner))).is_success
    monkeypatch.setattr(assessment, "get", AsyncMock(return_value=[]))
    assert (await client.put(edit, json={"method":"Граф"}, headers=bearer(owner))).status_code == 404


async def test_lab(client, monkeypatch):
    owner = uuid4()
    monkeypatch.setattr(proctoring, "get", AsyncMock(return_value=[dict(id="giga")]))
    assert (await client.get("/lab", headers=bearer(owner))).status_code == 403
    admin = bearer(owner, ["admin"])
    assert (await client.put("/lab/giga", headers=admin, json=dict(expected="ai_chat"))).is_success
    assert (await client.get("/lab", headers=admin)).json()[0]["label"] == "ai_chat"
    assert (await client.get("/lab", headers=bearer(uuid4(), ["admin"]))).json()[0]["label"] is None


async def test_archive_revoke(monkeypatch):
    from app.main import record, removed
    from app.deps import db, identity
    from app.models import Technique
    from testmatica_common.testing import make_envelope

    aid, tid, cid = uuid4(), uuid4(), uuid4()
    data = dict(attempt=str(aid), task=str(tid), consent=str(cid),
                tools=[dict(tool="Excel", method="formula", at=500)])
    monkeypatch.setattr(identity, "post", AsyncMock(return_value={str(cid): str(uuid4())}))
    message = make_envelope("proctoring.technique.record", data, producer="proctoring")
    async with db.sessionmaker() as s, s.begin():
        await record(message, s)
        await record(message, s)
        assert (await s.get(Technique, (aid,tid))).tools == data["tools"]
        await removed(make_envelope("identity.consent.revoked", dict(
            kind="ai_proctoring", consent_id=str(cid)), producer="identity"), s)
        monkeypatch.setattr(identity, "post", AsyncMock(return_value={}))
        await record(message, s)
        assert await s.get(Technique, (aid,tid)) is None


async def test_peers_only_in_teacher_view(client, monkeypatch):
    person, owner, aid, tid = [uuid4() for _ in range(4)]

    async def data(*args, **kwargs):
        return [dict(id=str(aid), tasks=[dict(id=str(tid), peers=dict(graded=5, correct=3))], visits=[])]

    monkeypatch.setattr(assessment, "get", data)
    monkeypatch.setattr(proctoring, "post", AsyncMock(return_value=[]))
    path = f"/students/{person}"
    mine = await client.get(path, headers=bearer(person, ["student"]))
    assert mine.is_success and "peers" not in mine.text
    teacher = await client.get(path+"?staff=true", headers=bearer(owner))
    assert teacher.json()["rows"][0]["tasks"][0]["peers"] == dict(graded=5, correct=3)


async def test_profile_only_exposes_learning_fields(client, monkeypatch):
    person, owner, aid, tid = [uuid4() for _ in range(4)]
    url = f"/students/{person}"
    data = {"id": str(aid), "tasks": [{"id": str(tid)}], "visits": []}
    sample = dict(tool="Excel", method="formula", at=100, snippet="=A1", frame=str(uuid4()), order=str(uuid4()))
    observed = dict(attempt=str(aid), task=str(tid), risk="high", comment="Служебное",
                    observations=[dict(sample, description="Служебное")], frames=2, readable=2)
    fake = AsyncMock(return_value=[observed])
    monkeypatch.setattr(assessment, "get", AsyncMock(return_value=[data]))
    monkeypatch.setattr(proctoring, "post", fake)
    staff = await client.get(url+"?staff=true", headers=bearer(owner))
    visual = staff.json()["rows"][0]["tasks"][0]["visual"]
    assert visual == dict(observations=[sample], frames=2, readable=2)
    assert fake.await_args.kwargs["json"]["teacher"] == str(owner)
    pupil = await client.get(url, headers=bearer(person, ["student"]))
    visual = pupil.json()["rows"][0]["tasks"][0]["visual"]
    assert visual["observations"] == [dict(tool="Excel", method="formula", at=100, snippet="=A1")]
    assert "risk" not in visual and "comment" not in visual
    assert fake.await_args.kwargs["json"]["teacher"] is None
    fake.reset_mock()
    monkeypatch.setattr(assessment, "get", AsyncMock(return_value=[]))
    assert (await client.get(url+"?staff=true", headers=bearer(owner))).json()["rows"] == []
    fake.assert_not_awaited()


async def test_archived_observations_require_current_owner(client, monkeypatch):
    from app.deps import db, identity
    from app.models import Technique

    person, aid, tid, cid = [uuid4() for _ in range(4)]
    data = {"id": str(aid), "tasks": [{"id": str(tid)}], "visits": []}
    monkeypatch.setattr(assessment, "get", AsyncMock(return_value=[data]))
    monkeypatch.setattr(proctoring, "post", AsyncMock(return_value=[]))
    sample = dict(tool="Excel", method="formula", at=100)
    async with db.sessionmaker() as s, s.begin():
        s.add(Technique(attempt=aid, task=tid, consent=cid, tools=[dict(sample, snippet="=A1", frame=str(uuid4()))]))
    for active, expected in [({str(cid): str(person)}, dict(observations=[sample], archived=True)),
                             ({str(cid): str(uuid4())}, None), ({}, None)]:
        monkeypatch.setattr(identity, "post", AsyncMock(return_value=active))
        result = await client.get(f"/students/{person}", headers=bearer(person, ["student"]))
        assert result.json()["rows"][0]["tasks"][0]["visual"] == expected


async def test_class_scope_and_consent(client, monkeypatch):
    from copy import deepcopy
    from app.deps import db, identity
    from app.models import Technique

    owner, group, pupil, aid, tid, cid = [uuid4() for _ in range(6)]
    path = f"/classes/{group}"
    passport = dict(id=str(tid), number=9, skills=["сравнение сумм"], tags=[], source="rules")
    fact = dict(id=str(tid), passport=passport)
    data = dict(rows=[dict(id=str(aid), student=str(pupil), tasks=[fact])])
    get = AsyncMock(side_effect=lambda *a, **kw: deepcopy(data))
    monkeypatch.setattr(assessment, "get", get)
    for url in (path, "/classes"):
        assert (await client.get(url, headers=bearer(pupil, ["student"]))).status_code == 403
    get.assert_not_called()
    async with db.sessionmaker() as s, s.begin():
        s.add(Technique(attempt=aid, task=tid, consent=cid, tools=[
            dict(tool="Excel", method="formula", snippet="Текст", frame="Кадр")]))
    for person in (owner, None, pupil):
        monkeypatch.setattr(identity, "post", AsyncMock(return_value={str(cid): str(person)}))
        res = await client.get(path, headers=bearer(owner), params={"viewer": str(pupil)})
        get.assert_called_with("/internal/learning/classes", params={"viewer": str(owner), "group": str(group)})
        assert "no-store" in res.headers["cache-control"]
        task = res.json()["rows"][0]["tasks"][0]
        # Учебный паспорт не зависит от согласия на наблюдения экрана.
        assert task == (dict(fact, tools=["Excel"], methods=["formula"]) if person == pupil else fact)
