"""Журнал индивидуальных работ. Одна выдача классу может содержать несколько назначений."""
from collections import Counter
from datetime import datetime
from uuid import UUID, uuid5

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import cast, func, select
from sqlalchemy.dialects.postgresql import JSONPATH
from testmatica_common.auth import ROLE_TEACHER
from testmatica_common.errors import ApiError

from .. import learning, views
from ..deps import auth, db
from ..models import SUBMITTED, Assignment, AssignmentStudent, Attempt, Exam, Submission

router = APIRouter(tags=["exams"])


class PracticeStudent(BaseModel):
    name: str
    variant: int | None
    submitted: bool
    checked: bool


class PracticePart(BaseModel):
    number: int | None = None
    id: UUID
    title: str
    closed: bool
    deadline: datetime | None
    students: list[PracticeStudent]


class PracticeBatch(BaseModel):
    id: UUID
    exam: str | None
    exam_id: UUID
    group: str
    group_id: UUID
    created_at: datetime
    kind: str
    minutes: int | None = None
    counts: list[int] = Field(default_factory=list)
    parts: list[PracticePart]


@router.get("/practice-history", response_model=list[PracticeBatch])
async def history(group: UUID | None = None, exam: UUID | None = None,
                  offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=21),
                  principal=Depends(auth.require(ROLE_TEACHER)), session=Depends(db.session)):
    """Страницы по выдачам, без разрыва класса. Только автор видит состав всех вариантов."""
    a, s, t = Assignment, AssignmentStudent, Attempt
    where = [a.teacher_id == principal.user_id, a.practice_batch_id.is_not(None)]
    if group:
        where.append(a.target_id == group)
    if exam:
        where.append(a.practice_exam_id == exam)
    batch_ids = (select(a.practice_batch_id).where(*where).group_by(a.practice_batch_id)
                 .order_by(func.max(a.created_at).desc(), a.practice_batch_id.desc()).offset(offset).limit(limit))
    parts = (await session.execute(
        select(a.practice_batch_id, a.practice_exam_id, a.id, a.title, a.target_title, a.target_id,
               a.created_at, a.deadline, a.closed_at, a.kind, Exam.title.label("exam"),
               a.settings["time_limit_s"].as_integer().label("seconds"),
               func.jsonb_array_length(a.items).label("size"),
               func.jsonb_path_query_array(a.variants, cast('$[*].items.size()', JSONPATH)).label("sizes"))
        .outerjoin(Exam, Exam.id == a.practice_exam_id).where(*where, a.practice_batch_id.in_(batch_ids))
        .order_by(a.created_at.desc(), a.practice_batch_id.desc(), a.title, a.id)
    )).all()
    if not parts:
        return []
    ids = [row.id for row in parts]
    # Переназначение одному ученику не должно увеличивать число получателей.
    attempts = (await session.execute(
        select(t.assignment_id, t.student_id, t.checked)
        .where(t.assignment_id.in_(ids), t.status == SUBMITTED).order_by(t.number)
    )).all()
    submitted = {(aid, uid): checked for aid, uid, checked in attempts}
    recipients = (await session.execute(
        select(s.assignment_id, s.student_id, s.variant).where(s.assignment_id.in_(ids))
        .order_by(s.assignment_id, s.variant, s.student_id)
    )).all()
    names = await views.names(session, {uid for _, uid, _ in recipients})
    people = {aid: [] for aid in ids}
    for aid, uid, variant in recipients:
        people[aid].append(PracticeStudent(name=names.get(uid, "Ученик"), variant=variant,
                                           submitted=(aid, uid) in submitted,
                                           checked=submitted.get((aid, uid), False)))
    batches = {}
    for row in parts:
        key = row.practice_batch_id
        if key not in batches:
            batches[key] = PracticeBatch(id=key, exam=row.exam, exam_id=row.practice_exam_id,
                                          group=row.target_title, group_id=row.target_id,
                                          kind=row.kind, created_at=row.created_at, parts=[],
                                          minutes=row.seconds // 60 if row.seconds else None)
        batches[key].counts = sorted(set(batches[key].counts).union(row.sizes or [row.size]))
        batches[key].parts.append(PracticePart(id=row.id, closed=row.closed_at is not None, title=row.title,
                                                deadline=row.deadline, students=people[row.id]))
    # При выдаче идентификатор части зависит от её позиции. Название можно изменить.
    for batch in batches.values():
        positions = {uuid5(batch.id, str(i)): i + 1 for i in range(10)}
        if len(batch.parts) == 1:
            positions.setdefault(batch.parts[0].id, 1)
        for part in batch.parts:
            part.number = positions.get(part.id)
        batch.parts.sort(key=lambda part: part.number or 11)
    return list(batches.values())


class PracticeResult(BaseModel):
    student: UUID
    name: str
    number: int
    answered: bool
    credit: float
    ms: int | None
    skills: list[str]
    subtype: str | None = None


@router.get("/practice-history/{batch_id}", response_model=list[PracticeResult])
async def results(batch_id: UUID, principal=Depends(auth.require(ROLE_TEACHER)), session=Depends(db.session)):
    """Проверенные первые попытки. Сравниваем только тех, кому достался конкретный номер."""
    owner = principal.user_id
    parts = dict((await session.execute(
        select(Assignment.id, Assignment.practice_exam_id)
        .where(Assignment.practice_batch_id == batch_id, Assignment.teacher_id == owner)
    )).all())
    if not parts:
        raise ApiError(404, "batch_missing", "Тренировка не найдена")
    t, s = Attempt, AssignmentStudent
    query = (select(t.id, t.assignment_id, t.student_id, t.task_order, t.learning["tags"].label("tags"),
                    t.learning["visits"].label("visits"), t.learning["truncated"].label("truncated"))
             .join(s, (s.assignment_id == t.assignment_id) & (s.student_id == t.student_id))
             .where(t.assignment_id.in_(parts), t.status == SUBMITTED, t.number == 1, t.checked.is_(True))
             .order_by(t.assignment_id, t.student_id))
    rows = (await session.execute(query)).all()
    if not rows:
        return []
    answers = (select(Submission.context_id, Submission.task_id, Submission.status, Submission.score)
               .join(t, (Submission.context_id == t.id) & (Submission.student_id == t.student_id))
               .where(Submission.context_type == "assignment", t.id.in_([r.id for r in rows]))
               .order_by(Submission.created_at, Submission.id))
    latest = {(aid, str(tid)): (status, score) for aid, tid, status, score in await session.execute(answers)}
    names = await views.names(session, {r.student_id for r in rows})
    result = []
    for row in rows:
        duration = Counter()
        if not row.truncated:
            for task, start, end in row.visits or []:
                duration[task] += max(0, end - start)
        for key in row.task_order:
            tag = (row.tags or {}).get(key, {})
            if tag.get("exam_id") != str(parts[row.assignment_id]) or not tag.get("number"):
                continue
            answer = latest.get((row.id, key))
            credit = learning.credit(*(answer or (None, None)))
            if credit is None:
                continue
            result.append(PracticeResult(
                student=row.student_id, name=names.get(row.student_id, "Ученик"), number=tag["number"],
                credit=credit, answered=answer is not None, ms=duration[key] or None,
                subtype=tag.get("passport", {}).get("subtype"),
                skills=tag.get("passport", {}).get("skills", []),
            ))
    return result
