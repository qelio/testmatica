from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
from sqlalchemy import select

from app import activity, handlers
from app.config import settings
from app.deps import db, identity
from app.models import ActivityEvent, Attempt, Exam, ExamItem, Task
from .conftest import BASIC_TEACHERS, INTERNAL, apply, bearer, link, student
from .test_assignments import answer, assign, make_tasks, make_test


async def test_ai_timeline(client, fakes, monkeypatch):
    teacher, pupil, consent_id = uuid4(), uuid4(), str(uuid4())
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(teacher))
    BASIC_TEACHERS.add(str(teacher))
    await link(teacher, pupil)
    tasks = (await make_tasks(client, teacher))[1:3]
    quiz = await make_test(client, teacher, tasks)
    target = dict(target_type="student", target_id=str(pupil), ai_proctoring=True, proctoring=True)
    path = f"/tests/{quiz['id']}/assign"
    assert (await client.post(path, headers=bearer(teacher), json=target)).status_code == 422
    async with db.sessionmaker() as s, s.begin():
        exam = Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ")
        exam.items = [ExamItem(number=n, title=str(n)) for n in (17, 18)]
        s.add(exam)
        await s.flush()
        for task, item in zip(tasks, exam.items):
            (await s.get(Task, UUID(task["id"]))).exam_item_ids = [item.id]
    other = await make_test(client, teacher, (await make_tasks(client, teacher))[:1])
    mixed = target | {"variant_test_ids": [other["id"]]}
    assert (await client.post(path, headers=bearer(teacher), json=mixed)).status_code == 422
    a = await assign(client, teacher, quiz, **target)
    assert a["ai_proctoring"]
    students = "/internal/proctoring/pilot-students/"
    assert (await client.get(students + str(pupil), headers=INTERNAL)).json()["enabled"]
    assert not (await client.get(students + str(uuid4()), headers=INTERNAL)).json()["enabled"]
    identity.transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"consent_id": consent_id, "version": "1"}))
    headers = student(pupil)
    body = {"consent": True, "ai_consent_id": consent_id}
    t = (await client.post(f"/assignments/{a['id']}/start", headers=headers, json=body)).json()
    assert t["ai_proctoring"]
    tid = t["id"]
    lookup = "/internal/proctoring/eligible-attempts"
    scope = dict(assignment_id=a["id"], teacher_id=str(teacher))
    access = "/internal/proctoring/report-access"
    assert (await client.post(access, json=scope)).status_code == 403
    assert (await client.post(access, headers=INTERNAL, json=scope)).json() == [str(pupil)]
    assert (await client.post(access, headers=INTERNAL, json=scope | {"teacher_id": str(uuid4())})).status_code == 404
    assert (await client.post(lookup, headers=INTERNAL, json=scope)).json() == []
    assert (await client.post(lookup, headers=INTERNAL, json=scope | {"teacher_id": str(uuid4())})).status_code == 404
    url = f"/attempts/{tid}/activity"
    start = datetime.now(UTC) - timedelta(seconds=12)
    async with db.sessionmaker() as s, s.begin():
        (await s.get(Attempt, UUID(tid))).started_at = start
    await apply(handlers.on_video_event, "video.proctor.screen", assignment_id=a["id"], student_id=pupil,
                sharing=True, at=start.isoformat())
    quality = f"/internal/proctoring/{a['id']}/quality?user_id={teacher}"
    assert (await client.get(quality)).status_code == 403
    assert (await client.get(quality.replace(str(teacher), str(pupil)), headers=INTERNAL)).status_code == 404
    [before] = (await client.get(quality, headers=INTERNAL)).json()
    assert before["received_at"] is None and before["expected"] and before["attempt_id"] == tid
    events = []
    for i, (n, kind) in enumerate([(0, "task_enter"), (0, "focus_lost"), (0, "focus_back"),
                                   (1, "task_enter"), (0, "task_enter"), (0, "paste"), (0, "task_leave")]):
        events.append(dict(sequence=i, elapsed_ms=i*1000, task_id=tasks[n]["id"], kind=kind, client_at=start.isoformat()))
    events[5]["size"] = 40
    batch = {"session_id": str(uuid4()), "events": events}
    with monkeypatch.context() as disabled:
        disabled.setattr(settings, "ai_pilot_teacher_id", "")
        assert (await client.post(url, headers=headers, json=batch)).json() == {"enabled": False}
        assert (await client.post(access, headers=INTERNAL, json=scope)).status_code == 404
    assert (await client.post(url, headers=bearer(teacher), json=batch)).status_code == 403
    assert (await client.post(url, headers=student(uuid4()), json=batch)).status_code == 404
    for invalid in ({"text": "секрет"}, {"task_id": str(uuid4())}, {"kind": "screen_start"}):
        assert (await client.post(url, headers=headers, json=batch | {"events": [events[0] | invalid]})).status_code == 422
    for _ in range(2):
        assert (await client.post(url, headers=headers, json=batch)).json()["enabled"]
    [live] = (await client.get(quality, headers=INTERNAL)).json()
    assert live["received_at"] and live["student_id"] == str(pupil)
    assert (await answer(client, t, tasks[0], pupil, text="1234")).status_code == 200
    assert (await answer(client, t, tasks[1], pupil, code="print(1)")).status_code == 200
    await client.post(f"/attempts/{tid}/submit", headers=headers)
    assert (await client.get(quality, headers=INTERNAL)).json() == []
    available = (await client.post(lookup, headers=INTERNAL, json=scope)).json()
    assert [r["attempt_id"] for r in available] == [tid]
    assert available[0]["numbers"] == [17, 18]
    view = f"/internal/proctoring/attempts/{tid}/timeline?teacher_id={teacher}"
    assert (await client.get(view)).status_code == 403
    data = (await client.get(view, headers=INTERNAL)).json()
    assert [data["tasks"][i["task_id"]]["number"] for i in data["intervals"]] == [17, 18, 17]
    assert data["duration_ms"][tasks[0]["id"]] == 5000
    kinds = [e["kind"] for e in data["events"]]
    assert kinds.count("paste") == 1
    assert {"answer_delta", "code_delta", "code_revision", "answer_submitted", "screen_start"} <= set(kinds)
    assert "print(1)" not in str(data)
    compare = f"/internal/proctoring/attempts/{tid}/compare-number"
    probe = dict(teacher_id=str(teacher), task_id=tasks[0]["id"], digits="1234")
    assert (await client.post(compare, json=probe)).status_code == 403
    assert (await client.post(compare, headers=INTERNAL, json=probe)).json() == {"matched": True}
    for change in (dict(digits="4321"), dict(digits="01234"), dict(task_id=tasks[1]["id"])):
        assert (await client.post(compare, headers=INTERNAL, json=probe | change)).json() == {"matched": False}
    for change in (dict(teacher_id=str(uuid4())), dict(task_id=str(uuid4()))):
        assert (await client.post(compare, headers=INTERNAL, json=probe | change)).status_code == 404
    for value in ("12 34", "1234.0", "1", "9" * 13, "произвольный текст"):
        assert (await client.post(compare, headers=INTERNAL, json=probe | dict(digits=value))).status_code == 422
    await apply(activity.revoke, "identity.consent.revoked", consent_id=consent_id, kind="ai_proctoring")
    assert (await client.get(view, headers=INTERNAL)).status_code == 404
    assert (await client.post(compare, headers=INTERNAL, json=probe)).status_code == 404
    async with db.sessionmaker() as s:
        assert not await s.scalar(select(ActivityEvent).where(ActivityEvent.attempt_id == UUID(tid)))
    a = await assign(client, teacher, quiz, **target)
    t = (await client.post(f"/assignments/{a['id']}/start", headers=headers, json={"consent": True})).json()
    assert not t["ai_proctoring"]
    assert not (await client.post(f"/attempts/{t['id']}/activity", headers=headers, json=batch)).json()["enabled"]


async def test_module_requires_all_ege_and_current_consent(client, fakes, monkeypatch):
    from .test_assignments import group_of

    teacher, pupil = uuid4(), uuid4()
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(teacher))
    BASIC_TEACHERS.add(str(teacher))
    group = await group_of(fakes, teacher, pupil)
    module = fakes.module(teacher)
    task = (await make_tasks(client, teacher))[1]
    fakes.modules[module].update(subject_id=None, materials=[
        {"title": "Теория", "kind": "card", "task_id": None, "body": "Введение", "step": 0},
        {"id": str(uuid4()), "title": "Пары", "kind": "task", "task_id": task["id"], "step": 0},
    ])
    url = f"/modules/{module}/sessions"
    params = dict(target_type="group", target_id=group, proctoring=True, ai_proctoring=True)
    with monkeypatch.context() as disabled:
        disabled.setattr(settings, "ai_pilot_teacher_id", "")
        assert (await client.post(url, headers=bearer(teacher), json=params)).status_code == 403
    assert (await client.post(url, headers=bearer(teacher), json=params)).status_code == 422
    async with db.sessionmaker() as s, s.begin():
        item = ExamItem(number=17, title="Пары")
        s.add(Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ", items=[item]))
        await s.flush()
        (await s.get(Task, UUID(task["id"]))).exam_item_ids = [item.id]
    a = (await client.post(url, headers=bearer(teacher), json=params)).json()
    assert a["is_module"] and a["ai_proctoring"]
    colleague = uuid4()
    fakes.groups[group]["shares"] = {str(colleague): ["class_works"]}
    other = bearer(colleague, ("teacher", "admin"))
    listing = await client.get("/assignments", headers=other,
                               params={"role": "teacher", "scope": "class", "target_id": group})
    assert listing.json() == []
    assert (await client.get(f"/assignments/{a['id']}", headers=other)).status_code == 404
    access = await client.get(f"/internal/proctoring/{a['id']}", headers=INTERNAL,
                              params={"user_id": str(colleague)})
    assert access.status_code == 404
    identity.transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"consent_id": str(uuid4()), "version": "2"}))
    body = {"consent": True, "ai_consent_id": str(uuid4())}
    t = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil), json=body)).json()
    assert t["proctoring"] and not t["ai_proctoring"]
    assert (await client.get(f"/attempts/{t['id']}", headers=other)).status_code == 404
    from .conftest import outbox
    [started] = await outbox("assessment.attempt.started")
    assert started["data"]["watcher_ids"] == []


async def test_reconnect_intervals_and_expiry(client, fakes):
    teacher, pupil = uuid4(), uuid4()
    await link(teacher, pupil)
    tasks = (await make_tasks(client, teacher))[:2]
    quiz = await make_test(client, teacher, tasks)
    a = await assign(client, teacher, quiz, target_type="student", target_id=str(pupil))
    t = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil))).json()
    start = datetime.now(UTC) - timedelta(days=15)
    first, second = uuid4(), uuid4()
    async with db.sessionmaker() as s, s.begin():
        row = await s.get(Attempt, UUID(t["id"]))
        row.started_at, row.submitted_at = start, start + timedelta(seconds=70)
        row.ai_consent_id = uuid4()
        for seq, (sec, kind, browser, n) in enumerate([
            (0, "task_enter", first, 0), (3, "screen_gap", None, 0),
            (10, "task_enter", second, 1), (12, "task_leave", first, 0),
            (13, "heartbeat", second, 1), (67, "heartbeat", second, 1),
        ]):
            s.add(ActivityEvent(attempt_id=row.id, kind=kind, received_at=start+timedelta(seconds=sec),
                                session_id=browser, task_id=UUID(tasks[n]["id"]), elapsed_ms=sec*1000, sequence=seq))
        await s.flush()
        data = await activity.timeline(s, row)
        assert data["duration_ms"] == {tasks[0]["id"]: 3000, tasks[1]["id"]: 21000}
    await activity.expire()
    async with db.sessionmaker() as s:
        assert not await s.scalar(select(ActivityEvent))
        assert not (await s.get(Attempt, UUID(t["id"]))).ai_consent_id


async def test_required_ai_blocks_new_attempt_without_verified_consent(client, fakes, monkeypatch):
    teacher, pupil = uuid4(), uuid4()
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(teacher))
    BASIC_TEACHERS.add(str(teacher))
    await link(teacher, pupil)
    task = (await make_tasks(client, teacher))[1]
    quiz = await make_test(client, teacher, [task])
    async with db.sessionmaker() as s, s.begin():
        item = ExamItem(number=18, title="Маршрут")
        s.add(Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ", items=[item]))
        await s.flush()
        (await s.get(Task, UUID(task["id"]))).exam_item_ids = [item.id]
    params = dict(target_type="student", target_id=str(pupil), proctoring=True, ai_proctoring_required=True)
    bad = await client.post(f"/tests/{quiz['id']}/assign", headers=bearer(teacher), json=params)
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "ai_disabled"
    a = await assign(client, teacher, quiz, **params, ai_proctoring=True)
    assert a["ai_proctoring_required"]
    start = f"/assignments/{a['id']}/start"
    headers = student(pupil)
    cid = str(uuid4())
    state = {"consent_id": None, "version": "1"}
    identity.transport = httpx.MockTransport(lambda req: httpx.Response(200, json=state))
    body = {"consent": True, "ai_consent_id": cid}
    with monkeypatch.context() as disabled:
        disabled.setattr(settings, "ai_pilot_teacher_id", "")
        result = await client.post(start, headers=headers, json=body)
        assert result.status_code == 409 and result.json()["error"]["code"] == "pilot_closed"
    for payload in ({"consent": True}, body):
        result = await client.post(start, headers=headers, json=payload)
        assert result.status_code == 409 and result.json()["error"]["code"] == "ai_consent_required"
    identity.transport = httpx.MockTransport(lambda req: httpx.Response(503))
    assert (await client.post(start, headers=headers, json=body)).status_code == 503
    state["consent_id"] = cid
    identity.transport = httpx.MockTransport(lambda req: httpx.Response(200, json=state))
    stale = await client.post(start, headers=headers, json=body | {"ai_consent_id": str(uuid4())})
    assert stale.status_code == 409
    async with db.sessionmaker() as s, s.begin():
        assert not await s.scalar(select(Attempt))
        row = await s.get(Task, UUID(task["id"]))
        tags = row.exam_item_ids
        row.exam_item_ids = []
    assert (await client.post(start, headers=headers, json=body)).status_code == 422
    async with db.sessionmaker() as s, s.begin():
        (await s.get(Task, UUID(task["id"]))).exam_item_ids = tags
    result = (await client.post(start, headers=headers, json=body)).json()
    assert result["ai_proctoring"] and result["number"] == 1


async def test_closed_pilot_keeps_standard_proctoring(client, fakes, monkeypatch):
    teacher, pupil, owner = uuid4(), uuid4(), uuid4()
    await link(teacher, pupil)
    BASIC_TEACHERS.add(str(teacher))
    quiz = await make_test(client, teacher, (await make_tasks(client, teacher))[:1])
    target = dict(target_type="student", target_id=str(pupil), proctoring=True)
    path = f"/tests/{quiz['id']}/assign"
    for value in ("", "bad", str(owner)):
        monkeypatch.setattr(settings, "ai_pilot_teacher_id", value)
        assert (await client.get("/ai-pilot", headers=bearer(owner))).json() == {"enabled": value == str(owner)}
        for roles in [("teacher",), ("teacher", "admin")]:
            headers = bearer(teacher, roles)
            assert (await client.get("/ai-pilot", headers=headers)).json() == {"enabled": False}
            for flag in ("ai_proctoring", "ai_proctoring_required"):
                r = await client.post(path, headers=headers, json=target | {flag: True})
                assert r.status_code == 403 and r.json()["error"]["code"] == "pilot_closed"
    result = await assign(client, teacher, quiz, **target)
    assert result["proctoring"] and not result["ai_proctoring"]
