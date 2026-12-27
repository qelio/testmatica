"""Паспорта задач. Подбор доступен сразу, уточнение модели выполняется отдельно."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, StrictInt, ValidationError
from sqlalchemy import any_, delete, func, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from testmatica_common.errors import ApiError

from .config import settings
from .deps import db, outbox
from .models import BankEntry, Exam, ExamItem, PUBLISHED, REMOVED, Task, TaskProfile
from .skill_sources import LINK, load_sources
from .skill_suggestion import SKILLS, enrich, prompt_digest, public_prompt, refine, request, suggest, verify_profile

QUEUE = "assessment.profiles"
RESULTS = "assessment.profile_results"
COMPUTE = "compute.profiles"
MAX_REQUESTS = 3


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
        if network_enabled():
            await schedule_public(session)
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


def network_enabled():
    return settings.environment == "prod" and settings.task_profile_compute and bool(settings.ai_pilot_teacher_id)


class Reference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task: UUID
    item: UUID
    revision: UUID
    digest: str = Field(pattern=r"^[a-f0-9]{64}$")


class ProfileResult(Reference):
    indices: list[StrictInt] = Field(min_length=1, max_length=3)
    evidence: StrictInt = Field(ge=1, le=128)


def public_candidates():
    """Одно правило для планирования, выдачи и записи. Из задачи читается только условие."""
    return (select(TaskProfile, Task.statement, Exam.kind, ExamItem.number)
            .select_from(TaskProfile)
            .join(Task, Task.id == TaskProfile.task_id)
            .join(ExamItem, ExamItem.id == TaskProfile.item_id)
            .join(Exam, Exam.id == ExamItem.exam_id)
            .where(Task.status == PUBLISHED, func.cardinality(Task.exam_item_ids) == 1,
                   Task.exam_item_ids[1] == ExamItem.id,
                   or_(Task.subject_id.is_(None), Task.subject_id == Exam.subject_id),
                   func.lower(func.trim(Exam.subject_name)).in_(("информатика", "информатика и икт")),
                   tuple_(Exam.kind, ExamItem.number).in_(list(SKILLS)),
                   TaskProfile.source.in_(("catalog", "rules")),
                   ~select(BankEntry.task_id).where(BankEntry.task_id == Task.id).exists()))


async def schedule_public(session):
    """Публикация может произойти после создания паспорта. Подбираем и старые задачи."""
    now = datetime.now(UTC)
    await session.execute(update(TaskProfile).where(
        TaskProfile.retry_at <= now, TaskProfile.retries >= MAX_REQUESTS
    ).values(retry_at=None))
    due = (public_candidates()
           .where(TaskProfile.retries < MAX_REQUESTS,
                  or_(TaskProfile.retry_at.is_(None), TaskProfile.retry_at <= now))
           .order_by(TaskProfile.retry_at.asc().nullsfirst(), TaskProfile.task_id)
           .limit(10).with_for_update(of=TaskProfile, skip_locked=True))
    for profile, statement, kind, number in await session.execute(due):
        prompt = public_prompt(kind, number, statement)
        if not prompt:
            profile.retries, profile.retry_at = MAX_REQUESTS, None
            continue
        profile.revision = uuid4()
        profile.retries += 1
        profile.retry_at = now + timedelta(hours=2)
        ref = Reference(task=profile.task_id, item=profile.item_id, revision=profile.revision,
                        digest=prompt_digest(prompt))
        await outbox.command(session, COMPUTE, "compute.profile.enqueue", {
            **ref.model_dump(mode="json"), "expires": profile.retry_at.isoformat(),
            "choices": len(prompt["choices"]), "fragments": len(prompt["fragments"]),
        })


async def resolve(session, ref, *, lock=False):
    if not network_enabled():
        return None
    query = public_candidates().where(
        TaskProfile.task_id == ref.task, TaskProfile.item_id == ref.item,
        TaskProfile.revision == ref.revision, TaskProfile.retry_at > datetime.now(UTC),
    )
    if lock:
        query = query.with_for_update(of=(Task, TaskProfile))
    row = (await session.execute(query)).first()
    if not row:
        return None
    profile, statement, kind, number = row
    prompt = public_prompt(kind, number, statement)
    if not prompt or prompt_digest(prompt) != ref.digest:
        return None
    return profile, prompt


async def accept_result(event, session):
    if (not network_enabled() or event.producer != "compute" or event.version != 1
            or event.type != "assessment.profile.submit"):
        return
    try:
        result = ProfileResult.model_validate(event.data)
    except ValidationError:
        return
    resolved = await resolve(session, result, lock=True)
    if not resolved:
        return
    profile, prompt = resolved
    labels = verify_profile(prompt, result.indices, result.evidence)
    # Воздержание модели или противоречие базовым правилам оставляет исходный паспорт.
    if labels and set(profile.skills).issubset(labels):
        profile.skills, profile.source, profile.files = labels, "model", 0
    profile.retries, profile.retry_at = MAX_REQUESTS, None
    profile.revision = uuid4()
