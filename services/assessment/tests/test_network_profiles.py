"""Проверка сети для публичных условий. Без реальных заказов и вызовов модели."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from app import profiles
from app.config import settings
from app.deps import db
from app.models import PUBLISHED, BankEntry, Exam, ExamItem, Task, TaskProfile
from app.skill_suggestion import UNKNOWN, public_prompt, verify_profile
from testmatica_common.internal import INTERNAL_HEADER
from testmatica_common.testing import make_envelope

from .conftest import outbox

URL = "/internal/profiles/prompt"
TEXT = "Найдите все строки таблицы, в которых все числа различны. Сравните суммы чётных и нечётных чисел."


@pytest.fixture(autouse=True)
def production(monkeypatch):
    monkeypatch.setattr(settings, "environment", "prod")
    monkeypatch.setattr(settings, "task_profile_compute", True)
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(uuid4()))


async def seed(
    status=PUBLISHED,
    *,
    text=TEXT,
    source=None,
    edition=False,
    multiple=False,
    other=False,
):
    async with db.sessionmaker() as s, s.begin():
        item = ExamItem(number=9, title="Таблицы")
        exam = Exam(
            kind="ege",
            subject_id=uuid4(),
            subject_name="Информатика",
            title="ЕГЭ",
            items=[item],
        )
        s.add(exam)
        await s.flush()
        task = Task(
            owner_id=uuid4(),
            status=status,
            subject_id=uuid4() if other else exam.subject_id,
            exam_item_ids=[item.id, uuid4()] if multiple else [item.id],
            title="АНОНИМНЫЙ_АВТОР",
            statement=text,
            type="short",
            answers=[{"mode": "exact", "value": "СКРЫТЫЙ_ОТВЕТ"}],
            explanation="СЕКРЕТНОЕ_РЕШЕНИЕ",
        )
        s.add(task)
        await s.flush()
        await profiles.sync(s, task)
        if source:
            p = await s.get(TaskProfile, (task.id, item.id))
            p.source = source
        if edition:
            s.add(
                BankEntry(
                    task_id=task.id,
                    edition="test",
                    key="item",
                    digest="a" * 64,
                    original_update=task.updated_at,
                )
            )
        return task.id, item.id


async def dispatch():
    await profiles.maintain()
    payload = (await outbox(profiles.COMPUTE))[-1]
    assert payload["type"] == "compute.profile.enqueue"
    assert set(payload["data"]) == {
        "task",
        "item",
        "revision",
        "digest",
        "expires",
        "choices",
        "fragments",
    }
    return {k: payload["data"][k] for k in ("task", "item", "revision", "digest")}


async def deliver(ref, indices, producer="compute", **kwargs):
    data = {**ref, "indices": indices, "evidence": 1, **kwargs}
    async with db.sessionmaker() as s, s.begin():
        await profiles.accept_result(
            make_envelope("assessment.profile.submit", data, producer=producer), s
        )


async def read(pair):
    async with db.sessionmaker() as s:
        return await s.get(TaskProfile, pair)


async def test_public_roundtrip(client):
    pair = await seed(text=TEXT + " [Файл](/api/media/files/private-id?token=hidden)")
    ref = await dispatch()
    await profiles.maintain()
    assert len(await outbox(profiles.COMPUTE)) == 1
    assert not await outbox(profiles.QUEUE)
    assert (await client.post(URL, json=ref)).status_code == 403
    response = await client.post(
        URL, json=ref, headers={INTERNAL_HEADER: settings.internal_token}
    )
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "no-store"
    )
    prompt = response.json()
    assert set(prompt) == {"exam", "number", "fragments", "choices", "instruction"}
    assert prompt["exam"] == "ege" and prompt["number"] == 9
    assert prompt["choices"][-1] == UNKNOWN
    assert " ".join(prompt["fragments"]) == TEXT
    for secret in (
        "СКРЫТЫЙ_ОТВЕТ",
        "СЕКРЕТНОЕ_РЕШЕНИЕ",
        "АНОНИМНЫЙ_АВТОР",
        "hidden",
        "/api/",
        str(pair[0]),
    ):
        assert secret not in response.text
    indices = [prompt["choices"].index("все числа различны") + 1]
    for extra in ({"producer": "other"}, {"evidence": True}, {"text": "лишнее"}):
        await deliver(ref, indices, **extra)
        assert (await read(pair)).source == "rules"
    await deliver(ref, indices)
    result = await read(pair)
    assert result.source == "model" and result.retry_at is None and result.files == 0
    assert "все числа различны" in result.skills
    await deliver(ref, indices)
    assert (await read(pair)).revision == result.revision


async def test_private_and_editorial_tasks_not_queued(monkeypatch):
    for status in ("private", "pending", "rejected", "removed"):
        await seed(status)
    await seed(source="author")
    await seed(source="model")
    await seed(edition=True)
    await seed(multiple=True)
    await seed(other=True)
    await profiles.maintain()
    assert not await outbox(profiles.COMPUTE)
    await seed()
    monkeypatch.setattr(settings, "task_profile_compute", False)
    await profiles.maintain()
    assert not await outbox(profiles.COMPUTE)


@pytest.mark.parametrize(
    "reason", ["author", "private", "revision", "digest", "disabled", "expires"]
)
async def test_stale_never_delivered_or_applied(client, monkeypatch, reason):
    pair = await seed()
    ref = await dispatch()
    async with db.sessionmaker() as s, s.begin():
        profile = await s.get(TaskProfile, pair)
        if reason == "author":
            profile.source = "author"
        elif reason == "private":
            (await s.get(Task, pair[0])).status = "private"
        elif reason == "revision":
            profile.revision = uuid4()
        elif reason == "digest":
            (await s.get(Task, pair[0])).statement = TEXT + " Изменение."
        elif reason == "disabled":
            monkeypatch.setattr(settings, "task_profile_compute", False)
        else:
            profile.retry_at = datetime.now(UTC) - timedelta(minutes=1)
    response = await client.post(
        URL, json=ref, headers={INTERNAL_HEADER: settings.internal_token}
    )
    assert response.status_code == 404 and "таблицы" not in response.text
    await deliver(ref, [1])
    assert (await read(pair)).revision == profile.revision


async def test_bounded_retries_and_abstention():
    pair = await seed()
    ref = await dispatch()
    for _ in range(3):
        async with db.sessionmaker() as s, s.begin():
            (await s.get(TaskProfile, pair)).retry_at = datetime.now(UTC) - timedelta(
                minutes=1
            )
        await profiles.maintain()
    p = await read(pair)
    assert len(await outbox(profiles.COMPUTE)) == 3
    assert (
        p.source == "rules"
        and p.retry_at is None
        and str(p.revision) != ref["revision"]
    )
    second = await seed()
    ref = await dispatch()
    original = await read(second)
    await deliver(ref, [len(public_prompt("ege", 9, TEXT)["choices"])])
    result = await read(second)
    assert (
        result.source == "rules"
        and result.skills == original.skills
        and result.retry_at is None
    )


def test_strict_prompt_and_indices():
    for value in (
        "Ответ: 925",
        "ФИО: Тест",
        "mail@example.test",
        "Пароль: 9989",
        str(uuid4()),
        "+7(000)123-45-67",
    ):
        assert not public_prompt("ege", 9, TEXT + " " + value)
    prompt = public_prompt("ege", 9, TEXT)
    for indices in (
        [True],
        [0],
        [1, 1],
        [1, 2, 3, 4],
        [1000],
        [1, len(prompt["choices"])],
        ["1"],
    ):
        assert verify_profile(prompt, indices, 1) == []
    for evidence in (True, 0, "1", len(prompt["fragments"]) + 1):
        assert verify_profile(prompt, [1], evidence) == []
