from types import SimpleNamespace
from uuid import UUID, uuid4

from app import checker
from app.answer_layout import layout
from app.deps import db
from app.models import Task

from .conftest import SHORT, link, student
from .test_assignments import answer, assign, make_test
from .test_exams import catalog, make_task


def test_fields():
    def form(number, value, mode="exact", statement="", kind="ЕГЭ"):
        task = SimpleNamespace(
            type="short",
            subject_name="Информатика",
            statement=statement,
            answers=[dict(mode=mode, value=value)],
        )
        return layout(
            task,
            [SimpleNamespace(label=f"{kind} №{number}", exam_subject="Информатика")],
        )

    for number in range(1, 28):
        assert form(number, "0012") is None
    for number in (17, 18, 20, 26, 27):
        assert form(number, "0 -17") == "pair"
        assert form(number, r"^\D*3\D+41\D*$", "regex") == "pair"
        assert form(number, "3 41", kind="ОГЭ") is None
    assert form(20, "713", statement="Два значения") == "pair"
    assert form(20, "713", statement="Без разделительных знаков") == "pair"
    assert form(18, "300", statement="Найдите максимальное значение") is None
    assert form(25, "1 2\n3 4") == form(25, "1 2 " * 11) == "pairs"
    assert form(25, r"^\D*3\D+4\D+56\D*$", "regex") == "column"
    assert form(25, r"[0-9]{2}", "regex") is None
    assert form(27, "1 2 3 4") == "files"
    task = SimpleNamespace(answers=[dict(mode="exact", value="001 21\n3 4")])
    assert checker.check_short(task, "001\t21\n3\t4")
    for value in ("001\t—\n3\t4", "001\t21\n4\t3", "1\t21\n3\t4"):
        assert not checker.check_short(task, value)


async def test_attempt_fields(client):
    owner, pupil = uuid4(), uuid4()
    await link(owner, pupil)
    items = (await catalog(client, owner))["ЕГЭ · Информатика"]["items"]
    tasks = []
    for number, statement, key in [
        (20, "Запишите два значения", "713"),
        (25, "Найдите пары", "10 3\n14 7"),
        (3, "Сумма", "713"),
    ]:
        tasks.append(
            await make_task(
                client,
                owner,
                SHORT | dict(statement=statement, answers=[dict(value=key)]),
                items[number - 1],
            )
        )
    quiz = await make_test(client, owner, tasks)
    a = await assign(
        client, owner, quiz, target_type="student", target_id=str(pupil), kind="test"
    )
    async with db.sessionmaker() as s, s.begin():
        for t, name in zip(
            tasks, [None, "Информатика - ЕГЭ", "Информатика"], strict=True
        ):
            (await s.get(Task, UUID(t["id"]))).subject_name = name
    auth = student(pupil)
    start = (await client.post(f"/assignments/{a['id']}/start", headers=auth)).json()
    assert [r["task"].get("answer_layout") for r in start["tasks"]] == [
        "pair",
        "pairs",
        None,
    ]
    assert all("exam_subject" not in r["task"]["exam_items"][0] for r in start["tasks"])
    assert all(r["task"]["answers"] is None for r in start["tasks"])
    for task, text in zip(tasks, ["7\t13", "10\t3\n14\t7", "7\t13"], strict=True):
        assert (await answer(client, start, task, pupil, text=text)).is_success
    path = "/attempts/" + start["id"]
    result = (await client.post(path + "/submit", headers=auth)).json()
    assert [t["earned"] for t in result["tasks"]] == [1, 1, 0]
