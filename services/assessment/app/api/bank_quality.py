"""Контроль банка и поиск задач на тот же способ решения."""

from collections import Counter
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from testmatica_common.auth import ROLE_ADMIN, ROLE_TEACHER, ROLE_MODERATOR
from testmatica_common.errors import ApiError

from .. import access, profiles
from ..bank_quality import format_issue, statistics
from ..config import settings
from ..deps import auth, db, outbox
from ..learning import identity
from ..models import BankEntry, Exam, ExamItem, PUBLISHED, REMOVED, Task, TaskProfile
from ..skill_sources import LINK

router = APIRouter(tags=["exams"])
admin = auth.require(ROLE_ADMIN)


@router.get("/admin/bank-quality")
async def report(_=Depends(admin), session=Depends(db.session)):
    t, p = Task, TaskProfile
    catalog = {
        item.id: (exam.kind, item.number, str(exam.id))
        for exam in await session.scalars(select(Exam))
        if profiles.computing(exam.subject_name)
        for item in exam.items
    }
    query = (
        select(
            t.id,
            t.number,
            t.status,
            t.type,
            t.difficulty,
            t.title,
            t.statement,
            t.tags,
            t.exam_item_ids,
            t.subject_name,
            func.length(func.btrim(t.explanation)).label("solution"),
            p.skills,
            p.source,
            p.retry_at,
            p.files,
            BankEntry.edition,
            BankEntry.original_update,
            t.updated_at,
        )
        .select_from(t)
        .outerjoin(p, (p.task_id == t.id) & (p.item_id == t.exam_item_ids[1]))
        .outerjoin(BankEntry, BankEntry.task_id == t.id)
        .where(t.status != REMOVED)
        .order_by(t.number)
    )
    rows = []
    total = 0
    exacts = Counter()
    allowed = {}
    for task in await session.execute(query):
        total += 1
        refs = task.exam_item_ids
        if not profiles.computing(task.subject_name or "") and not any(i in catalog for i in refs):
            continue
        kind, n, exam = catalog.get(refs[0], ("", 0, None)) if len(refs) == 1 else ("", 0, None)
        if exam:
            allowed[str(task.id)] = exam
        exact, family = identity(task.statement, task.tags)
        exacts[exact] += 1
        flags = []
        skills = task.skills or []
        if not kind:
            flags.append("Нет номера" if not refs else "Проверить привязку")
        if not task.solution:
            flags.append("Нет разбора")
        if kind and not skills:
            flags.append("Нет навыков")
        if task.edition and task.original_update != task.updated_at:
            flags.append("Изменено после импорта")
        if reason := format_issue(kind, n, task.type, skills):
            flags.append(reason)
        files = len(set(LINK.findall(task.statement)))
        rows.append(
            dict(
                id=str(task.id),
                code=task.number,
                title=task.title,
                kind=kind,
                n=n,
                level=task.difficulty,
                state=task.status,
                type=task.type,
                source=task.source or "catalog",
                skills=skills,
                files=files,
                flags=flags,
                pending=task.retry_at is not None,
                edition=task.edition,
                family=next((x[7:] for x in task.tags if x.startswith("шаблон:")), family[:10]),
                exact=exact,
            )
        )
    stats = await statistics(session, allowed)
    for row in rows:
        key = row.pop("exact")
        if exacts[key] > 1:
            row["flags"].append("Повтор условия")
            row["duplicate"] = key[:16]
        row["stats"] = stats.get(row["id"])
    return dict(total=total, rows=rows, model=settings.environment == "dev")


class Recheck(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=100)
    model: bool = False


@router.post("/admin/bank-quality/recheck")
async def recheck(body: Recheck, user=Depends(admin), session=Depends(db.session)):
    if body.model and settings.environment != "dev":
        raise ApiError(409, "disabled", "Модель доступна только в локальной лаборатории")
    items = (
        await session.execute(
            select(Task, ExamItem, Exam, TaskProfile)
            .select_from(Task)
            .join(ExamItem, Task.exam_item_ids[1] == ExamItem.id)
            .join(Exam, Exam.id == ExamItem.exam_id)
            .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == ExamItem.id))
            .where(Task.id.in_(body.ids), Task.status != REMOVED, func.cardinality(Task.exam_item_ids) == 1)
            .order_by(Task.id)
            .with_for_update(of=Task)
        )
    ).all()
    changed = queued = 0
    for task, item, exam, profile in items:
        if not profiles.computing(exam.subject_name) or (profile and profile.source == "author"):
            continue
        if not profile:
            profile = TaskProfile(task_id=task.id, item_id=item.id, source="catalog", skills=[])
            session.add(profile)
        if profile.source != "model":
            labels = profiles.initial(exam.kind, item.number, task.statement)
            if labels and profile.skills != labels:
                profile.skills, profile.source = labels, "rules"
                changed += 1
        if body.model and not profile.retry_at:
            from datetime import UTC, datetime, timedelta

            profile.revision = uuid4()
            profile.retries = 0
            profile.retry_at = datetime.now(UTC) + timedelta(hours=2)
            await profiles.dispatch(session, task.id, item.id, profile.revision)
            queued += 1
    await outbox.event(
        session, "assessment.bank.rechecked", {"updated": changed, "queued": queued}, actor_id=user.user_id
    )
    await session.commit()
    return dict(updated=changed, queued=queued)


@router.get("/tasks/{task_id}/similar")
async def similar(
    task_id: UUID, user=Depends(auth.require(ROLE_TEACHER, ROLE_MODERATOR)), session=Depends(db.session)
):
    task = await access.load(session, task_id)
    if not await access.can_view(session, task, user):
        raise ApiError(404, "task_not_found", "Задача не найдена")
    if len(task.exam_item_ids) != 1:
        return []
    iid = task.exam_item_ids[0]
    item = await session.get(ExamItem, iid)
    if not item:
        return []
    exam = await session.get(Exam, item.exam_id)
    if not exam or not profiles.computing(exam.subject_name):
        return []
    profile = await session.get(TaskProfile, (task_id, iid))
    source = set(profile.skills if profile else [])
    exact, family = identity(task.statement, task.tags)
    pool = (
        select(
            Task.id,
            Task.number,
            Task.title,
            Task.statement,
            Task.tags,
            Task.difficulty,
            Task.type,
            TaskProfile.skills,
        )
        .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == iid))
        .where(
            Task.exam_item_ids == [iid],
            Task.id != task_id,
            Task.status != REMOVED,
            or_(Task.status == PUBLISHED, Task.owner_id == user.user_id),
        )
    )
    options = []
    for row in await session.execute(pool):
        fingerprint, other = identity(row.statement, row.tags)
        if fingerprint == exact or format_issue(exam.kind, item.number, row.type, row.skills or []):
            continue
        shared = sorted(source.intersection(row.skills or []))
        if source and not shared:
            continue
        weight = len(shared) / max(1, len(source.union(row.skills or [])))
        rank = (-weight, other == family, abs(task.difficulty - row.difficulty), row.number)
        options.append(
            (
                rank,
                fingerprint,
                dict(
                    id=row.id,
                    code=row.number,
                    title=row.title,
                    level=row.difficulty,
                    shared=shared,
                    changed=other != family,
                ),
            )
        )
    selected = {}
    for _, fingerprint, entry in sorted(options):
        selected.setdefault(fingerprint, entry)
        if len(selected) == 6:
            break
    return list(selected.values())
