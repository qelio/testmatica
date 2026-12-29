"""Индивидуальные тренировки по номерам ЕГЭ и ОГЭ."""
import json
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID, uuid5

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import any_, func, or_, select
from testmatica_common.auth import ROLE_TEACHER
from testmatica_common.errors import ApiError

from testmatica_common.plans import BASIC

from .. import activity, views
from ..deps import auth, classroom, db, plans, schedule
from ..learning import identity, subtype
from ..models import CODE, PUBLISHED, REMOVED, Assignment, Exam, ExamItem, Task, TaskProfile, Test, Topic
from ..practice import available, issued, ranked_tasks, revision
from ..schemas import AssignIn, QuizIn, QuizItemIn
from .assignments import copy_of, stage_assignment
from .quizzes import _apply

router = APIRouter(prefix="/exams/{exam_id}/practice", tags=["exams"])
teacher = auth.require(ROLE_TEACHER)


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student: UUID
    tasks: list[UUID] = Field(min_length=1, max_length=30)
    versions: dict[UUID, str] | None = Field(default=None, max_length=30)


class Issue(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    group: UUID
    title: str = Field(min_length=1, max_length=160)
    grade: int = Field(ge=1, le=11)
    kind: Literal["test", "homework"]
    lesson: UUID | None = None
    deadline: datetime | None = None
    minutes: int | None = Field(default=None, ge=1, le=360, strict=True)
    monitoring: Literal["off", "screen", "optional", "required"] = "off"
    selections: list[Selection] = Field(min_length=1, max_length=100)


async def context(session, owner, exam_id, group_id):
    exam = await session.get(Exam, exam_id)
    if exam is None:
        raise ApiError(404, "exam_missing", "Экзамен не найден")
    group = await classroom.get(f"/internal/groups/{group_id}", params={"teacher_id": str(owner)})
    if group.get("archived"):
        raise ApiError(409, "group_archived", "Группа в архиве")
    return exam, group, {UUID(uid) for uid in group["member_ids"]}


@router.get("")
async def bank(exam_id: UUID, group: UUID, p=Depends(teacher), session=Depends(db.session)):
    exam, _, members = await context(session, p.user_id, exam_id, group)
    names = await views.names(session, members)
    history = await issued(session, p.user_id, members, exam)
    ranked = ranked_tasks(exam, p.user_id, history)
    query = (select(Task.id, Task.title, Task.number, Task.difficulty, Task.exam_item_ids, Task.type,
                    Task.statement, Task.owner_id, Task.tags, Topic.title, ranked.c.rank, ranked.c.capacity, TaskProfile, Task.updated_at)
             .join(ranked, ranked.c.id == Task.id).outerjoin(Topic, Topic.id == Task.topic_id)
             .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == Task.exam_item_ids[1]))
             .where(or_(ranked.c.rank <= ranked.c.capacity, Task.id.in_(history.recent))).order_by(Task.number))
    numbers = {item.id: item.number for item in exam.items}
    tasks, known = [], {}
    recent = set(history.recent)
    for key, title, code, level, refs, kind, statement, owner, tags, topic, rank, capacity, profile, updated in await session.execute(query):
        exact, family = identity(statement, tags)
        item = dict(id=key, number=numbers[refs[0]], code=code, level=level, kind=kind, exact=exact,
                    family=family, subtype=subtype(tags), tags=tags, topic=topic, skills=profile.skills if profile else [],
                    source=profile.source if profile else "catalog")
        if key in recent:
            known[key] = item
        if rank <= capacity:
            tasks.append(dict(item, title=title, excerpt=statement[:450], mine=owner == p.user_id,
                              revision=revision(updated, refs[0], numbers[refs[0]])))
    visible = set(known) | {t["id"] for t in tasks}
    students = [dict(id=uid, name=names.get(uid, "Ученик"), seen=sorted(history.seen[uid] & visible),
                     blocked=[t["id"] for t in tasks if t["id"] not in history.seen[uid]
                              and t["exact"] in history.texts[uid]])
                for uid in sorted(members)]
    return dict(students=students, known=known, tasks=tasks)


@router.post("", status_code=201)
async def issue(exam_id: UUID, body: Issue, p=Depends(teacher), session=Depends(db.session)):
    exam, group, members = await context(session, p.user_id, exam_id, body.group)
    selected = {row.student for row in body.selections}
    if len(selected) != len(body.selections) or not selected <= members:
        raise ApiError(409, "roster_changed", "Проверьте получателей и обновите состав группы")
    if body.deadline and body.deadline.tzinfo is None:
        raise ApiError(422, "timezone_required", "Укажите часовой пояс срока сдачи")
    if (body.kind == "homework") != bool(body.lesson):
        raise ApiError(422, "lesson_required", "Для домашней работы выберите урок")
    # Один ключ на пакет. Повтор после обрыва связи не создаёт вторую выдачу.
    batch = uuid5(p.user_id, "practice/" + str(body.request_id))
    # Две вкладки могут отправить разные ключи и разные копии одного условия.
    # Сериализуем только выдачи этого автора, включая разные группы с общими учениками.
    lock = uuid5(p.user_id, "practice/issue")
    await session.execute(select(func.pg_advisory_xact_lock(lock.int % (2**63))))
    # Для прежних пакетов проверяем все части. У нового назначения свой ключ,
    # чтобы удаление части старой выдачи не превратило её в полную.
    legacy = [uuid5(batch, str(i)) for i in range((len(body.selections) + 9) // 10)]
    # Порядок свойств в карте версий не меняет смысл запроса. Для старых клиентов
    # оставляем прежнее представление ключа без поля versions.
    # Старые запросы без прокторинга сохраняют прежнюю подпись после обновления.
    exclude = {"monitoring": True} if body.monitoring == "off" else {}
    if body.minutes is None:
        exclude["minutes"] = True
    if any(row.versions is not None for row in body.selections):
        payload = json.dumps(body.model_dump(mode="json", exclude=exclude), sort_keys=True)
    else:
        payload = body.model_dump_json(exclude={**exclude, "selections": {"__all__": {"versions"}}})
    signature = uuid5(batch, str(exam_id) + payload)
    # Ключ теста переживает удаление назначения, ключ назначения учитывает состав.
    assignment_id = uuid5(batch, "class/" + str(signature))
    # При удалении части назначений старый ключ нельзя использовать заново,
    # в том числе для укороченного пакета с другим составом.
    processed = select(Assignment.id, Assignment.test_id).where(
        Assignment.teacher_id == p.user_id,
        or_(Assignment.practice_batch_id == batch, Assignment.id.in_([assignment_id, *legacy])))
    existing = dict((await session.execute(processed)).all())
    if existing or await session.scalar(select(Test.id).where(Test.id.in_([batch, signature]))):
        ids = [assignment_id] if assignment_id in existing else legacy
        expected_test = batch if assignment_id in existing else signature
        if set(existing) != set(ids) or existing[ids[0]] != expected_test:
            raise ApiError(409, "request_changed", "Этот пакет уже обработан. Проверьте назначения")
        return {"assignments": ids}
    ai = body.monitoring in ("optional", "required")
    if ai and not activity.pilot(p.user_id):
        raise ApiError(403, "pilot_closed", "ИИ-прокторинг доступен только участнику закрытого тестирования")
    if body.monitoring != "off" and await plans.of(p.user_id) != BASIC:
        raise ApiError(403, "plan_required", "Прокторинг доступен на тарифе «ТестМатика Plus»")
    if body.deadline and body.deadline <= datetime.now(UTC):
        raise ApiError(422, "deadline_past", "Срок сдачи уже прошёл")
    if body.lesson:
        lesson = await schedule.get(f"/internal/lessons/{body.lesson}", params={"teacher_id": str(p.user_id)})
        if lesson.get("group_id") != str(body.group) or lesson.get("status") != "scheduled":
            raise ApiError(409, "lesson_changed", "Урок отменён или относится к другой группе")
    task_ids = {k for row in body.selections for k in row.tasks}
    tasks = {t.id: t for t in await session.scalars(
        select(Task).where(Task.id.in_(task_ids), *available(exam, p.user_id)).order_by(Task.id).with_for_update())}
    if len(tasks) != len(task_ids):
        raise ApiError(409, "bank_changed", "Некоторые задачи недоступны. Обновите подбор")
    history = await issued(session, p.user_id, selected, exam)
    positions = select(ExamItem.id, ExamItem.number).where(
        ExamItem.exam_id == exam_id, ExamItem.id.in_({t.exam_item_ids[0] for t in tasks.values()}))
    numbers = dict((await session.execute(positions.order_by(ExamItem.id).with_for_update(read=True))).all())
    if any(t.exam_item_ids[0] not in numbers for t in tasks.values()):
        raise ApiError(409, "bank_changed", "Номера экзамена изменились. Обновите варианты")
    versions = {k: revision(t.updated_at, t.exam_item_ids[0], numbers[t.exam_item_ids[0]]) for k, t in tasks.items()}
    texts = {k: identity(t.statement, t.tags)[0] for k, t in tasks.items()}
    for row in body.selections:
        if row.versions is not None and row.versions != {k: versions[k] for k in row.tasks}:
            raise ApiError(409, "bank_changed", "Условия изменились после подбора. Обновите варианты")
        if history.seen[row.student].intersection(row.tasks) or any(
                texts[k] in history.texts[row.student] for k in row.tasks):
            raise ApiError(409, "already_issued", "Задание уже выдавалось. Обновите подбор")
        if len({texts[k] for k in row.tasks}) != len(row.tasks):
            raise ApiError(422, "duplicate_text", "В варианте нельзя повторять условие")
    snapshots = []
    for n, row in enumerate(body.selections):
        title = f"{body.title} · Вариант {n+1}"
        test = Test(owner_id=p.user_id, practice_exam_id=exam_id)
        if n == 0:
            test.id = batch
        quiz = QuizIn(title=title, grade_level=body.grade, subject_id=exam.subject_id,
                      time_mode="total" if body.minutes else "none",
                      time_limit_s=60 * body.minutes if body.minutes else None,
                      subject_name=exam.subject_name, items=[
                          QuizItemIn(task_id=k, code_check="manual" if tasks[k].type == CODE
                                     and not tasks[k].tests else "after") for k in row.tasks])
        await _apply(session, test, quiz, p)
        session.add(test)
        await session.flush()
        snapshot = copy_of(test, "classic")
        for item in snapshot["items"]:
            item["practice_exact"] = texts[UUID(item["task_id"])]
        snapshots.append(snapshot)
    receivers = [r.student for r in body.selections]
    settings = AssignIn(kind=body.kind, target_type="group", target_id=body.group, lesson_id=body.lesson,
                        proctoring=body.monitoring != "off", ai_proctoring=ai,
                        ai_proctoring_required=body.monitoring == "required",
                        deadline=body.deadline, title=body.title)
    variants = [dict(test_id=str(s["test_id"]), test_title=s["test_title"],
                     items=s["items"], settings=s["settings"]) for s in snapshots] if len(receivers) > 1 else None
    if ai:
        await activity.snapshot(session, snapshots[0]["items"], variants)
    numbers = {uid: i+1 for i, uid in enumerate(receivers)} if variants else {}
    await stage_assignment(session, p, settings, snapshots[0], group["title"], receivers,
                           numbers, variants, assignment_id=assignment_id, practice_exam_id=exam_id,
                           practice_batch_id=batch)
    await session.commit()
    return {"assignments": [assignment_id]}


class Suggestion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item: UUID
    statement: str = Field(min_length=1, max_length=20000)
    sources: list[UUID] = Field(default_factory=list, max_length=2)


@router.post("/skills")
async def skills(exam_id: UUID, body: Suggestion, p=Depends(teacher), session=Depends(db.session)):
    from ..config import settings
    from ..skill_suggestion import suggest

    if settings.environment != "dev":
        raise ApiError(404, "local_only", "Разметка доступна только локально")
    exam = await session.get(Exam, exam_id)
    if not exam or exam.subject_name.strip().lower() not in ("информатика", "информатика и икт"):
        raise ApiError(422, "wrong_subject", "Выберите экзамен по информатике")
    item = next((i for i in exam.items if i.id == body.item), None)
    if not item:
        raise ApiError(422, "wrong_item", "Номер не относится к экзамену")
    if not body.sources:
        return await suggest(exam.kind, item.number, body.statement)
    from ..skill_sources import PREVIEW_SLOT, load_sources
    if PREVIEW_SLOT.locked():
        raise ApiError(409, "preview_busy", "Уже разбираем вложения. Повторите позже")
    async with PREVIEW_SLOT:
        sources = await load_sources(body.statement, body.sources, p.user_id)
        answer = await suggest(exam.kind, item.number, body.statement, sources)
    return dict(answer, sources=[s["label"] for s in sources])


@router.get("/catalog")
async def catalog(exam_id: UUID, number: int | None = None, task: UUID | None = None,
                  q: str = Query("", max_length=100), offset: int = Query(0, ge=0),
                  p=Depends(teacher), session=Depends(db.session)):
    """Паспорта всех доступных задач экзамена, включая несколько привязок."""
    query = (select(Task.id, Task.number, Task.title, Task.statement, Task.difficulty,
                    ExamItem.number.label("position"), ExamItem.title.label("topic"), TaskProfile)
             .join(ExamItem, ExamItem.id == any_(Task.exam_item_ids))
             .outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == ExamItem.id))
             .where(ExamItem.exam_id == exam_id, Task.status != REMOVED,
                    or_(Task.owner_id == p.user_id, Task.status == PUBLISHED)))
    if number is not None:
        query = query.where(ExamItem.number == number)
    if task:
        query = query.where(Task.id == task)
    if term := q.strip().lstrip("№"):
        like = f"%{term}%"
        query = query.where(or_(Task.title.ilike(like), Task.statement.ilike(like),
                                Task.number == int(term) if term.isascii() and term.isdigit() and len(term) <= 12 else False))
    total = await session.scalar(select(func.count()).select_from(query.subquery()))
    rows = await session.execute(query.order_by(ExamItem.number, Task.number.desc()).offset(offset).limit(30))
    return dict(total=total, items=[dict(id=r.id, code=r.number, title=r.title, excerpt=r.statement[:600],
                  number=r.position, topic=r.topic, level=r.difficulty,
                  skills=r.TaskProfile.skills if r.TaskProfile else [],
                  source=r.TaskProfile.source if r.TaskProfile else "catalog",
                  files=r.TaskProfile.files if r.TaskProfile else 0) for r in rows])
