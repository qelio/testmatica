"""Явное обновление стандартного каталога информатики. По умолчанию только проверка."""
import argparse
import asyncio
from collections import Counter

from sqlalchemy import delete, func, select

from app import profiles
from app.deps import db
from app.exam_catalog import DEFAULT_EXAMS
from app.models import CODE, LONG, REMOVED, ROBOT, Exam, ExamItem, ExamMark, Task, TaskProfile

TITLES = {kind: items for kind, _, items in DEFAULT_EXAMS["Информатика"]}


async def align(session, *, apply=False):
    counts = Counter()
    exams = await session.scalars(select(Exam).where(
        Exam.subject_name.in_(["Информатика", "Информатика и ИКТ"])
    ).order_by(Exam.id).with_for_update())
    for exam in exams:
        items = {item.number: item for item in await session.scalars(select(ExamItem).where(
            ExamItem.exam_id == exam.id).with_for_update())}
        number = 12 if exam.kind == "ege" else 15
        old = items.get(number)
        if not old:
            continue
        if exam.kind == "ege":
            if old.title == "Исполнитель Редактор":
                counts["Переименование ЕГЭ №12"] += 1
                if apply:
                    old.title = TITLES["ege"][11]
            continue
        if old.title != "Алгоритм для Робота или программа":
            continue
        target = items.get(16)
        if target and target.title != TITLES["oge"][15]:
            counts["Пропущено из-за нестандартного №16"] += 1
            continue
        tasks = list(await session.scalars(select(Task).where(
            Task.exam_item_ids.contains([old.id])).order_by(Task.id).with_for_update()))
        # В старых работах ответ для Робота могли сдавать текстом или файлом.
        # Оставляем его под №15 только при однозначном начале условия.
        if any(t.type not in {CODE, ROBOT} and not (
            t.type == LONG and t.statement.lstrip().startswith("Исполнитель Робот умеет перемещаться по лабиринту")
        ) for t in tasks):
            counts["Пропущено из-за неоднозначного типа ответа"] += 1
            continue
        counts["Разделение ОГЭ №15 и №16"] += 1
        counts["Отметки на исходном номере"] += await session.scalar(
            select(func.count()).select_from(ExamMark).where(ExamMark.item_id == old.id))
        if apply:
            old.title = TITLES["oge"][14]
            if not target:
                target = ExamItem(exam_id=exam.id, number=16, title=TITLES["oge"][15])
                session.add(target)
                await session.flush()
        for task in tasks:
            if task.type != CODE:
                continue
            counts["Задачи с кодом для переноса в №16"] += 1
            if not apply:
                continue
            task.exam_item_ids = list(dict.fromkeys(target.id if i == old.id else i for i in task.exam_item_ids))
            # Остальные паспорта и авторские метки остаются неизменными.
            await session.execute(delete(TaskProfile).where(
                TaskProfile.task_id == task.id, TaskProfile.item_id == old.id))
            if task.status != REMOVED:
                await profiles.stage(session, task, target, exam.kind, exam.subject_name)
    return counts


async def main(apply):
    async with db.sessionmaker() as session, session.begin():
        counts = await align(session, apply=apply)
    print("Обновление завершено" if apply else "Предварительная проверка")
    for title, count in counts.items():
        print(title, count, sep=" — ")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Применить изменения одной транзакцией")
    asyncio.run(main(parser.parse_args().apply))
