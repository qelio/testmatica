from unittest.mock import AsyncMock
from uuid import UUID, uuid4, uuid5

from sqlalchemy import select

from app.deps import db, schedule
from app.models import Assignment, Exam, ExamItem, Task, Test as Quiz
from .conftest import bearer, outbox, student
from .test_assignments import group_of, make_tasks


async def setup(client, fakes, size=12):
    owner = uuid4()
    pupils = [uuid4() for _ in range(size)]
    gid = await group_of(fakes, owner, *pupils)
    tasks = await make_tasks(client, owner)
    async with db.sessionmaker() as s, s.begin():
        exam = Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ",
                    items=[ExamItem(number=i, title=str(i)) for i in [1, 2]])
        s.add(exam)
        await s.flush()
        for i, t in enumerate(tasks[:3]):
            task = await s.get(Task, UUID(t["id"]))
            task.exam_item_ids = [exam.items[i % 2].id]
        path = f"/exams/{exam.id}/practice"
    body = dict(request_id=str(uuid4()), group=gid, title="Повторение", grade=10, kind="test",
                selections=[dict(student=str(uid), tasks=[tasks[0 if i % 2 == 0 else 2]["id"], tasks[1]["id"]])
                            for i, uid in enumerate(pupils[:-1])])
    return path, body, owner, pupils, tasks


async def test_issue_and_retry(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    res = await client.get(path, headers=auth, params={"group": body["group"]})
    assert res.status_code == 200 and len(res.json()["tasks"]) == 3
    assert "answer" not in res.json()["tasks"][0]
    res = await client.post(path, headers=auth, json=body)
    assert res.status_code == 201, res.text
    a, = res.json()["assignments"]
    assert (await client.post(path, headers=auth, json=body)).json() == res.json()
    assert (await client.post(path, headers=auth, json=body | {"title": "Изменено"})).status_code == 409
    history = (await client.get(path, headers=auth, params={"group": body["group"]})).json()
    seen = {s["id"]: set(s["seen"]) for s in history["students"]}
    assert not seen[str(pupils[-1])]
    for row in body["selections"]:
        assert seen[row["student"]] == set(row["tasks"])
    assert (await client.post(path, headers=auth, json=body | {"request_id": str(uuid4())})).status_code == 409
    assert len(await outbox("assessment.assignment.created")) == 1
    for i, uid in enumerate(pupils):
        target = a
        attempt = await client.post(f"/assignments/{target}/start", headers=student(uid))
        if i == 11:
            assert not attempt.is_success
        else:
            assert attempt.is_success, attempt.text
            assert [x["task"]["id"] for x in attempt.json()["tasks"]] == body["selections"][i]["tasks"]
    assert not (await client.post(f"/assignments/{a}/start", headers=student(uuid4()))).is_success


async def test_validation(client, fakes, monkeypatch):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    for auth in (student(pupils[0]), bearer(uuid4())):
        assert not (await client.get(path, headers=auth, params={"group": body["group"]})).is_success
        assert not (await client.post(path, headers=auth, json=body)).is_success
    row = body["selections"][0]
    for entry in [row | dict(student=str(uuid4())), row | dict(tasks=[tasks[3]["id"]]),
                  row | dict(tasks=[tasks[0]["id"], tasks[2]["id"]])]:
        bad = body | dict(selections=body["selections"][:10]+[entry])
        assert not (await client.post(path, headers=bearer(owner), json=bad)).is_success
    hw = body | dict(kind="homework", lesson=str(uuid4()))
    lesson = dict(group_id=body["group"], status="scheduled")
    for item in (lesson | dict(group_id=str(uuid4())), lesson | dict(status="cancelled")):
        monkeypatch.setattr(schedule, "get", AsyncMock(return_value=item))
        assert (await client.post(path, headers=bearer(owner), json=hw)).status_code == 409
    async with db.sessionmaker() as s:
        assert not (await s.scalar(select(Assignment)))
        assert not (await s.scalar(select(Quiz)))
    monkeypatch.setattr(schedule, "get", AsyncMock(return_value=lesson))
    assert (await client.post(path, headers=bearer(owner), json=hw)).is_success


async def test_local_suggestions(client, fakes, monkeypatch):
    import json
    import httpx
    from app.config import settings
    from app.skill_suggestion import ENDPOINT
    path, body, owner, pupils, tasks = await setup(client, fakes)
    async with db.sessionmaker() as s:
        item = (await s.get(Task, UUID(tasks[0]["id"]))).exam_item_ids[0]
    url = path + "/skills"
    payload = dict(item=str(item), statement="Есть таблица. Найдите кратчайший путь. ![](https://example.org/a)")
    auth = bearer(owner)
    monkeypatch.setattr(settings, "environment", "prod")
    assert (await client.post(url, headers=auth, json=payload)).status_code == 404
    monkeypatch.setattr(settings, "environment", "dev")
    assert not (await client.post(url, headers=student(pupils[0]), json=payload)).is_success
    assert (await client.post(url, headers=auth, json=payload | dict(item=str(uuid4())))).status_code == 422
    answer = dict(skills=["кратчайший путь"], evidence=2)
    async def fake(self, url, **kwargs):
        assert url == ENDPOINT
        content = kwargs["json"]["messages"][-1]["content"]
        assert "example.org" not in content and str(owner) not in content
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"message": {"content": json.dumps(answer)}})
    monkeypatch.setattr(httpx.AsyncClient, "post", fake)
    async def check():
        return (await client.request("POST", url, headers=auth, json=payload)).json()
    assert (await check())["evidence"] == "Найдите кратчайший путь."
    answer["evidence"] = 10
    assert not (await check())["skills"]
    answer.update(evidence=1, skills=["выдумка"])
    assert not (await check())["skills"]
    assert not (await client.request("POST", url, headers=auth, json=payload | dict(
        statement="Ответьте по рисунку."))).json()["skills"]


def test_skill_checks():
    from app.skill_suggestion import refine
    assert refine("ege", 5, "К записи дописывают цифру.", [
        "замена цифр", "приписывание разрядов"]) == ["приписывание разрядов"]
    assert refine("oge", 10, "Переведите десятичное число 37 в восьмеричную систему.",
                  ["перевод в десятичную систему"]) == ["перевод из десятичной системы"]
    assert set(refine("ege", 7, "По каналу передают фото 600 × 800 пикселей.", ["передача данных"])) == {
        "растровое изображение", "передача данных"}


def individual(body, pupil, *tasks):
    return body | dict(request_id=str(uuid4()), selections=[dict(student=str(pupil), tasks=list(tasks))])


async def test_versions_and_atomic_retry(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    bank = (await client.get(path, headers=auth, params={"group": body["group"]})).json()
    revisions = {t["id"]: t["revision"] for t in bank["tasks"]}
    for row in body["selections"]:
        row["versions"] = {key: revisions[key] for key in row["tasks"]}
    changed = tasks[2]["id"]
    async with db.sessionmaker() as s, s.begin():
        (await s.get(Task, UUID(changed))).statement = "Обновлённое условие"
    res = await client.post(path, headers=auth, json=body)
    assert res.status_code == 409 and res.json()["error"]["code"] == "bank_changed"
    async with db.sessionmaker() as s:
        assert not await s.scalar(select(Assignment)) and not await s.scalar(select(Quiz))
    assert not await outbox("assessment.assignment.created")
    assert not (await client.post(path, headers=auth, json=body | dict(
        selections=[body["selections"][0] | dict(versions={})]))).is_success
    fresh = (await client.get(path, headers=auth, params={"group": body["group"]})).json()
    updates = {t["id"]: t["revision"] for t in fresh["tasks"]}
    assert revisions[changed] != updates[changed]
    for row in body["selections"]:
        row["versions"] = {key: updates[key] for key in row["tasks"]}
    import asyncio
    first, repeat = await asyncio.gather(*(client.post(path, headers=auth, json=body) for _ in range(2)))
    assert first.is_success and first.json() == repeat.json()
    for row in body["selections"]:
        row["versions"] = dict(reversed(list(row["versions"].items())))
    assert (await client.post(path, headers=auth, json=body)).json() == first.json()
    assert len(await outbox("assessment.assignment.created")) == 1


async def test_copies_in_different_batches_are_never_sent_twice(client, fakes):
    import asyncio
    path, body, owner, pupils, tasks = await setup(client, fakes)
    a, b = tasks[0]["id"], tasks[2]["id"]
    async with db.sessionmaker() as s, s.begin():
        (await s.get(Task, UUID(a))).statement = "Выбери \n вариант Й"
        (await s.get(Task, UUID(b))).statement = " Выбери\tвариант\xa0И\u0306 "
    auth = bearer(owner)
    results = await asyncio.gather(*(client.post(path, headers=auth, json=individual(body, pupils[0], k))
                                     for k in (a, b)))
    assert sorted(r.status_code for r in results) == [201, 409]
    assert len(await outbox("assessment.assignment.created")) == 1
    winner, copy = (a, b) if results[0].is_success else (b, a)
    async with db.sessionmaker() as s, s.begin():
        # Снятие оригинала после выдачи не должно разрешать клон.
        task = await s.get(Task, UUID(winner))
        task.status = "removed"
        task.statement = "Условие больше не выдаётся"
    bank = (await client.get(path, headers=auth, params={"group": body["group"]})).json()
    assert winner not in {t["id"] for t in bank["tasks"]} | bank["known"].keys()
    blocked = {s["id"]: s["blocked"] for s in bank["students"]}
    assert blocked[str(pupils[0])] == [copy] and blocked[str(pupils[1])] == []
    res = await client.post(path, headers=auth, json=individual(body, pupils[0], copy))
    assert res.status_code == 409 and res.json()["error"]["code"] == "already_issued"
    assert (await client.post(path, headers=auth, json=individual(body, pupils[1], copy))).is_success


async def test_history_is_specific_to_owner_and_variant(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    colleague = uuid4()
    fakes.groups[body["group"]]["shares"] = {str(colleague): ["class_works"]}
    async with db.sessionmaker() as s, s.begin():
        stored = [await s.get(Task, UUID(t["id"])) for t in tasks]
        stored[0].status = "published"
        stored[2].exam_item_ids = [stored[0].exam_item_ids[0], stored[1].exam_item_ids[0]]
        stored[3].exam_item_ids = [stored[1].exam_item_ids[0]]
        stored[3].status = "removed"
    auth = bearer(owner)
    body["selections"] = [dict(student=str(pupils[i]), tasks=[tasks[i]["id"]]) for i in [0, 1]]
    assert (await client.post(path, headers=auth, json=body)).is_success
    for t in tasks[2:]:
        assert (await client.post(path, headers=auth, json=individual(body, pupils[2], t["id"]))).status_code == 409
    params = {"group": body["group"]}
    own = (await client.get(path, headers=auth, params=params)).json()
    assert {t["id"] for t in own["tasks"]} == {t["id"] for t in tasks[:2]}
    seen = {s["id"]: s["seen"] for s in own["students"]}
    assert seen[str(pupils[0])] == [tasks[0]["id"]] and seen[str(pupils[1])] == [tasks[1]["id"]]
    other = (await client.get(path, headers=bearer(colleague), params=params)).json()
    assert not other["known"] and all(not s["seen"] and not s["blocked"] for s in other["students"])
    assert [t["id"] for t in other["tasks"]] == [tasks[0]["id"]]
    assert not (await client.post(path, headers=bearer(colleague), json=individual(
        body, pupils[0], tasks[1]["id"]))).is_success
    assert (await client.post(path, headers=bearer(colleague), json=individual(
        body, pupils[0], tasks[0]["id"]))).is_success


async def test_variable_lengths_and_snapshots(client, fakes):
    from app.models import TaskProfile
    from .conftest import INTERNAL
    from .test_assignments import answer

    path, body, owner, pupils, tasks = await setup(client, fakes)
    a, b = tasks[0]["id"], tasks[1]["id"]
    async with db.sessionmaker() as s, s.begin():
        task = await s.get(Task, UUID(b))
        task.tags = ["Личные заметки"]
        s.add(TaskProfile(task_id=task.id, item_id=task.exam_item_ids[0], source="rules", skills=["сравнение"]))
    body["selections"] = [dict(student=str(pupils[0]), tasks=[b]), dict(student=str(pupils[1]), tasks=[a, b])]
    result = await client.post(path, headers=bearer(owner), json=body)
    aid = result.json()["assignments"][0]
    for index in range(2):
        pupil = pupils[index]
        auth = student(pupil)
        detail = (await client.get(f"/assignments/{aid}", headers=auth)).json()
        assert detail["tasks_count"] == detail["max_score"] == index+1
        assert not detail["variants"] and not detail.get("practice_batch_id")
        attempt = (await client.post(f"/assignments/{aid}/start", headers=auth)).json()
        assert "passport" not in str(attempt) and "practice_exact" not in str(attempt)
        await answer(client, attempt, tasks[1], pupil, text="3.5")
        done = (await client.post(f"/attempts/{attempt['id']}/submit", headers=auth)).json()
        assert done["score"] == 1 and done["max_score"] == index+1
        assert done["percent"] == 100 / (index+1)
    async with db.sessionmaker() as s, s.begin():
        task = await s.get(Task, UUID(b))
        await s.delete(await s.get(TaskProfile, (task.id, task.exam_item_ids[0])))
        task.statement = "Новое условие"
        task.exam_item_ids = []
    summary = await client.get("/internal/learning/classes", headers=INTERNAL,
                               params={"group": body["group"], "viewer": str(owner)})
    assert summary.is_success
    for row in summary.json()["rows"]:
        label = next(t for t in row["tasks"] if t["id"] == b)["passport"]
        assert label["skills"] == ["сравнение"] and label["number"] == 2 and label["id"] == b
        assert not label["tags"] and not label["topic"]
        assert not set(label).intersection({"title", "statement", "answers", "tests", "explanation"})
    assert "Личные заметки" not in summary.text and "Новое условие" not in summary.text
    personal = await client.get("/internal/learning", headers=INTERNAL,
                                params=dict(student=str(pupils[0]), viewer=str(pupils[0]), teacher=False))
    assert personal.is_success and personal.json() and "passport" not in personal.text


async def test_ranked_bank_preserves_rare_skills(client, fakes):
    from app.models import TaskProfile

    path, body, owner, pupils, tasks = await setup(client, fakes)
    async with db.sessionmaker() as s, s.begin():
        ref = (await s.get(Task, UUID(tasks[0]["id"]))).exam_item_ids[0]
        rare = Task(title="Редкая операция", statement="Особое условие", type="short",
                    owner_id=uuid4(), status="published", exam_item_ids=[ref])
        s.add(rare)
        await s.flush()
        s.add(TaskProfile(task_id=rare.id, item_id=ref, source="rules", skills=["отдельный случай"]))
        rare_id = str(rare.id)
        s.add_all(Task(title="Повтор", statement=f"Вычислите {i % 60}", type="short", owner_id=owner,
                       exam_item_ids=[ref]) for i in range(500))
    auth = bearer(owner)
    async def get():
        res = await client.get(path, headers=auth, params={"group": body["group"]})
        assert res.is_success, res.text
        return [r for r in res.json()["tasks"] if r["number"] == 1 and r["level"] == 1]
    pool = await get()
    assert len(pool) == len({t["exact"] for t in pool}) == 40
    assert rare_id in {t["id"] for t in pool}
    # Если весь класс получил одну задачу, её копии тоже не должны занимать место в выдаче.
    chosen = next(t for t in pool if t["title"] == "Повтор")
    body["selections"] = [dict(student=str(p), tasks=[chosen["id"]]) for p in pupils]
    assert (await client.post(path, headers=auth, json=body)).is_success
    assert chosen["exact"] not in {t["exact"] for t in await get()}


async def test_removal_does_not_reopen_request_key(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    result = await client.post(path, headers=auth, json=body)
    first, = result.json()["assignments"]
    assert (await client.delete(f"/assignments/{first}", headers=auth)).is_success
    retry = await client.post(path, headers=auth, json=body | {"selections": body["selections"][:1]})
    assert retry.status_code == 409 and retry.json()["error"]["code"] == "request_changed"
    assert len(await outbox("assessment.assignment.created")) == 1


async def test_other_exam_and_new_number_rejected(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    bank = (await client.get(path, headers=auth, params={"group": body["group"]})).json()
    task = bank["tasks"][0]
    request = individual(body, pupils[0], task["id"])
    request["selections"][0]["versions"] = {task["id"]: task["revision"]}
    async with db.sessionmaker() as s, s.begin():
        current = await s.get(Task, UUID(task["id"]))
        original = await s.get(ExamItem, current.exam_item_ids[0])
        original.number = 5
        other = Exam(kind="oge", subject_id=uuid4(), subject_name="Информатика", title="ОГЭ",
                     items=[ExamItem(number=5, title="Другое задание")])
        s.add(other)
        await s.flush()
        oge = f"/exams/{other.id}/practice"
    for endpoint in [path, oge]:
        result = await client.post(endpoint, headers=auth, json=request)
        assert result.status_code == 409 and result.json()["error"]["code"] == "bank_changed"
    assert not await outbox("assessment.assignment.created")


async def test_other_teacher_and_module_work_block_copies_without_exposing_originals(client, fakes):
    from app.models import Submission

    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    async with db.sessionmaker() as s, s.begin():
        current = await s.get(Task, UUID(tasks[0]["id"]))
        original = await s.get(Task, UUID(tasks[3]["id"]))
        original.owner_id = uuid4()
        original.statement = "  " + current.statement + "\n"
        for pupil, task in [(pupils[0], original), (pupils[1], current)]:
            s.add(Submission(student_id=pupil, task_id=task.id, context_type="practice",
                             context_id=uuid4(), status="incorrect", answer={"text": "не знаю"}))
    result = await client.get(path, headers=auth, params={"group": body["group"]})
    assert result.status_code == 200 and tasks[3]["id"] not in result.text
    data = result.json()
    assert not data["known"]
    by_id = {row["id"]: row for row in data["students"]}
    assert tasks[0]["id"] in by_id[str(pupils[0])]["blocked"]
    assert tasks[0]["id"] in by_id[str(pupils[1])]["seen"]
    for pupil in pupils[:2]:
        denied = await client.post(path, headers=auth, json=individual(body, pupil, tasks[0]["id"]))
        assert denied.status_code == 409 and denied.json()["error"]["code"] == "already_issued"
    assert (await client.post(path, headers=auth, json=individual(body, pupils[2], tasks[0]["id"]))).is_success


async def test_monitoring_for_all_parts(client, fakes, monkeypatch):
    from app.config import settings
    from .conftest import BASIC_TEACHERS

    path, body, owner, pupils, _ = await setup(client, fakes)
    auth = bearer(owner)
    result = await client.post(path, headers=auth, json=body | {"monitoring": "screen"})
    assert result.json()["error"]["code"] == "plan_required"
    BASIC_TEACHERS.add(str(owner))
    required = body | {"monitoring": "required"}
    result = await client.post(path, headers=auth, json=required)
    assert result.json()["error"]["code"] == "pilot_closed"
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(owner))
    result = await client.post(path, headers=auth, json=required)
    assert result.status_code == 201, result.text
    aid, = result.json()["assignments"]
    for uid in (pupils[0], pupils[10]):
        url = f"/assignments/{aid}"
        info = (await client.get(url, headers=auth)).json()
        assert info["proctoring"] and info["ai_proctoring"] and info["ai_proctoring_required"]
        start = await client.post(url+"/start", headers=student(uid), json={"consent": True})
        assert start.json()["error"]["code"] == "ai_consent_required"
    assert (await client.post(path, headers=auth, json=required)).json() == result.json()
    assert (await client.post(path, headers=auth, json=body)).status_code == 409


async def test_screen_practice_without_ai(client, fakes):
    from .conftest import BASIC_TEACHERS

    path, body, owner, pupils, _ = await setup(client, fakes)
    BASIC_TEACHERS.add(str(owner))
    result = await client.post(path, headers=bearer(owner), json=body | {"monitoring": "screen"})
    assert result.status_code == 201, result.text
    url = "/assignments/" + result.json()["assignments"][0] + "/start"
    assert (await client.post(url, headers=student(pupils[0]))).json()["error"]["code"] == "consent_required"
    started = (await client.post(url, headers=student(pupils[0]), json={"consent": True})).json()
    assert started["proctoring"] and not started["ai_proctoring"]


async def test_exact_minutes_repeated_number_and_subtypes(client, fakes):
    from datetime import datetime

    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    ids = [tasks[i]["id"] for i in [0, 2]]
    async with db.sessionmaker() as s, s.begin():
        for key in ids:
            task = await s.get(Task, UUID(key))
            task.tags = ["шаблон:Кратчайший код", "Заметка"]
    pool = (await client.get(path, headers=auth, params={"group": body["group"]})).json()
    assert [t["subtype"] for t in pool["tasks"] if t["number"] == 1] == ["Кратчайший код"] * 2
    body["selections"] = [dict(student=str(uid), tasks=ids) for uid in pupils[:2]]
    for value in (0, 361, 1.5, True):
        assert (await client.post(path, headers=auth, json=body | {"minutes": value})).status_code == 422
    body["minutes"] = 37
    response = await client.post(path, headers=auth, json=body)
    assert response.status_code == 201, response.text
    assert (await client.post(path, headers=auth, json=body)).json() == response.json()
    assert (await client.post(path, headers=auth, json=body | {"minutes": 38})).status_code == 409
    aid, = response.json()["assignments"]
    for uid in pupils[:2]:
        attempt = (await client.post(f"/assignments/{aid}/start", headers=student(uid))).json()
        assert len(attempt["tasks"]) == 2 and "Кратчайший код" not in str(attempt)
        assert attempt["settings"]["time_limit_s"] == 37 * 60
        assert (datetime.fromisoformat(attempt["ends_at"]) -
                datetime.fromisoformat(attempt["started_at"])).total_seconds() == 37 * 60
        await client.post(f"/attempts/{attempt['id']}/submit", headers=student(uid))
    batch, = (await client.get("/practice-history", headers=auth)).json()
    assert batch["minutes"] == 37 and batch["counts"] == [2]
    report = (await client.get("/practice-history/" + batch["id"], headers=auth)).json()
    assert [r["subtype"] for r in report] == ["Кратчайший код"] * 4


async def test_old_subtype_cannot_follow_changed_or_private_task(client, fakes):
    from app.learning import identity, previous_subtypes

    _, _, owner, _, tasks = await setup(client, fakes)
    key = tasks[0]["id"]
    tags = ["шаблон:длина дороги"]
    family = identity("Пример", tags)[1]
    old = {"tags": {key: {"passport": {"family": family}}}}
    async with db.sessionmaker() as s, s.begin():
        task = await s.get(Task, UUID(key))
        task.tags = tags
        await s.flush()
        assert await previous_subtypes(s, [old], owner) == {(key, family): "длина дороги"}
        assert not await previous_subtypes(s, [old], uuid4())
        task.tags = ["шаблон:сумма длин"]
        await s.flush()
        assert not await previous_subtypes(s, [old], owner)


async def test_hundredth_personal_variant(client, fakes):
    path, body, owner, pupils, _ = await setup(client, fakes, size=101)
    result = await client.post(path, headers=bearer(owner), json=body)
    assert result.status_code == 201, result.text
    assignment, = result.json()["assignments"]
    attempt = await client.post(f"/assignments/{assignment}/start", headers=student(pupils[99]))
    assert attempt.is_success, attempt.text
    assert [t["task"]["id"] for t in attempt.json()["tasks"]] == body["selections"][99]["tasks"]
    assert len(await outbox("assessment.assignment.created")) == 1


async def test_legacy_parts_retry(client, fakes):
    from app.api.practice import Issue

    path, body, owner, _, _ = await setup(client, fakes)
    exam_id = UUID(path.split("/")[2])
    batch = uuid5(owner, "practice/" + body["request_id"])
    payload = Issue(**body).model_dump_json(exclude={
        "monitoring": True, "minutes": True, "selections": {"__all__": {"versions"}}})
    signature = uuid5(batch, str(exam_id) + payload)
    ids = [uuid5(batch, str(i)) for i in range(2)]
    async with db.sessionmaker() as s, s.begin():
        s.add(Quiz(id=signature, owner_id=owner, practice_exam_id=exam_id, title="Личный вариант"))
        await s.flush()
        for i, key in enumerate(ids):
            s.add(Assignment(id=key, teacher_id=owner, test_id=signature if not i else None,
                             practice_exam_id=exam_id, practice_batch_id=batch, title="Старая выдача",
                             test_title="Тренировка", kind="test", target_type="group",
                             target_id=UUID(body["group"]), target_title="Класс", settings={}, items=[]))
    auth = bearer(owner)
    result = await client.post(path, headers=auth, json=body)
    assert result.json() == {"assignments": list(map(str, ids))}
    async with db.sessionmaker() as s, s.begin():
        await s.delete(await s.get(Assignment, ids[1]))
    assert (await client.post(path, headers=auth, json=body)).status_code == 409
    assert not await outbox("assessment.assignment.created")
