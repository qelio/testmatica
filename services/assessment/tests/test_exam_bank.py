from uuid import UUID, uuid4

from app.deps import db
from app.models import PUBLISHED, Task, Topic
from .conftest import SHORT, bearer, student
from .test_profiles import create


async def test_family_counts_are_scoped_and_match_tag_search(client):
    teacher, other = uuid4(), uuid4()
    _, first, body = await create(client, teacher, multi=True)
    a, b = body["exam_item_ids"]
    auth = bearer(teacher)
    async with db.sessionmaker() as s, s.begin():
        task = await s.get(Task, UUID(first))
        task.tags = ["шаблон:пары", "обычный тег", "навык:делимость"]
        task.status = PUBLISHED
    for owner, family in [(teacher, "пары"), (teacher, "тройки"), (other, "скрытый")]:
        r = await client.post("/tasks", headers=bearer(owner), json=body | dict(
            exam_item_ids=[a], tags=["шаблон:" + family, "обычный тег"]
        ))
        assert r.is_success, r.text
    for scope, expected in [("public", {"пары": 1}), ("mine", {"пары": 2, "тройки": 1})]:
        index = (await client.get("/tasks/exam-index", params={"scope": scope}, headers=auth)).json()
        assert index[a]["families"] == expected
        assert index[a]["count"] == sum(expected.values())
        assert index[b]["families"] == {"пары": 1}
        for family, count in expected.items():
            params = dict(scope=scope, bank="exam", exam_item_id=a, tag="шаблон:" + family)
            page = (await client.get("/tasks", params=params, headers=auth)).json()
            assert page["total"] == count
    assert (await client.get("/tasks/exam-index", headers=student(uuid4()))).status_code == 403


async def test_partition_and_profiles(client):
    owner = uuid4()
    auth = bearer(owner)
    path, key, data = await create(client, owner, multi=True)
    exam_id = path.split("/")[2]
    items = data["exam_item_ids"]
    ordinary = (await client.post("/tasks", headers=auth, json=SHORT)).json()["id"]

    async def page(**params):
        result = await client.get("/tasks", headers=auth, params=dict(scope="mine", full=True, **params))
        assert result.is_success, result.text
        return result.json()

    assert (await page(limit=1))["total"] == 2
    general = await page(bank="general")
    assert general["total"] == 1 and general["items"][0]["id"] == ordinary
    assert (await page(bank="general", exam_item_id=items[0]))["total"] == 0
    assert (await page(bank="exam", exam_id=uuid4()))["total"] == 0
    exam = await page(bank="exam", exam_id=exam_id)
    assert exam["total"] == 1
    passports = exam["details"][0]["passports"]
    assert {p["number"] for p in passports} == {9, 18}
    assert (await page(bank="exam", exam_item_id=items[0], skill="чётность"))["total"] == 1
    assert (await page(bank="exam", exam_item_id=items[1], skill="чётность"))["total"] == 0
    assert (await client.get("/tasks/" + key, headers=auth)).json()["passports"] == passports
    assert (await client.get("/tasks?bank=unknown", headers=auth)).status_code == 422
    assert (await client.get("/tasks?bank=exam", headers=student(uuid4()))).status_code == 403
    assert (await client.get("/tasks?bank=exam&scope=mine", headers=bearer(uuid4()))).json()["total"] == 0
    response = await client.put("/tasks/" + key, headers=auth, json=data | dict(exam_item_ids=[]))
    assert response.is_success
    assert (await page(bank="exam"))["total"] == 0
    assert (await page(bank="general"))["total"] == 2


async def test_public_bank_topics_and_student(client):
    owner = uuid4()
    _, key, _ = await create(client, owner)
    async with db.sessionmaker() as s, s.begin():
        task = await s.get(Task, UUID(key))
        parent = Topic(subject_id=uuid4(), subject_name="Информатика", title="Экзамен")
        s.add(parent)
        await s.flush()
        child = Topic(subject_id=parent.subject_id, subject_name=parent.subject_name, parent_id=parent.id, title="Данные")
        s.add(child)
        await s.flush()
        task.status, task.topic_id = PUBLISHED, child.id
    auth = bearer(uuid4())
    assert (await client.get("/topics?bank=general", headers=auth)).json() == []
    topics = (await client.get("/topics?bank=exam", headers=auth)).json()
    assert {t["title"]: t["count"] for t in topics} == {"Экзамен": 0, "Данные": 1}
    task = (await client.get("/tasks/" + key, headers=student(uuid4()))).json()
    assert "passports" not in task and task["answers"] is None


async def test_index_and_teacher_only_statistics(client, fakes):
    from .test_assignments import answer, assign, group_of, make_test

    teacher, other = uuid4(), uuid4()
    pupils = [uuid4() for _ in range(5)]
    _, key, body = await create(client, teacher)
    item, = body["exam_item_ids"]
    assert (await client.get("/tasks/exam-index", headers=bearer(other))).json() == {}
    index = (await client.get("/tasks/exam-index?scope=mine", headers=bearer(teacher))).json()
    assert index[item]["count"] == 1 and "чётность" in index[item]["skills"]
    async with db.sessionmaker() as s, s.begin():
        task = await s.get(Task, UUID(key))
        task.status = PUBLISHED
    test = await make_test(client, teacher, [{"id": key}])
    group = await group_of(fakes, teacher, *pupils)
    work = await assign(client, teacher, test, target_type="group", target_id=group, max_attempts=None)

    async def submit(pupil, text):
        auth = student(pupil)
        attempt = (await client.post(f"/assignments/{work['id']}/start", headers=auth)).json()
        assert "passports" not in str(attempt)
        assert (await answer(client, attempt, {"id": key}, pupil, text=text)).is_success
        assert (await client.post(f"/attempts/{attempt['id']}/submit", headers=auth)).json()["checked"]

    async def result(user):
        task = (await client.get("/tasks/" + key, headers=bearer(user))).json()
        profile, = task["passports"]
        return profile["students"], profile["percent"]

    for pupil in pupils[:4]:
        await submit(pupil, "3.5")
    assert await result(teacher) == (4, None)
    await submit(pupils[-1], "0")
    assert await result(teacher) == (5, 80)
    await submit(pupils[-1], "3.5")
    assert await result(teacher) == (5, 100)
    assert await result(other) == (0, None)


async def test_student_exam_tab_uses_personal_variant(client, fakes):
    from .test_assignments import assign, group_of, make_test

    teacher, a, b = uuid4(), uuid4(), uuid4()
    _, key, _ = await create(client, teacher)
    auth = bearer(teacher)
    plain = (await client.post("/tasks", headers=auth, json=SHORT)).json()
    group = await group_of(fakes, teacher, a, b)
    exam = await make_test(client, teacher, [{"id": key}])
    ordinary = await make_test(client, teacher, [plain])
    target = dict(target_type="group", target_id=group)
    both = await assign(client, teacher, exam, **target)
    split = await assign(client, teacher, exam, **target, variant_test_ids=[ordinary["id"]],
                         variants={str(a): 1, str(b): 2})
    for uid, expected in [(a, [split["id"], both["id"]]), (b, [both["id"]])]:
        async def ids(params):
            res = await client.get("/assignments", headers=student(uid), params=params)
            assert res.is_success, res.text
            return [r["id"] for r in res.json()]
        assert await ids({"exam": True}) == expected
        assert await ids({"exam": True, "limit": 1}) == expected[:1]
        assert await ids({"exam": False}) == ([] if uid == a else [split["id"]])
        assert len(await ids({})) == 2
