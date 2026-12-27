"""Два представления одного банка. Привязка к номеру определяет раздел задачи."""

from collections import defaultdict
from typing import Literal
from uuid import UUID

from sqlalchemy import any_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .learning import credit
from .models import SUBMITTED, Assignment, Attempt, BankEntry, Exam, ExamItem, Submission, Task, TaskProfile
from .schemas import TaskOut, TaskPassport
from .skill_sources import LINK

Bank = Literal["general", "exam"]


def partition(query, bank: Bank | None):
    if bank is None:
        return query
    return query.where((func.cardinality(Task.exam_item_ids) > 0) == (bank == "exam"))


def match(query, exam_id, item_id, skill):
    """Все фильтры должны выполниться на одной и той же привязке."""
    if item_id:
        query = query.where(Task.exam_item_ids.contains([item_id]))
    if exam_id or skill:
        items = select(ExamItem.id).where(ExamItem.id == any_(Task.exam_item_ids))
        if item_id:
            items = items.where(ExamItem.id == item_id)
        if exam_id:
            items = items.where(ExamItem.exam_id == exam_id)
        if skill:
            items = items.join(TaskProfile, TaskProfile.item_id == ExamItem.id).where(
                TaskProfile.task_id == Task.id, TaskProfile.skills.contains([skill])
            )
        query = query.where(items.correlate(Task).exists())
    return query


async def outcomes(session, ids, teacher):
    """Последний итоговый ответ каждого ученика на задачу в проверенных работах этого педагога."""
    s, a = Submission, Attempt
    query = (
        select(s.task_id, s.status, s.score, func.row_number().over(
            partition_by=(s.task_id, s.student_id), order_by=(s.created_at.desc(), s.id.desc())
        ).label("position"))
        .join(a, a.id == s.context_id)
        .join(Assignment, Assignment.id == a.assignment_id)
        .where(Assignment.teacher_id == teacher, a.checked.is_(True), a.status == SUBMITTED,
               s.context_type == "assignment", s.student_id == a.student_id, s.task_id.in_(ids))
        .subquery()
    )
    query = select(query.c.task_id, query.c.status, query.c.score).where(query.c.position == 1)
    scores = defaultdict(list)
    for task_id, status, score in await session.execute(query):
        value = credit(status, score)
        if value is not None:
            scores[task_id].append(value)
    return scores


async def attach(session: AsyncSession, tasks: list[TaskOut], teacher: UUID):
    """Вся страница собирается пакетно, без отдельных запросов на каждую карточку."""
    ids = {t.id for t in tasks if t.exam_items}
    if not ids:
        return
    items = {i.id for t in tasks for i in t.exam_items}
    labels = {row.id: row for row in await session.execute(
        select(ExamItem.id, ExamItem.number, ExamItem.exam_id, Exam.kind, Exam.subject_name, Exam.title)
        .join(Exam, Exam.id == ExamItem.exam_id).where(ExamItem.id.in_(items))
    )}
    profiles = {(p.task_id, p.item_id): p for p in await session.scalars(
        select(TaskProfile).where(TaskProfile.task_id.in_(ids))
    )}
    editions = dict((await session.execute(
        select(BankEntry.task_id, BankEntry.edition).where(BankEntry.task_id.in_(ids))
    )).all())
    scores = await outcomes(session, ids, teacher)
    for task in tasks:
        values = scores[task.id]
        for item in task.exam_items:
            if item.id not in labels:
                continue
            info = labels[item.id]
            profile = profiles.get((task.id, item.id))
            task.passports.append(TaskPassport(
                item_id=item.id, exam_id=info.exam_id, kind=info.kind, subject_name=info.subject_name,
                title=info.title, number=info.number, skills=profile.skills if profile else [],
                source=profile.source if profile else "catalog", edition=editions.get(task.id),
                files=len(set(LINK.findall(task.statement))), students=len(values),
                percent=round(100 * sum(values) / len(values)) if len(values) >= 5 else None,
            ))


async def index(session: AsyncSession, owner: UUID | None):
    from .models import PUBLISHED

    links = select(Task.id, func.unnest(Task.exam_item_ids).label("item")).where(
        Task.owner_id == owner if owner else Task.status == PUBLISHED
    ).distinct().subquery()
    p = TaskProfile
    result = await session.execute(
        select(links.c.item, func.count(), func.jsonb_agg(func.distinct(p.skills)))
        .outerjoin(p, (p.task_id == links.c.id) & (p.item_id == links.c.item))
        .group_by(links.c.item)
    )
    entries = {
        str(item): {"count": count, "skills": sorted({x for row in groups if row for x in row}), "families": {}}
        for item, count, groups in result
    }
    if not entries:
        return entries
    # Разворачиваем только теги доступных задач отдельно от навыков, чтобы несколько
    # тегов одного условия не завышали общий счётчик номера.
    prefix = "шаблон:"
    tag = func.unnest(Task.tags).column_valued("tag", joins_implicitly=True)
    families = (
        select(links.c.item, tag, func.count(func.distinct(links.c.id)))
        .select_from(links.join(Task, Task.id == links.c.id))
        .where(tag.like(prefix + "%"))
        .group_by(links.c.item, tag)
    )
    for item, label, count in await session.execute(families):
        family = label[len(prefix):]
        if family.strip() and str(item) in entries:
            entries[str(item)]["families"][family] = count
    return entries
