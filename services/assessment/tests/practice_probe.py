"""Замер API в assessment_test с синтетическим банком и 25 получателями.

Запускать отдельно от других тестов сервиса:
docker compose run --rm --no-deps assessment pytest -q -s tests/practice_probe.py

Замер через ASGI учитывает PostgreSQL и сериализацию ответа, но не сетевую передачу,
отрисовку страницы или задержку внешних сервисов. Фиксированного порога времени нет.
"""
from time import perf_counter
from uuid import UUID, uuid4

from sqlalchemy import insert

from app.deps import db
from app.models import Assignment, AssignmentStudent, Exam, ExamItem, Task
from .conftest import bearer
from .test_assignments import group_of


async def test_growth(client, fakes):
    owner = uuid4()
    people = [uuid4() for _ in range(25)]
    group = await group_of(fakes, owner, *people)
    async with db.sessionmaker() as s, s.begin():
        exam = Exam(kind="ege", subject_id=uuid4(), subject_name="Информатика", title="ЕГЭ",
                    items=[ExamItem(number=n+1, title=str(n+1)) for n in range(27)])
        s.add(exam)
        await s.flush()
        path = f"/exams/{exam.id}/practice"
        ids = [uuid4() for _ in range(8005)]
        for start in range(0, len(ids), 500):
            await s.execute(insert(Task), [
                dict(id=ids[i], title=f"Новое задание {i}", statement="Изучите условие. " * 26 + str(i),
                     exam_item_ids=[exam.items[i % 27].id], owner_id=owner, type="short", difficulty=1+(i//27) % 3)
                for i in range(start, min(start+500, len(ids)))])
        for n in range(60):
            s.add(Assignment(teacher_id=owner, target_id=UUID(group), target_title="11М", kind="test",
                             target_type="group", title="Работа", test_title="Урок", max_attempts=1, settings={},
                             items=[dict(task_id=str(k), points=1) for k in ids[27*n:27*n+27]],
                             students=[AssignmentStudent(student_id=p) for p in people]))
    for _ in range(2):
        start = perf_counter()
        res = await client.get(path, params={"group": group}, headers=bearer(owner))
        delta = perf_counter() - start
        assert res.is_success, res.text[:500]
        data = res.json()
        print(f"GET за {delta:.3f} с, {len(res.content)} байт, {len(data['tasks'])} кандидатов")
        assert len(data["tasks"]) == 3240 and len(data["known"]) == 1620
        assert all(len(p["seen"]) == 1620 for p in data["students"])
        assert not {t["id"] for t in data["tasks"]} & set(data["known"])
    versions = {t["id"]: t["revision"] for t in data["tasks"]}
    by_number = [[t["id"] for t in data["tasks"] if t["number"] == n] for n in range(1, 28)]
    selections = []
    for i, pupil in enumerate(people):
        tasks = [pool[i] for pool in by_number]
        selections.append(dict(student=str(pupil), tasks=tasks, versions={k: versions[k] for k in tasks}))
    body = dict(request_id=str(uuid4()), group=group, title="Индивидуально", grade=11, kind="test",
                selections=selections)
    start = perf_counter()
    result = await client.post(path, headers=bearer(owner), json=body)
    print(f"POST за {perf_counter()-start:.3f} с, статус {result.status_code}")
    assert result.is_success, result.text[:500]
    assert len(result.json()["assignments"]) == 3
