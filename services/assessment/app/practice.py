"""Подбор без повторов по фактически выданным вариантам и истории решений ученика."""
from dataclasses import dataclass
from hashlib import sha256
from uuid import UUID

from sqlalchemy import String, Uuid, any_, case, func, literal, or_, select
from sqlalchemy.dialects.postgresql import ARRAY

from .models import PUBLISHED, REMOVED, Assignment, AssignmentStudent, Attempt, Submission, Task, TaskProfile


PER_LEVEL = 40
CATALOG_LEVEL = 120
HISTORY_LIMIT = 2000


def revision(updated_at, item_id, number):
    """Защита от выдачи изменённого задания по устаревшему предпросмотру."""
    return sha256(f"{updated_at.isoformat()}/{item_id}/{number}".encode()).hexdigest()


def available(exam, owner):
    return (Task.exam_item_ids.overlap([x.id for x in exam.items]),
            func.cardinality(Task.exam_item_ids) == 1, Task.status != REMOVED,
            or_(Task.owner_id == owner, Task.status == PUBLISHED))


def _exact():
    # То же выравнивание пробельных символов и NFC, что и в learning.identity.
    # Явный список не зависит от локали PostgreSQL, в том числе для неразрывных пробелов.
    spaces = "\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0\u1680\u2028\u2029\u202f\u205f\u3000"
    spaces += "".join(chr(i) for i in range(0x2000, 0x200B))
    normalized = func.translate(func.normalize(Task.statement), spaces, " " * len(spaces))
    stripped = func.btrim(func.regexp_replace(normalized, " +", " ", "g"))
    return func.encode(func.sha256(func.convert_to(stripped, "UTF8")), "hex")


@dataclass
class History:
    seen: dict[UUID, set[UUID]]
    texts: dict[UUID, set[str]]
    recent: list[UUID]


async def issued(session, owner, members, exam):
    """Состав варианта, пока попытки нет. После старта учитываем и снимок условия."""
    seen = {uid: set() for uid in members}
    texts = {uid: set() for uid in members}
    history = {}
    if not members:
        return History(seen, texts, [])
    variant = func.coalesce(AssignmentStudent.variant, 1) - 1
    items = case((Assignment.variants.is_not(None), Assignment.variants[variant]["items"]), else_=Assignment.items)
    # Не загружаем соседние варианты, ответы, телеметрию и содержимое условий.
    links = (select(AssignmentStudent.student_id, items, Attempt.learning["tags"])
             .select_from(AssignmentStudent).join(Assignment)
             .outerjoin(Attempt, (Attempt.assignment_id == Assignment.id) &
                        (Attempt.student_id == AssignmentStudent.student_id) & (Attempt.number == 1))
             .where(Assignment.teacher_id == owner, AssignmentStudent.student_id.in_(members))
             .order_by(Assignment.created_at.desc(), Assignment.id.desc())
             .execution_options(yield_per=200))
    async for uid, part, tags in await session.stream(links):
        for entry in part or []:
            key = entry["task_id"]
            tid = UUID(key)
            seen[uid].add(tid)
            missing = history.setdefault(tid, set())
            if value := entry.get("practice_exact"):
                texts[uid].add(value)
            elif not (tags or {}).get(key, {}).get("passport"):
                missing.add(uid)
        for key, tag in (tags or {}).items():
            if value := tag.get("passport", {}).get("exact"):
                texts[uid].add(value)
                seen[uid].add(UUID(key))
    # Для прежних назначений без снимка берём доступную версию. Не читаем скрытые условия.
    # UUID передаются одним массивом, чтобы длинная история не превысила лимит параметров.
    query = (select(Task.id, _exact(), Task.exam_item_ids)
             .where(Task.id == any_(literal(list(history), ARRAY(Uuid))),
                    Task.status != REMOVED, or_(Task.owner_id == owner, Task.status == PUBLISHED))
             .execution_options(yield_per=500))
    numbers = {item.id for item in exam.items}
    eligible = set()
    async for tid, exact, refs in await session.stream(query):
        if len(refs) == 1 and refs[0] in numbers:
            eligible.add(tid)
        for uid in history[tid]:
            texts[uid].add(exact)
    # Независимо от преподавателя и группы учитываем начатые попытки и решения
    # в модулях. Не раскрываем чужие задания, имена преподавателей, баллы и ответы.
    # История подбора ограничена, запрет повторов не ограничиваем этим окном.
    attempted = (select(Attempt.student_id, Attempt.task_order, Attempt.learning["tags"])
                 .where(Attempt.student_id.in_(members)).execution_options(yield_per=250))
    previous = {}
    async for uid, order, tags in await session.stream(attempted):
        for key in order or []:
            tid = UUID(key)
            if value := ((tags or {}).get(key, {}).get("passport") or {}).get("exact"):
                texts[uid].add(value)
            if tid not in seen[uid]:
                previous.setdefault(tid, set()).add(uid)
    answers = (select(Submission.student_id, Submission.task_id).distinct()
               .where(Submission.student_id.in_(members)).execution_options(yield_per=500))
    async for uid, tid in await session.stream(answers):
        if tid not in seen[uid]:
            previous.setdefault(tid, set()).add(uid)
    if previous:
        # Из закрытых условий за пределы SQL выходит только отпечаток.
        fingerprints = select(Task.id, _exact()).where(Task.id == any_(literal(list(previous), ARRAY(Uuid))))
        for tid, exact in await session.execute(fingerprints):
            for uid in previous[tid]:
                seen[uid].add(tid)
                texts[uid].add(exact)
    return History(seen, texts, [tid for tid in history if tid in eligible][:HISTORY_LIMIT])


def ranked_tasks(exam, owner, history):
    """По номеру и уровню чередуем наборы навыков. Копии уступают место новым условиям."""
    all_seen = set.intersection(*history.seen.values()) if history.seen else set()
    all_texts = set.intersection(*history.texts.values()) if history.texts else set()
    used_texts = set().union(*history.texts.values()) - all_texts
    pool = (select(Task.id, Task.exam_item_ids[1].label("item"), Task.difficulty,
                   Task.updated_at, (Task.owner_id == owner).label("mine"),
                   func.substring(func.array_to_string(Task.tags, "\n"),
                                  r"(?:^|\n)шаблон:([^\n]+)").label("family"),
                   TaskProfile.skills, _exact().label("exact"))
            .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == Task.exam_item_ids[1]))
            .where(*available(exam, owner))).cte("pool").prefix_with("MATERIALIZED")
    done = or_(pool.c.id == any_(literal(list(all_seen), ARRAY(Uuid))),
               pool.c.exact == any_(literal(list(all_texts), ARRAY(String))))
    # Для класса, где часть учеников уже решала этот номер, оставляем запас новых условий.
    used = pool.c.exact == any_(literal(list(used_texts), ARRAY(String)))
    order = (done, used, pool.c.mine.desc(), pool.c.updated_at.desc(), pool.c.id)
    cell = (pool.c.item, pool.c.difficulty)
    copies = func.row_number().over(partition_by=(*cell, pool.c.exact), order_by=order)
    by_skill = func.row_number().over(partition_by=(*cell, pool.c.family, pool.c.skills), order_by=order)
    indexed = select(pool, done.label("done"), used.label("used"), copies.label("copy"),
                     by_skill.label("turn")).subquery()
    rank = func.row_number().over(
        partition_by=(indexed.c.item, indexed.c.difficulty),
        order_by=(indexed.c.done, indexed.c.copy, indexed.c.turn, indexed.c.used, indexed.c.mine.desc(),
                  indexed.c.updated_at.desc(), indexed.c.id))
    # Даём редакционным наборам запас для нескольких работ по одному и тому же подтипу.
    # Ограничение для обычных условий сохраняется, в том числе при большом числе дублей.
    limit = case((indexed.c.family.is_not(None), CATALOG_LEVEL), else_=PER_LEVEL)
    return select(indexed.c.id, rank.label("rank"), limit.label("capacity")).subquery()
