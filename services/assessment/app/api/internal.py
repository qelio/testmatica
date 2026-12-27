"""Внутренние эндпоинты: для content — проверка задач в модулях курсов; для video — доступ к прокторингу."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from .. import activity, attempts, class_access, views
from ..config import settings
from ..deps import db
from ..models import AUTO_TYPES, CORRECT, IN_PROGRESS, PUBLISHED, REMOVED, Assignment, Attempt, Submission, Task
from ..schemas import ProctorAccess, ProctorStudent

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(internal_guard(settings.internal_token))])


class LookupIn(BaseModel):
    task_ids: list[UUID] = Field(max_length=500)
    user_id: UUID


class TaskBrief(BaseModel):
    id: UUID
    title: str
    type: str
    status: str
    owner_id: UUID
    auto_checked: bool
    usable: bool = Field(description="Пользователь может добавить задачу в свой курс: своя или опубликованная")


@router.post("/tasks/lookup", response_model=list[TaskBrief])
async def lookup(body: LookupIn, session: AsyncSession = Depends(db.session)) -> list[TaskBrief]:
    rows = (await session.execute(select(Task).where(Task.id.in_(body.task_ids)))).scalars()
    return [
        TaskBrief(
            id=t.id, title=t.title, type=t.type, status=t.status, owner_id=t.owner_id, auto_checked=t.type in AUTO_TYPES,
            usable=(t.owner_id == body.user_id or t.status == PUBLISHED) and t.status != REMOVED,
        )
        for t in rows
    ]


class SubjectsIn(BaseModel):
    assignment_ids: list[UUID] = Field(max_length=1000)


class PracticeProgressIn(BaseModel):
    module_id: UUID | None = None
    user_id: UUID
    tasks: dict[UUID, UUID] = Field(max_length=500, description="Материал курса → задача")


@router.post("/tasks/practice-progress", response_model=list[UUID])
async def practice_progress(body: PracticeProgressIn, session: AsyncSession = Depends(db.session)) -> list[UUID]:
    if not body.tasks:
        return []
    query = select(Submission.context_id).where(
        Submission.student_id == body.user_id,
        Submission.context_type == "practice",
        Submission.status == CORRECT,
        tuple_(Submission.context_id, Submission.task_id).in_(list(body.tasks.items())),
    ).distinct()
    solved = set(await session.scalars(query))
    solved.update(await attempts.lesson_solutions(session, body.user_id, body.tasks, body.module_id))
    return list(solved)


@router.post("/assignments/subjects", response_model=dict[UUID, str | None])
async def assignment_subjects(body: SubjectsIn, session: AsyncSession = Depends(db.session)) -> dict[UUID, str | None]:
    """Предметы работ — academic разносит по журналам предметов старые оценки за тесты (решение №59)."""
    rows = await session.execute(select(Assignment.id, Assignment.subject_name).where(Assignment.id.in_(body.assignment_ids)))
    return dict(rows.all())


@router.get("/proctoring/{assignment_id}", response_model=ProctorAccess)
async def proctoring_access(assignment_id: UUID, user_id: UUID = Query(), session: AsyncSession = Depends(db.session)) -> ProctorAccess:
    """Кто пользователь в прокторинге: педагог назначения (или педагог класса с правом «Работы класса», решение №61)
    или ученик с идущей попыткой. Остальным — 404."""
    a = await session.get(Assignment, assignment_id)
    if a is None or not a.proctoring:
        raise ApiError(404, "assignment_not_found", "Тест с прокторингом не найден")
    open_attempts = {t.student_id: t.id for t in (await session.execute(
        select(Attempt).where(Attempt.assignment_id == a.id, Attempt.status == IN_PROGRESS)
    )).scalars()}
    base = {"assignment_id": a.id, "teacher_id": a.teacher_id, "title": a.title, "closed": a.closed_at is not None}
    if a.teacher_id == user_id or await class_access.runs(a, user_id):
        ids = [r.student_id for r in a.students]
        names = await views.names(session, ids)
        students = sorted((ProctorStudent(id=i, full_name=names.get(i, "Ученик"), attempt_id=open_attempts.get(i)) for i in ids),
                          key=lambda s: s.full_name)
        return ProctorAccess(role="teacher", students=students, **base)
    if any(r.student_id == user_id for r in a.students):
        return ProctorAccess(role="student", attempt_id=open_attempts.get(user_id), **base)
    raise ApiError(404, "assignment_not_found", "Тест с прокторингом не найден")


@router.get("/proctoring/{assignment_id}/quality")
async def pilot_quality(assignment_id: UUID, user_id: UUID, session: AsyncSession = Depends(db.session)):
    """Время приёма сигналов браузера. Серверные события не подтверждают связь с учеником."""
    from ..models import ActivityEvent, AssignmentStudent

    a = await session.get(Assignment, assignment_id)
    if not a or a.teacher_id != user_id or not a.proctoring or not activity.enabled(a):
        raise ApiError(404, "assignment_not_found", "Назначение не найдено")
    latest = select(func.max(ActivityEvent.received_at)).where(
        ActivityEvent.attempt_id == Attempt.id, ActivityEvent.session_id.is_not(None)).scalar_subquery()
    rows = await session.execute(select(
        Attempt.student_id, Attempt.id, Attempt.started_at, Attempt.screen_changed_at,
        Attempt.ai_consent_id.is_not(None), latest,
    ).join(AssignmentStudent, (AssignmentStudent.assignment_id == Attempt.assignment_id)
           & (AssignmentStudent.student_id == Attempt.student_id)).where(
        Attempt.assignment_id == assignment_id, Attempt.status == IN_PROGRESS))
    return [dict(student_id=sid, attempt_id=tid, started_at=start, screen_changed_at=change,
                 expected=enabled, required=a.ai_proctoring_required, received_at=last if enabled else None)
            for sid, tid, start, change, enabled, last in rows]


@router.get("/proctoring/pilot-students/{student_id}")
async def pilot_student(student_id: UUID, session: AsyncSession = Depends(db.session)):
    from ..models import AssignmentStudent

    if not settings.ai_pilot_teacher_id:
        return {"enabled": False}
    try:
        owner = UUID(settings.ai_pilot_teacher_id)
    except ValueError:
        return {"enabled": False}
    query = select(Assignment.id).join(AssignmentStudent).where(
        Assignment.teacher_id == owner, AssignmentStudent.student_id == student_id,
        Assignment.ai_proctoring.is_(True), Assignment.closed_at.is_(None))
    return {"enabled": activity.pilot(owner) and bool(await session.scalar(select(query.exists())))}


async def _authorized_attempt(attempt_id: UUID, teacher_id: UUID, session: AsyncSession) -> Attempt:
    t = await session.get(Attempt, attempt_id)
    assignment = await session.get(Assignment, t.assignment_id) if t else None
    if (not assignment or not activity.enabled(assignment) or t.status == IN_PROGRESS or assignment.teacher_id != teacher_id
            or not any(m.student_id == t.student_id for m in assignment.students) or not await activity.authorized(t)):
        raise ApiError(404, "timeline_missing", "Хронология недоступна")
    return t


class NumericCandidate(BaseModel):
    teacher_id: UUID
    task_id: UUID
    digits: str = Field(pattern=r"^[0-9]{2,12}$")


@router.post("/proctoring/attempts/{attempt_id}/compare-number")
async def compare_number(attempt_id: UUID, body: NumericCandidate, session: AsyncSession = Depends(db.session)):
    """Внешнее число сравниваем со сдачей, не раскрывая ответ, оценку или ключ за пределами assessment."""
    t = await _authorized_attempt(attempt_id, body.teacher_id, session)
    if str(body.task_id) not in (t.ai_snapshot or {}):
        raise ApiError(404, "task_missing", "Задание недоступно")
    answer = await session.scalar(select(Submission.answer).where(
        Submission.context_type == "assignment", Submission.context_id == t.id,
        Submission.student_id == t.student_id, Submission.task_id == body.task_id))
    value = (answer or {}).get("text")
    return {"matched": isinstance(value, str) and value.strip() == body.digits}


@router.get("/proctoring/attempts/{attempt_id}/timeline")
async def attempt_timeline(attempt_id: UUID, teacher_id: UUID, session: AsyncSession = Depends(db.session)):
    t = await _authorized_attempt(attempt_id, teacher_id, session)
    return await activity.timeline(session, t)


class EligibilityIn(BaseModel):
    assignment_id: UUID
    teacher_id: UUID


@router.post("/proctoring/eligible-attempts")
async def eligible_attempts(body: EligibilityIn, session: AsyncSession = Depends(db.session)):
    """Только автор назначения. Условия и ответы для расчёта не нужны."""
    from ..models import PROCTOR_ALERTS, ProctorEvent, SUBMITTED

    a = await session.get(Assignment, body.assignment_id)
    if not a or a.teacher_id != body.teacher_id or not a.proctoring or not activity.enabled(a):
        raise ApiError(404, "assignment_not_found", "Назначение с ИИ-прокторингом не найдено")
    members = {student.student_id for student in a.students}
    alerts = set(await session.scalars(select(ProctorEvent.attempt_id).where(
        ProctorEvent.assignment_id == a.id, ProctorEvent.kind.in_(PROCTOR_ALERTS))))
    result = []
    for t in await session.scalars(select(Attempt).where(
        Attempt.assignment_id == a.id, Attempt.student_id.in_(members), Attempt.status == SUBMITTED,
        Attempt.ai_consent_id.is_not(None)).order_by(Attempt.id)):
        snapshot = t.ai_snapshot or {}
        if not t.task_order or set(snapshot) != set(t.task_order):
            continue
        numbers = [snapshot[key]["number"] for key in t.task_order]
        if all(1 <= n <= 27 for n in numbers):
            result.append(dict(attempt_id=t.id, student_id=t.student_id, number=t.number, numbers=numbers,
                               consent_id=t.ai_consent_id, started_at=t.started_at, has_alerts=t.id in alerts))
    return result


@router.post("/proctoring/report-access")
async def report_access(body: EligibilityIn, session: AsyncSession = Depends(db.session)):
    """После удаления телеметрии автор и список участников всё ещё проверяются."""
    assignment = await session.get(Assignment, body.assignment_id)
    if not assignment or not activity.enabled(assignment) or assignment.teacher_id != body.teacher_id:
        raise ApiError(404, "assignment_not_found", "Назначение не найдено")
    return [member.student_id for member in assignment.students]


@router.get("/learning")
async def learning_history(viewer: UUID, teacher: bool, student: UUID | None = None,
                           attempt: UUID | None = None, session: AsyncSession = Depends(db.session)):
    """Автор работы либо сам ученик. Членство и отложенные оценки проверяются при каждом чтении."""
    from .. import learning
    from ..models import AssignmentStudent, SUBMITTED

    enrolled = AssignmentStudent
    q = (select(Attempt, Assignment, enrolled.variant)
         .join(Assignment, Assignment.id == Attempt.assignment_id)
         .join(enrolled, (enrolled.assignment_id == Assignment.id) & (enrolled.student_id == Attempt.student_id))
         .where(Attempt.status == SUBMITTED))
    if teacher:
        q = q.where(Assignment.teacher_id == viewer, Assignment.kind != "self")
    else:
        q = q.where(Attempt.student_id == viewer)
    if not student:
        ids = list(await session.scalars(q.with_only_columns(Attempt.student_id).distinct()))
        names = await views.names(session, ids)
        return sorted([dict(id=x, name=names.get(x, "Ученик")) for x in ids], key=lambda x: x["name"])
    q = q.where(Attempt.student_id == student)
    if attempt:
        q = q.where(Attempt.id == attempt)
    rows = (await session.execute(q.order_by(Attempt.submitted_at, Attempt.id))).all()
    if not rows:
        return []
    ids = {UUID(i) for t, _, _ in rows for i in t.task_order}
    tags = await learning.tags(session, ids) if any("tags" not in (t.learning or {}) for t, _, _ in rows) else {}
    names = dict((await session.execute(select(Task.id, Task.title).where(Task.id.in_(ids)))).all())
    submissions = {(aid, str(tid)): (status, score, files, marked)
                   for aid, tid, status, score, files, marked in await session.execute(
                       select(Submission.context_id, Submission.task_id, Submission.status, Submission.score,
                              func.jsonb_array_length(Submission.files),
                              func.greatest(Submission.reviewed_at, Submission.checked_at))
                       .where(Submission.context_type == "assignment",
                              Submission.student_id == student,
                              Submission.context_id.in_([t.id for t, _, _ in rows]))
                       .order_by(Submission.created_at, Submission.id))}
    labels = await learning.previous_subtypes(session, (t.learning for t, _, _ in rows), viewer) if teacher else {}
    peers = await learning.peer_stats(session, rows, student) if teacher and not attempt else {}
    result = []
    for t, a, variant in rows:
        state = t.learning or {}
        visible = teacher or not ((a.defer_results and not t.reviewed_at) or (a.module_session and not a.closed_at))
        items = []
        for pos, k in enumerate(t.task_order, 1):
            tag = state.get("tags", tags).get(k, {})
            status, score, files, marked = submissions.get((t.id, k), (None, None, 0, None))
            correct = learning.outcome(status, score) if visible else None
            items.append(dict(id=k, pos=pos, title=tag.get("title") or names.get(UUID(k), "Задание"),
                              subject=tag.get("subject") or a.subject_name or "Без предмета",
                              exam=tag.get("exam", "regular"), exam_id=tag.get("exam_id"),
                              number=tag.get("number"), files=files or 0, correct=correct,
                              credit=learning.credit(status, score) if visible and t.checked else None,
                              marked=marked if visible and t.checked else None, answered=status is not None, **state.get("saves", {}).get(k, {})))
            passport = tag.get("passport", {})
            if teacher and (name := passport.get("subtype") or labels.get((k, passport.get("family")))):
                items[-1]["subtype"] = name
            if peer := peers.get((a.id, t.number, k)):
                items[-1]["peers"] = peer
        result.append(dict(id=t.id, assignment=a.id, name=a.title, kind=a.kind, variant=variant,
                           number=t.number, at=t.submitted_at, started=t.started_at, size=len(t.task_order),
                           reviewed=t.reviewed_at if visible else None, tasks=items, visits=state.get("visits", []),
                           truncated=state.get("truncated", False)))
    return result


@router.get("/learning/classes")
async def learning_classes(viewer: UUID, group: UUID | None = None,
                           session: AsyncSession = Depends(db.session)):
    """Сводка автора по составу выданных работ. Без ответов, файлов и исходных событий."""
    from collections import Counter

    from .. import learning
    from ..models import AssignmentStudent, SUBMITTED

    owned = (select(Assignment.id, Assignment.target_id, Assignment.target_title, Assignment.title,
                    Assignment.kind, Assignment.created_at)
             .where(Assignment.teacher_id == viewer, Assignment.target_type == "group", Assignment.kind != "self")
             .order_by(Assignment.created_at.desc(), Assignment.id.desc()))
    if group is None:
        groups = {}
        for a in await session.execute(owned):
            groups.setdefault(a.target_id, dict(id=a.target_id, name=a.target_title))
        return list(groups.values())

    assignments = (await session.execute(owned.where(Assignment.target_id == group).limit(61))).all()
    if not assignments:
        raise ApiError(404, "missing", "Класс не найден")
    works = {a.id: dict(id=a.id, name=a.title, kind=a.kind, at=a.created_at, members=[])
             for a in reversed(assignments[:60])}
    member = AssignmentStudent
    students = set()
    for aid, uid in await session.execute(select(member.assignment_id, member.student_id)
                                          .where(member.assignment_id.in_(works.keys()))):
        works[aid]["members"].append(uid)
        students.add(uid)
    names = await views.names(session, students)
    attempts_query = (select(Attempt.id, Attempt.student_id, Attempt.assignment_id, Attempt.number,
                             Attempt.submitted_at, Attempt.task_order, Attempt.learning,
                             Attempt.checked, Attempt.started_at, Attempt.reviewed_at)
                      .join(member, (Attempt.assignment_id == member.assignment_id) &
                            (Attempt.student_id == member.student_id))
                      .where(Attempt.assignment_id.in_(works.keys()), Attempt.status == SUBMITTED)
                      .order_by(Attempt.submitted_at, Attempt.id))
    rows = (await session.execute(attempts_query)).all()
    labels = await learning.previous_subtypes(session, (row.learning for row in rows), viewer)
    missing = {UUID(k) for row in rows if "tags" not in (row.learning or {}) for k in row.task_order}
    tags = await learning.tags(session, missing) if missing else {}
    answers = (select(Submission.context_id, Submission.task_id, Submission.status, Submission.score,
                      func.greatest(Submission.reviewed_at, Submission.checked_at))
               .where(Submission.context_type == "assignment",
                      tuple_(Submission.context_id, Submission.student_id).in_(
                          attempts_query.with_only_columns(Attempt.id, Attempt.student_id).order_by(None)))
               .order_by(Submission.created_at, Submission.id))
    latest = {(aid, str(tid)): (status, score, marked)
              for aid, tid, status, score, marked in await session.execute(answers)}
    results = []
    for row in rows:
        state = row.learning or {}
        duration, visits, order = Counter(), Counter(), {}
        previous = None
        if not state.get("truncated"):
            for key, start, end in state.get("visits", []):
                duration[key] += max(0, end - start)
                if previous != key:
                    visits[key] += 1
                    order.setdefault(key, len(order) + 1)
                previous = key
        tasks = []
        for key in row.task_order:
            tag = state.get("tags", tags).get(key, {})
            if tag.get("exam") not in ("ege", "oge") or not tag.get("number"):
                continue
            status, score, marked = latest.get((row.id, key), (None, None, None))
            tasks.append(dict(id=key, exam=tag["exam"], subject=tag["subject"], exam_id=tag["exam_id"],
                              number=tag["number"], correct=learning.outcome(status, score),
                              credit=learning.credit(status, score) if row.checked else None,
                              marked=marked if row.checked else None,
                              answered=(row.id, key) in latest, ms=duration[key] or None,
                              position=order.get(key), returns=visits[key]-1 if visits[key] else None))
            if "passport" in tag:
                passport = tag["passport"]
                if name := labels.get((key, passport.get("family"))):
                    passport = dict(passport, subtype=name)
                tasks[-1]["passport"] = passport
        if tasks:
            results.append(dict(id=row.id, student=row.student_id, assignment=row.assignment_id,
                                at=row.submitted_at, started=row.started_at, size=len(row.task_order),
                                reviewed=row.reviewed_at, number=row.number, tasks=tasks))
    return dict(works=list(works.values()), rows=results, limited=len(assignments) > 60,
                students=[dict(id=uid, name=names.get(uid, "Ученик")) for uid in sorted(students)])
