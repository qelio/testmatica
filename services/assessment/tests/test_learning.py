from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

from app import learning
from app.deps import db
from app.models import Exam, ExamItem, Task
from .conftest import INTERNAL, bearer, link, student
from .test_assignments import answer, assign, make_tasks, make_test


def test_gaps():
    start = datetime.now(UTC)
    attempt = SimpleNamespace(learning=None, started_at=start)
    for task, seconds in [("a",0), ("a",10), ("b",13), ("a",48), (None,52)]:
        learning.touch(attempt, task, start+timedelta(seconds=seconds))
    assert attempt.learning["visits"] == [["a",0,13000],["b",13000,28000],["a",48000,52000]]


async def test_history_without_screen(client, fakes):
    teacher, pupil = uuid4(), uuid4()
    await link(teacher, pupil)
    task = (await make_tasks(client, teacher))[1]
    async with db.sessionmaker() as s, s.begin():
        item = ExamItem(number=9, title="Данные")
        s.add(Exam(kind="oge", subject_id=uuid4(), subject_name="Информатика", title="ОГЭ", items=[item]))
        await s.flush()
        (await s.get(Task, UUID(task["id"]))).exam_item_ids = [item.id]
    quiz = await make_test(client, teacher, [task])
    a = await assign(client, teacher, quiz, target_type="student", target_id=str(pupil))
    att = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil))).json()
    assert att["tasks"][0]["solution_optional"] and not att["ai_proctoring"]
    path = "/attempts/"+att["id"]
    assert (await client.post(path+"/visit?task_id="+task["id"], headers=student(pupil))).is_success
    assert (await client.post(path+"/visit", headers=bearer(teacher))).status_code == 403
    assert (await answer(client,att,task,pupil,text="3.5")).is_success
    assert (await client.post(path+"/submit", headers=student(pupil))).is_success
    params = dict(student=str(pupil), teacher=True, viewer=str(teacher))
    response = await client.get("/internal/learning", headers=INTERNAL, params=params)
    row = response.json()[0]
    assert row["tasks"][0]["exam"] == "oge" and row["tasks"][0]["changes"] == 1
    assert row["visits"][0][0] == task["id"]
    assert (await client.get("/internal/learning", headers=INTERNAL, params=params|dict(viewer=str(uuid4())))).json() == []
    assert (await client.get("/internal/learning", headers=INTERNAL, params=params|dict(teacher=False,viewer=str(pupil)))).json()


async def test_exam_files_required_and_results_hidden(client, fakes):
    teacher, pupil = uuid4(), uuid4()
    await link(teacher, pupil)
    task = (await make_tasks(client, teacher))[1]
    async with db.sessionmaker() as s, s.begin():
        item = ExamItem(number=18, title="Таблицы")
        s.add(Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ", items=[item]))
        await s.flush()
        (await s.get(Task, UUID(task["id"]))).exam_item_ids = [item.id]
    quiz = await make_test(client, teacher, [task], items=[dict(task_id=task["id"],points=1,solution_file=True)])
    a = await assign(client,teacher,quiz,target_type="student",target_id=str(pupil),result_after_review=True)
    att = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil))).json()
    path = "/attempts/"+att["id"]
    await answer(client,att,task,pupil,text="3.5")
    assert (await client.post(path+"/submit",headers=student(pupil))).status_code==422
    body = dict(answer=dict(text="3.5"), file_ids=[fakes.file(pupil,"table.xlsx")])
    assert (await client.put(path+"/answers/"+task["id"],headers=student(pupil),json=body)).is_success
    assert (await client.post(path+"/submit",headers=student(pupil))).is_success
    params = dict(student=str(pupil),teacher=False,viewer=str(pupil))
    own = (await client.get("/internal/learning",headers=INTERNAL,params=params)).json()[0]["tasks"][0]
    assert own["correct"] is None and own["files"] == 1
    staff = (await client.get("/internal/learning",headers=INTERNAL,
        params=params|dict(teacher=True,viewer=str(teacher)))).json()[0]["tasks"][0]
    assert staff["correct"] is True


async def test_profile_group_comparison(client, fakes):
    from app.models import Attempt
    from .test_assignments import group_of

    teacher = uuid4()
    pupils = [uuid4() for _ in range(6)]
    gid = await group_of(fakes, teacher, *pupils)
    task = (await make_tasks(client, teacher))[1]
    quiz = await make_test(client, teacher, [task])
    a = await assign(client, teacher, quiz, target_type="group", target_id=gid)
    params = dict(student=str(pupils[0]), teacher=True, viewer=str(teacher))

    async def read(**overrides):
        response = await client.get("/internal/learning", headers=INTERNAL, params=params | overrides)
        return response.json()[0]["tasks"][0]

    for index, pupil in enumerate(pupils):
        att = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil))).json()
        await answer(client, att, task, pupil, text="3.5" if index > 1 else "12")
        assert (await client.post(f"/attempts/{att['id']}/submit", headers=student(pupil))).is_success
        async with db.sessionmaker() as s, s.begin():
            t = await s.get(Attempt, UUID(att["id"]))
            t.learning = dict(visits=[[task["id"], 0, (index + 1) * 1000]])
        if index == 4:
            assert "peers" not in await read()
    assert (await read())["peers"] == dict(duration=4000, timed=5, correct=4, graded=5)
    assert "peers" not in await read(teacher=False, viewer=str(pupils[0]))
    async with db.sessionmaker() as s, s.begin():
        t = await s.get(Attempt, UUID(att["id"]))
        t.learning = dict(t.learning, truncated=True)
    assert (await read())["peers"] == dict(correct=4, graded=5)


async def test_profile_isolates_peer_answers_and_membership(client, fakes):
    """Пересечение UUID контекста не даёт права учитывать чужую отправку."""
    from app.models import AssignmentStudent, Attempt, Submission
    from .test_assignments import group_of

    teacher, other = uuid4(), uuid4()
    pupils = [uuid4() for _ in range(6)]
    gid = await group_of(fakes, teacher, *pupils)
    task = (await make_tasks(client, teacher))[1]
    quiz = await make_test(client, teacher, [task])
    assignment = await assign(client, teacher, quiz, target_type="group", target_id=gid, max_attempts=None)
    aid = UUID(assignment["id"])
    tid = UUID(task["id"])
    attempts = []
    for pupil in pupils:
        att = (await client.post(f"/assignments/{aid}/start", headers=student(pupil))).json()
        await answer(client, att, task, pupil, text="3.5")
        assert (await client.post(f"/attempts/{att['id']}/submit", headers=student(pupil))).is_success
        attempts.append(UUID(att["id"]))

    async def read(**extra):
        params = dict(viewer=str(teacher), student=str(pupils[0]), teacher=True)
        response = await client.get("/internal/learning", headers=INTERNAL, params=params | extra)
        assert response.is_success
        return response.json()

    async with db.sessionmaker() as s, s.begin():
        for attempt_id in attempts[:2]:
            s.add(Submission(context_type="assignment", context_id=attempt_id, student_id=other,
                             task_id=tid, answer={}, status="incorrect", score=0))
        for pupil in pupils:
            s.add(Attempt(assignment_id=aid, student_id=pupil, number=2, status="submitted",
                          submitted_at=datetime.now(UTC), task_order=[str(tid)],
                          learning=dict(visits=[[str(tid), 0, 100000]])))
    first, second = await read()
    assert first["tasks"][0]["correct"] is True
    assert first["tasks"][0]["peers"] == dict(graded=5, correct=5)
    assert second["tasks"][0]["peers"] == dict(timed=5, duration=100000)
    async with db.sessionmaker() as s, s.begin():
        # При другом составе варианта даже сохранившаяся старая отправка не участвует в сравнении.
        (await s.get(Attempt, attempts[-1])).task_order = [str(uuid4())]
    first, second = await read()
    assert "peers" not in first["tasks"][0]
    assert second["tasks"][0]["peers"] == dict(timed=5, duration=100000)
    assert not await read(viewer=str(other))
    assert not await read(attempt=str(attempts[1]))
    assert not await read(viewer=str(pupils[1]), teacher=False)
    assert (await client.get("/internal/learning")).status_code == 403
    async with db.sessionmaker() as s, s.begin():
        await s.delete(await s.get(AssignmentStudent, (aid, pupils[1])))
    assert all("peers" not in row["tasks"][0] for row in await read())
    async with db.sessionmaker() as s, s.begin():
        await s.delete(await s.get(AssignmentStudent, (aid, pupils[0])))
    assert not await read()
    assert not await read(viewer=str(pupils[0]), teacher=False)


async def test_class_summary(client, fakes):
    from app.models import AssignmentStudent, Attempt
    from .test_assignments import group_of

    owner, pupil, absent = uuid4(), uuid4(), uuid4()
    gid = await group_of(fakes, owner, pupil, absent)
    task = (await make_tasks(client, owner))[1]
    async with db.sessionmaker() as s, s.begin():
        item = ExamItem(number=9, title="Данные")
        s.add(Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ", items=[item]))
        await s.flush()
        (await s.get(Task, UUID(task["id"]))).exam_item_ids = [item.id]
    quiz = await make_test(client, owner, [task])
    a = await assign(client, owner, quiz, target_type="group", target_id=gid)
    att = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil))).json()
    await answer(client, att, task, pupil, text="3.5")
    assert (await client.post(f"/attempts/{att['id']}/submit", headers=student(pupil))).is_success
    path = "/internal/learning/classes"
    params = dict(viewer=str(owner), group=str(gid))
    assert (await client.get(path, params=params)).status_code == 403
    assert (await client.get(path, headers=INTERNAL, params=dict(viewer=str(owner)))).json()[0]["id"] == str(gid)
    assert (await client.get(path, headers=INTERNAL, params=params | dict(viewer=str(absent)))).status_code == 404
    async with db.sessionmaker() as s, s.begin():
        row = await s.get(Attempt, UUID(att["id"]))
        row.learning = dict(row.learning, visits=[[task["id"], 0, 1000], [task["id"], 3000, 5000]])
    data = (await client.get(path, headers=INTERNAL, params=params)).json()
    assert set(data["works"][0]["members"]) == {str(absent), str(pupil)}
    assert len(data["rows"]) == 1
    fact = data["rows"][0]["tasks"][0]
    assert fact["correct"] and fact["number"] == 9 and fact["ms"] == 3000 and fact["returns"] == 0
    assert "answer" not in fact and "visits" not in data["rows"][0]
    async with db.sessionmaker() as s, s.begin():
        await s.delete(await s.get(AssignmentStudent, (UUID(a["id"]), pupil)))
    assert not (await client.get(path, headers=INTERNAL, params=params)).json()["rows"]


def test_forecast_credit():
    from app.models import CORRECT, INCORRECT, REVIEWED

    assert learning.credit(CORRECT, None) == 1
    assert learning.credit(INCORRECT, 1) == 0
    assert learning.credit(None, None) == 0
    assert learning.credit(REVIEWED, .5) == .5
    assert learning.credit(REVIEWED, None) is None
    assert learning.credit("pending", None) is None


async def test_forecast_does_not_disclose_deferred_marks(client, fakes):
    from app.models import Assignment, Attempt, Submission, REVIEWED
    from sqlalchemy import select

    owner, pupil = uuid4(), uuid4()
    await link(owner, pupil)
    task = (await make_tasks(client, owner))[1]
    quiz = await make_test(client, owner, [task])
    a = await assign(client, owner, quiz, target_type="student", target_id=str(pupil))
    att = (await client.post(f"/assignments/{a['id']}/start", headers=student(pupil))).json()
    await answer(client, att, task, pupil, text="3.5")
    assert (await client.post(f"/attempts/{att['id']}/submit", headers=student(pupil))).is_success
    async with db.sessionmaker() as s, s.begin():
        (await s.get(Assignment, UUID(a["id"]))).result_after_review = True
        t = await s.get(Attempt, UUID(att["id"]))
        t.reviewed_at, t.checked = None, True
        sub = await s.scalar(select(Submission).where(Submission.context_id == t.id))
        sub.score, sub.status, sub.reviewed_at = .5, REVIEWED, datetime.now(UTC)
    for teacher in (True, False):
        params = dict(viewer=str(owner if teacher else pupil), teacher=teacher, student=str(pupil))
        response = await client.get("/internal/learning", headers=INTERNAL, params=params)
        row = response.json()[0]
        assert row["size"] == 1 and row["started"]
        item = row["tasks"][0]
        if teacher:
            assert item["credit"] == .5 and item["marked"]
        else:
            assert item["credit"] is None and item["marked"] is None and item["correct"] is None
