from unittest.mock import AsyncMock
from uuid import UUID, uuid4

from sqlalchemy import select
from testmatica_common.errors import ApiError
from testmatica_common.messaging import Envelope

from app import profiles
from app.config import settings
from app.deps import db
from app.models import Exam, ExamItem, TaskProfile
from .conftest import SHORT, bearer, outbox, student
from .test_assignments import group_of


async def create(client, owner, multi=False):
    async with db.sessionmaker() as s, s.begin():
        exam = Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ",
                    items=[ExamItem(number=n, title=str(n)) for n in (9, 18)])
        s.add(exam)
        await s.flush()
        path = f"/exams/{exam.id}/practice"
        ids = [str(i.id) for i in exam.items]
    body = SHORT | dict(statement="В строке все числа различны. Сколько строк содержат нечётные числа?",
                        exam_item_ids=ids if multi else ids[:1], tags=[])
    reply = await client.post("/tasks", headers=bearer(owner), json=body)
    assert reply.is_success, reply.text
    return path, reply.json()["id"], body


async def deliver(payload):
    async with db.sessionmaker() as s, s.begin():
        await profiles.analyze(Envelope.model_validate(payload), s)


async def test_auto_profile(client, fakes, monkeypatch):
    monkeypatch.setattr(settings, "environment", "dev")
    owner, pupil = uuid4(), uuid4()
    group = await group_of(fakes, owner, pupil)
    path, key, body = await create(client, owner)
    url = path + "/catalog"
    assert (await client.get(url, headers=student(pupil))).status_code == 403
    assert (await client.get(url, headers=bearer(uuid4()))).json()["total"] == 0
    auth = bearer(owner)
    cat = await client.get(url, headers=auth, params=dict(number=9, task=key))
    assert cat.is_success, cat.text
    item = cat.json()["items"][0]
    assert item["source"] == "rules" and "чётность" in item["skills"]
    assert "answers" not in item
    first, = await outbox(profiles.QUEUE)
    assert set(first["data"]) == {"task", "item", "revision"}
    updated = body | dict(statement="Найдите среднее арифметическое по строке таблицы.")
    assert (await client.put("/tasks/"+key, json=updated, headers=auth)).is_success
    model = AsyncMock(return_value=dict(skills=["среднее арифметическое", "выдумка"]))
    monkeypatch.setattr(profiles, "suggest", model)
    await deliver(first)
    model.assert_not_called()
    _, second = await outbox(profiles.QUEUE)
    await deliver(second)
    result = await client.get(path, headers=auth, params={"group": group})
    task = result.json()["tasks"][0]
    assert task["tags"] == [] and task["skills"] == ["среднее арифметическое"] and task["source"] == "model"
    assert (await client.post("/tasks/"+key+"/copy", headers=auth)).is_success
    assert len(await outbox(profiles.QUEUE)) == 3
    assert (await client.put("/tasks/"+key, json=updated | dict(exam_item_ids=[]), headers=auth)).is_success
    assert (await client.get(url, params=dict(task=key), headers=auth)).json()["total"] == 0
    async with db.sessionmaker() as s:
        assert await s.scalar(select(TaskProfile).where(TaskProfile.task_id == UUID(key))) is None


async def test_queue_and_retry(client, fakes, monkeypatch):
    monkeypatch.setattr(settings, "environment", "dev")
    owner = uuid4()
    path, key, _ = await create(client, owner, multi=True)
    assert (await client.get(path+"/catalog", headers=bearer(owner))).json()["total"] == 2
    await profiles.maintain()
    jobs = await outbox(profiles.QUEUE)
    assert len(jobs) == 2
    monkeypatch.setattr(profiles, "suggest", AsyncMock(side_effect=ApiError(503,"offline","Занято")))
    await deliver(jobs[0])
    async with db.sessionmaker() as s:
        profile = await s.scalar(select(TaskProfile).where(TaskProfile.retries == 1))
        assert profile.retry_at and profile.task_id == UUID(key)


async def test_no_local_model_outside_dev(client, fakes, monkeypatch):
    monkeypatch.setattr(settings, "environment", "prod")
    owner = uuid4()
    path, _, _ = await create(client, owner)
    assert (await client.get(path+"/catalog", headers=bearer(owner))).json()["items"][0]["skills"]
    assert not await outbox(profiles.QUEUE)


def test_short_mask():
    assert profiles.initial("oge", 12, "Найдите файлы по маске *.txt") == ["маска имени"]


async def test_existing_tasks_and_automatic_files(client, fakes, monkeypatch):
    from .test_practice import setup
    monkeypatch.setattr(settings, "environment", "dev")
    path, body, owner, _, tasks = await setup(client, fakes)
    await profiles.maintain()
    await profiles.maintain()
    assert len(await outbox(profiles.QUEUE)) == 3
    keys = [uuid4() for _ in range(3)]
    sources = AsyncMock(side_effect=[ApiError(404,"wrong_owner","Чужой файл"),[{"image":"a"}],[{"image":"b"}]])
    model = AsyncMock(return_value={"skills":["кратчайший путь"]})
    monkeypatch.setattr(profiles,"load_sources",sources)
    monkeypatch.setattr(profiles,"suggest",model)
    async with db.sessionmaker() as s,s.begin():
        task = await s.get(profiles.Task, UUID(tasks[0]["id"]))
        task.statement = "Найдите кратчайший путь. " + " ".join(
            f"![Схема](/api/media/files/{key}/content)" for key in keys)
        await profiles.sync(s,task)
    await deliver((await outbox(profiles.QUEUE))[-1])
    assert model.call_args.args[-1] == [{"image":"a"},{"image":"b"}]
    assert all(call.args[-1] == owner for call in sources.call_args_list)
    cat = await client.get(path+"/catalog", headers=bearer(owner), params={"task":tasks[0]["id"]})
    assert cat.json()["items"][0]["files"] == 2
