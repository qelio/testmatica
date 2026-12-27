"""Локальная сверка банка. Выводит только номера и признаки. Не изменяет задачи и паспорта."""
import argparse
import asyncio
import json
from uuid import UUID

from sqlalchemy import any_, select
from testmatica_common.errors import ApiError

from app.config import settings
from app.deps import db
from app.models import Exam, ExamItem, REMOVED, Task, TaskProfile
from app.profiles import computing
from app.skill_sources import LINK, load_sources
from app.skill_suggestion import SKILLS, suggest

# Для диагностики задач вне экзамена. Экзаменационные привязки не создаём.
GENERAL = [
    "имена переменных", "арифметические операции", "присваивание", "трассировка программы",
    "ввод целого числа", "форматирование вывода", "сумма ряда", "цикл со счётчиком", "цикл с условием",
    "сумма по условию", "подсчёт значений", "обработка последовательности", "чётность", "делимость",
    "бинарный поиск", "сложность алгоритма", "препятствия", "закрашивание клеток", "маршрут робота",
    "фильтрация записей", "связи таблиц", "агрегация по условию", "минимум и максимум",
    "экстремальная сумма", "перевод в десятичную систему", "зависимости процессов",
    "параллельное выполнение", "критический путь", "сортировка", "поиск подстроки",
]


async def main(extra, snapshot):
    if settings.environment != "dev":
        raise RuntimeError("Проверка разрешена только в локальном режиме")
    query = (select(Task.number, Task.statement, Task.owner_id, Exam.kind, ExamItem.number, TaskProfile.skills, Exam.subject_name)
             .select_from(Task).outerjoin(ExamItem, ExamItem.id == any_(Task.exam_item_ids))
             .outerjoin(Exam, Exam.id == ExamItem.exam_id)
             .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == ExamItem.id))
             .where(Task.status != REMOVED).order_by(Task.number, ExamItem.id))
    if extra:
        query = query.where(Task.number.in_(extra), ExamItem.id.is_(None))
        SKILLS["general", 0] = GENERAL
    else:
        query = query.where(ExamItem.id.is_not(None))
    async with db.sessionmaker() as session:
        tasks = (await session.execute(query)).all()
    for code, text, owner, kind, n, saved, subject in sorted(tasks, key=lambda x: bool(LINK.search(x[1]))):
        if not extra and not computing(subject or ""):
            continue
        row = dict(code=code, exam=kind, number=n, saved=saved)
        if not snapshot:
            sources = []
            for token in dict.fromkeys(LINK.findall(text)):
                try:
                    sources.extend(await load_sources(text, [UUID(token)], owner))
                except ValueError:
                    continue
                except ApiError as exc:
                    if exc.status >= 500:
                        raise
                if len(sources) == 2:
                    break
            raw = []
            result = await suggest(kind or "general", n or 0, text, sources, raw=raw)
            row.update(raw=raw, skills=result["skills"], files=len(sources))
        print(json.dumps(row, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--extra", nargs="+", type=int, help="Номера задач без экзаменационной привязки")
    parser.add_argument("--snapshot", action="store_true", help="Только сохранённые паспорта без вызова модели")
    args = parser.parse_args()
    asyncio.run(main(args.extra, args.snapshot))
