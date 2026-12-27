"""Паспорта задач. Подбор доступен сразу, уточнение модели выполняется отдельно."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import any_, delete, select, update
from sqlalchemy.dialects.postgresql import insert
from testmatica_common.errors import ApiError

from .config import settings
from .deps import db, outbox
from .models import Exam, ExamItem, REMOVED, Task, TaskProfile
from .skill_sources import LINK, load_sources
from .skill_suggestion import SKILLS, enrich, refine, request, suggest

QUEUE = "assessment.profiles"



def computing(subject):
    return subject.strip().lower() in ("информатика", "информатика и икт")


def initial(kind, number, statement):
    text = request(kind, number, statement)[0]
    values = refine(kind, number, text, [])
    return enrich(kind, number, text, dict(skills=values, evidence=""))["skills"]


async def dispatch(session, task_id, item_id, revision):
    await outbox.command(session, queue=QUEUE, type="assessment.profile.analyze",
                         data=dict(task=str(task_id), item=str(item_id), revision=str(revision)))


async def stage(session, task, item, kind, subject):
    revision = uuid4()
    skills = initial(kind, item.number, task.statement) if computing(subject) else []
    local = settings.environment == "dev" and computing(subject)
    created = await session.scalar(insert(TaskProfile).values(
        task_id=task.id, item_id=item.id, revision=revision, skills=skills,
        source="rules" if skills else "catalog",
        retry_at=datetime.now(UTC)+timedelta(hours=2) if local else None
    ).on_conflict_do_nothing().returning(TaskProfile.task_id))
    if created and local:
        await dispatch(session, task.id, item.id, revision)


async def sync(session, task):
    await session.flush()
    await session.execute(delete(TaskProfile).where(TaskProfile.task_id == task.id))
    if task.exam_item_ids and task.status != REMOVED:
        for item, kind, subject in await session.execute(select(ExamItem, Exam.kind, Exam.subject_name)
                .join(Exam).where(ExamItem.id.in_(task.exam_item_ids))):
            await stage(session, task, item, kind, subject)


async def maintain():
    """Заполняем старый банк порциями. Повторные запросы уходят через тот же Outbox."""
    async with db.sessionmaker() as session, session.begin():
        missing = (select(Task, ExamItem, Exam.kind, Exam.subject_name)
                   .join(ExamItem, ExamItem.id == any_(Task.exam_item_ids)).join(Exam, Exam.id == ExamItem.exam_id)
                   .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == ExamItem.id))
                   .where(TaskProfile.task_id.is_(None), Task.status != REMOVED)
                   .order_by(Task.id, ExamItem.id).limit(30).with_for_update(of=Task, skip_locked=True))
        for row in (await session.execute(missing)).all():
            await stage(session, *row)
        if settings.environment == "dev":
            due = select(TaskProfile).where(TaskProfile.retry_at <= datetime.now(UTC)).limit(10).with_for_update(skip_locked=True)
            for profile in await session.scalars(due):
                profile.retry_at = datetime.now(UTC)+timedelta(hours=2)
                profile.revision = uuid4()
                await dispatch(session, profile.task_id, profile.item_id, profile.revision)


async def analyze(envelope, session):
    if settings.environment != "dev":
        return
    tid, iid, revision = (UUID(envelope.data[k]) for k in ("task", "item", "revision"))
    match = (TaskProfile.task_id == tid, TaskProfile.item_id == iid, TaskProfile.revision == revision)
    data = (await session.execute(select(Task.statement, Task.owner_id, ExamItem.number,
                    Exam.kind, Exam.subject_name, TaskProfile.retries)
            .select_from(TaskProfile).join(Task).join(ExamItem, ExamItem.id == TaskProfile.item_id)
            .join(Exam, Exam.id == ExamItem.exam_id)
            .where(*match, Task.status != REMOVED, ExamItem.id == any_(Task.exam_item_ids)))).first()
    if not data or not computing(data.subject_name):
        return
    text = data.statement
    try:
        sources = []
        for raw in dict.fromkeys(LINK.findall(text)):
            try:
                sources.extend(await load_sources(text, [UUID(raw)], data.owner_id))
            except ValueError:
                continue
            except ApiError as exc:
                if exc.status >= 500:
                    raise
                continue
            if len(sources) == 2:
                break
        result = await suggest(data.kind, data.number, text, sources)
        labels = result["skills"]
        # Вне словаря свободные формулировки не должны влиять на подбор.
        known = SKILLS.get((data.kind, data.number), [])
        labels = [s for s in labels if s in known or (not known and s in text.lower())]
        values = dict(files=len(sources), retry_at=None)
        if labels:
            values.update(skills=labels, source="model")
    except ApiError as exc:
        delay = (60, 300, 1800, 7200)
        values = dict(retry_at=None)
        if exc.status in (409, 429, 502, 503, 504) and data.retries < len(delay):
            values.update(retries=data.retries+1, retry_at=datetime.now(UTC)+timedelta(seconds=delay[data.retries]))
    # Пока работала модель, условие могло измениться или задача могла быть удалена.
    await session.execute(update(TaskProfile).where(*match).values(**values))
