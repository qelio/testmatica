"""Назначение тестов (просто тест, на дом, на уроке) и их прохождение учениками."""

import random
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import Uuid, cast, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import ROLE_MODERATOR, ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError
from testmatica_common.plans import BASIC

from .. import access, activity, attempts, class_access, sharing, views
from .. import answer_layout, learning
from ..deps import identity, content, auth, classroom, db, media, outbox, plans, schedule
from ..models import (
    CHECKING,
    CODE,
    CODE_AFTER,
    CODE_LIVE,
    CHOICE,
    CORRECT,
    ERROR,
    INCORRECT,
    IN_PROGRESS,
    LIVE,
    LONG,
    PROCTOR_ALERTS,
    REVIEWED,
    SELF,
    SUBMITTED,
    Assignment,
    AssignmentStudent,
    Attempt,
    AttemptAnswer,
    CodeRevision,
    ProctorEvent,
    Submission,
    Task,
    Test,
    TestShare,
)
from ..schemas import (
    AddStudentsIn,
    AssignIn,
    AssignmentOut,
    AssignmentPart,
    AssignmentPartItem,
    AssignmentStudentOut,
    AssignmentTarget,
    AssignmentUpdate,
    AttemptBrief,
    AttemptOut,
    AttemptReviewIn,
    AttemptStatusOut,
    AttemptTask,
    CodeEditIn, CodeCheckIn,
    CodeCheckOut,
    DraftIn,
    FileRef,
    ModuleRef,
    ProctorEventIn,
    ProctorEventOut,
    RemovedOut,
    RemoveStudentsIn,
    StartIn,
    SubmissionOut,
    VariantOut,
    VariantSet,
)
from ..courses import course_test_for, module_info
from .quizzes import own_test
from .solving import _file_urls

router = APIRouter(tags=["assignments"])
teacher = auth.require(ROLE_TEACHER, ROLE_MODERATOR)


# ---------- выдача ----------


async def assignable_test(session: AsyncSession, test_id: UUID, p: Principal) -> Test:
    """Назначить можно свой тест или тест автора курса — публичный или «для педагогов», принятый вместе с курсом,
    если педагог видит курс (решения №44, 46)."""
    test = await session.get(Test, test_id)
    if await sharing.share_of(session, test, p) is not None:  # тестом поделился коллега (решение №58)
        return test
    if test is not None and test.owner_id != p.user_id and await course_test_for(session, test, p) is not None:
        return test
    return await own_test(session, test_id, p)


async def test_theme(test: Test, user_id: UUID) -> str:
    """Оформление работы: тест привязан к модулю — текущая тема курса, иначе обычное (решения №42, 44)."""
    if not test.module_id:
        return "classic"
    module = await module_info(test.module_id, user_id)
    return module["course_theme"] if module else "classic"


def copy_of(test: Test, theme: str) -> dict:
    """Состав и настройки теста на момент выдачи — правка теста выданное не меняет."""
    return {
        "test_id": test.id, "test_title": test.title, "grade_level": test.grade_level, "description": test.description,
        "subject_id": test.subject_id, "subject_name": test.subject_name,
        "module_id": test.module_id, "course_id": test.course_id, "module_title": test.module_title,
        "settings": {"order_mode": test.order_mode, "shuffle_options": test.shuffle_options, "time_mode": test.time_mode,
                     "time_limit_s": test.time_limit_s, "theme": theme},
        "items": [{"task_id": str(i.task_id), "points": i.points, "solution_file": i.solution_file, "code_check": i.code_check}
                  for i in test.items],
    }


def distribute(student_ids: list[UUID], count: int, manual: dict[UUID, int], initial: list[int] | None = None) -> dict[UUID, int]:
    """Варианты ученикам (решение №48): заданные вручную — как есть, остальным — поровну и вперемешку."""
    out = {s: manual[s] for s in student_ids if s in manual}
    used = list(initial) if initial is not None else [0] * count
    for v in out.values():
        used[v - 1] += 1
    rnd = random.SystemRandom()
    rest = [s for s in student_ids if s not in out]
    rnd.shuffle(rest)
    for s in rest:
        fewest = min(used)
        v = rnd.choice([i for i, n in enumerate(used) if n == fewest])
        used[v] += 1
        out[s] = v + 1
    return out


@router.post("/tests/{test_id}/assign", response_model=AssignmentOut, status_code=201)
async def assign(
    test_id: UUID, body: AssignIn, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)
) -> AssignmentOut:
    """Назначить тест группе или ученику: просто тест, на дом (к уроку) или на уроке. Состав теста фиксируется."""
    return await _issue(await assignable_test(session, test_id, principal), body, principal, session)


@router.post("/modules/{module_id}/sessions", response_model=AssignmentOut, status_code=201)
async def start_module(module_id: UUID, body: AssignIn, principal: Principal = Depends(teacher),
                       session: AsyncSession = Depends(db.session)):
    module = await content.get(f"/internal/modules/{module_id}/session", params={"user_id": str(principal.user_id)})
    if not module or body.variant_test_ids:
        raise ApiError(422, "invalid_module", "Модуль недоступен или выбраны варианты")
    body.grade_to_journal = False
    body.result_after_review = False
    return await _issue(None, body, principal, session, module)


@router.get("/ai-pilot")
async def ai_pilot(principal: Principal = Depends(teacher)):
    return {"enabled": activity.pilot(principal.user_id)}


async def _issue(test, body, principal, session, module=None):
    if (body.ai_proctoring or body.ai_proctoring_required) and not activity.pilot(principal.user_id):
        raise ApiError(403, "pilot_closed", "ИИ-прокторинг доступен только участнику закрытого тестирования")
    if test and not test.items:
        raise ApiError(422, "test_empty", "Добавьте в тест хотя бы одну задачу")
    if body.target_type == "group":
        group = await classroom.get(f"/internal/groups/{body.target_id}", params={"teacher_id": str(principal.user_id)})
        student_ids, target_title = [UUID(s) for s in group["member_ids"]], group["title"]
        if not student_ids:
            raise ApiError(422, "group_empty", "В группе нет учеников")
    else:
        if not await access.linked(session, principal.user_id, body.target_id):
            raise ApiError(404, "student_not_found", "Ученик не привязан к вам")
        student_ids = [body.target_id]
        target_title = (await views.names(session, student_ids)).get(body.target_id, "Ученик")
    if body.lesson_id:
        await schedule.get(f"/internal/lessons/{body.lesson_id}", params={"teacher_id": str(principal.user_id)})
    if body.deadline and body.deadline <= datetime.now(UTC):
        raise ApiError(422, "deadline_past", "Дедлайн уже прошёл")
    if body.proctoring and await plans.of(principal.user_id) != BASIC:
        raise ApiError(403, "plan_required", "Прокторинг доступен на тарифе «ТестМатика Plus»")

    if module:
        ids = [m["task_id"] for m in module["materials"] if m["task_id"]]
        if not ids or len(set(ids)) != len(ids):
            raise ApiError(422, "module_tasks", "Для урока нужны задачи без повторов")
        tasks = list(await session.scalars(select(Task.id).where(Task.id.in_([UUID(i) for i in ids]))))
        if len(tasks) != len(ids):
            raise ApiError(422, "module_missing", "В модуле есть недоступные задания")
        snapshot = dict(test_id=None, test_title=module["title"], module_title=module["title"],
                        module_id=UUID(module["id"]), course_id=UUID(module["course_id"]), module_session=module,
                        subject_id=UUID(module["subject_id"]) if module["subject_id"] else None,
                        settings=dict(order_mode="fixed", shuffle_options=False, time_mode="none", time_limit_s=None,
                                      theme=module["course_theme"]),
                        items=[dict(task_id=i, points=1, solution_file=False, code_check=CODE_LIVE) for i in ids])
    else:
        theme = await test_theme(test, principal.user_id)
        snapshot = copy_of(test, theme)
    # Варианты: тесты 2-го, 3-го… вариантов; у каждого ученика — свой (решение №48).
    variant_tests = [test]
    for vid in body.variant_test_ids:
        if vid == test.id:
            raise ApiError(422, "variant_duplicate", "Один тест выбран в нескольких вариантах")
        vt = await assignable_test(session, vid, principal)
        if not vt.items:
            raise ApiError(422, "test_empty", f"В тесте «{vt.title}» нет задач")
        variant_tests.append(vt)
    numbers, variants = {}, None
    if len(variant_tests) > 1:
        numbers = distribute(student_ids, len(variant_tests), body.variants)
        # У каждого варианта — свои состав и настройки (таймер, порядок, оформление), как у его теста.
        variants = []
        for vt in variant_tests:
            copy = copy_of(vt, theme if vt is test else await test_theme(vt, principal.user_id))
            variants.append({"test_id": str(vt.id), "test_title": vt.title, "items": copy["items"], "settings": copy["settings"]})

    if body.ai_proctoring_required and not body.ai_proctoring:
        raise ApiError(422, "ai_disabled", "Сначала включите ИИ-прокторинг")
    if body.ai_proctoring:
        if not body.proctoring:
            raise ApiError(422, "screen_required", "Включите прокторинг с показом экрана")
        await activity.snapshot(session, snapshot["items"], variants)

    a = await stage_assignment(session, principal, body, snapshot, target_title, student_ids,
                               numbers, variants, module=module)
    await session.commit()
    return await assignment_out(session, a, principal, teacher_view=True)


async def stage_assignment(session, principal, body, snapshot, target_title, student_ids, numbers,
                           variants, *, module=None, assignment_id=None, practice_exam_id=None, practice_batch_id=None):
    """Сохранить проверенное назначение и событие. Транзакцией управляет вызывающий код."""
    a = Assignment(
        practice_exam_id=practice_exam_id, practice_batch_id=practice_batch_id,
        ai_proctoring=body.ai_proctoring, ai_proctoring_required=body.ai_proctoring_required,
        **snapshot, teacher_id=principal.user_id, title=body.title or snapshot["test_title"], kind=LIVE if module else body.kind,
        hands_enabled=body.hands_enabled,
        target_type=body.target_type, target_id=body.target_id, target_title=target_title, lesson_id=body.lesson_id,
        opens_at=body.opens_at, deadline=body.deadline, max_attempts=body.max_attempts,
        grade_scale=body.grade_scale.stored(),
        grade_to_journal=body.grade_to_journal, grade_type_id=body.grade_type_id if body.grade_to_journal else None,
        proctoring=body.proctoring, variants=variants, result_after_review=body.result_after_review,
        students=[AssignmentStudent(student_id=s, allowed_attempts=body.max_attempts or 1, variant=numbers.get(s)) for s in student_ids],
    )
    if assignment_id is not None:
        a.id = assignment_id
    session.add(a)
    await session.flush()
    await outbox.event(
        session, "assessment.assignment.created",
        {"assignment_id": str(a.id), "title": a.title, "kind": a.kind, "teacher_id": str(a.teacher_id),
         "student_ids": [str(s) for s in student_ids], "deadline": a.deadline.isoformat() if a.deadline else None,
         "opens_at": a.opens_at.isoformat() if a.opens_at else None,
         "lesson_id": str(a.lesson_id) if a.lesson_id else None},
        actor_id=principal.user_id,
    )
    return a


async def _answered(session: AsyncSession, attempt_ids: list[UUID]) -> dict[UUID, int]:
    if not attempt_ids:
        return {}
    rows = await session.execute(
        select(AttemptAnswer.attempt_id, func.count()).where(AttemptAnswer.attempt_id.in_(attempt_ids)).group_by(AttemptAnswer.attempt_id)
    )
    return dict(rows.all())


async def _correct(session: AsyncSession, attempt_ids: list[UUID]) -> dict[UUID, int]:
    """Сколько заданий решено верно в каждой сданной попытке (развёрнутый ответ — если оценён полностью)."""
    if not attempt_ids:
        return {}
    rows = await session.execute(
        select(Submission.context_id, func.count(func.distinct(Submission.task_id)))
        .where(Submission.context_type == "assignment", Submission.context_id.in_(attempt_ids),
               (Submission.status == CORRECT) | ((Submission.status == REVIEWED) & (Submission.score >= 1)))
        .group_by(Submission.context_id)
    )
    return dict(rows.all())


async def _task_statuses(session: AsyncSession, rows: list[Attempt], assignment: Assignment) -> dict[UUID, list[str]]:
    """Статус каждого задания попытки по порядку task_order — для карточек контроля педагога."""
    if not rows:
        return {}
    in_prog_ids = [t.id for t in rows if t.status == IN_PROGRESS]
    sub_ids = [t.id for t in rows if t.status == SUBMITTED]

    drafts = {}
    checks: dict[tuple[UUID, UUID], list[str]] = {}
    if in_prog_ids:
        for aid, tid, ans, files, verdict, kind, starter in (
            await session.execute(
                select(AttemptAnswer.attempt_id, AttemptAnswer.task_id, AttemptAnswer.answer, AttemptAnswer.files,
                       AttemptAnswer.practice_correct, Task.type, Task.starter_code)
                .join(Task, Task.id == AttemptAnswer.task_id)
                .where(AttemptAnswer.attempt_id.in_(in_prog_ids))
            )
        ).all():
            drafts[(aid, tid)] = (ans or {}, files or [], verdict, kind, starter)
        for aid, tid, status in (
            await session.execute(
                select(Submission.context_id, Submission.task_id, Submission.status)
                .where(Submission.context_type == "check", Submission.context_id.in_(in_prog_ids))
                .order_by(Submission.created_at)
            )
        ).all():
            checks.setdefault((aid, tid), []).append(status)

    subs: dict[tuple[UUID, UUID], tuple[str, float | None]] = {}
    if sub_ids:
        for aid, tid, status, score in (
            await session.execute(
                select(Submission.context_id, Submission.task_id, Submission.status, Submission.score)
                .where(Submission.context_type == "assignment", Submission.context_id.in_(sub_ids))
                .order_by(Submission.created_at)
            )
        ).all():
            subs[(aid, tid)] = (status, score)

    out: dict[UUID, list[str]] = {}
    for t in rows:
        statuses: list[str] = []
        for raw_tid in t.task_order:
            tid = UUID(raw_tid)
            if t.status == IN_PROGRESS:
                chk = checks.get((t.id, tid))
                if chk:
                    if any(s == CORRECT for s in chk):
                        statuses.append("correct")
                    elif chk[-1] == CHECKING:
                        statuses.append("pending")
                    else:
                        statuses.append("incorrect")
                else:
                    ans, files, verdict, kind, starter = drafts.get((t.id, tid), ({}, [], None, None, None))
                    # На практикуме учитываем нажатие «Проверить», а не открытие редактора.
                    if assignment.module_session and kind != LONG:
                        statuses.append("empty" if verdict is None else "correct" if verdict else "incorrect")
                        continue
                    if kind == CODE and (attempts.code_check(assignment, t.student_id, raw_tid) == CODE_LIVE
                                         or ans.get("code") == starter):
                        ans = {}
                    has_ans = bool(files) or any(
                        bool(v.strip()) if isinstance(v, str) else bool(v) for v in ans.values()
                    )
                    statuses.append("answered" if has_ans else "empty")
            else:
                sub = subs.get((t.id, tid))
                if sub is None:
                    statuses.append("empty")
                else:
                    st, sc = sub
                    if st == CORRECT:
                        statuses.append("correct")
                    elif st == REVIEWED:
                        statuses.append("correct" if (sc or 0) >= 1 else "partial" if (sc or 0) > 0 else "incorrect")
                    elif st in (INCORRECT, ERROR):
                        statuses.append("incorrect")
                    else:
                        statuses.append("pending")
        out[t.id] = statuses
    return out


def _brief(
    t: Attempt,
    answered: int,
    correct: dict[UUID, int] | None = None,
    a: Assignment | None = None,
    task_statuses: dict[UUID, list[str]] | None = None,
) -> AttemptBrief:
    return AttemptBrief(
        viewing_index=(t.task_order.index(str(t.viewing_task_id))
                       if task_statuses is not None and t.status == IN_PROGRESS and t.viewing_at
                       and datetime.now(UTC) - t.viewing_at < timedelta(seconds=15)
                       and str(t.viewing_task_id) in t.task_order else None),
        hand_up=t.hand_up and t.status == IN_PROGRESS,
        id=t.id, number=t.number, status=t.status, started_at=t.started_at, submitted_at=t.submitted_at,
        auto_submitted=t.auto_submitted, finished_by_teacher=t.finished_by_teacher, screen_sharing=t.screen_sharing,
        answered=answered, total=len(t.task_order),
        correct=correct.get(t.id, 0) if correct is not None and t.status == SUBMITTED else None,
        ends_at=t.ends_at if t.status == IN_PROGRESS else None,
        current_ends_at=attempts.current_ends_at(t, a) if a is not None and t.status == IN_PROGRESS else None, score=t.score, max_score=t.max_score,
        percent=t.percent, grade=None if a and a.module_session else t.grade, checked=t.checked,
        task_statuses=task_statuses.get(t.id) if task_statuses is not None else None,
    )


async def _sync_open(session: AsyncSession, a: Assignment, rows: list[Attempt]) -> None:
    """Сдать просроченные попытки при просмотре — не дожидаясь фоновой задачи."""
    now = datetime.now(UTC)
    by_student = {r.student_id: r for r in a.students}
    for t in rows:
        if t.status == IN_PROGRESS and attempts.sync_timer(t, a, now, attempts.deadline_for(a, by_student.get(t.student_id))):
            await attempts.finalize(session, t, a, auto=True)


async def assignment_out(session: AsyncSession, a: Assignment, p: Principal, teacher_view: bool) -> AssignmentOut:
    now = datetime.now(UTC)
    show_ai = activity.enabled(a) and (not teacher_view or a.teacher_id == p.user_id)
    rows = a.students if teacher_view else [r for r in a.students if r.student_id == p.user_id]
    query = select(Attempt).where(Attempt.assignment_id == a.id).order_by(Attempt.number)
    if not teacher_view:
        query = query.where(Attempt.student_id == p.user_id)
    all_attempts = (await session.execute(query)).scalars().all()
    await _sync_open(session, a, list(all_attempts))
    answered = await _answered(session, [t.id for t in all_attempts if t.status != IN_PROGRESS])
    # Педагогу — сколько верно у каждой сданной попытки и статусы заданий; ученику — только когда работа проверена.
    correct = await _correct(session, [t.id for t in all_attempts if t.status == SUBMITTED and (teacher_view or t.checked)])
    statuses = await _task_statuses(session, list(all_attempts), a)
    for t in all_attempts:
        if t.status == IN_PROGRESS:
            answered[t.id] = sum(status != "empty" for status in statuses[t.id])
    task_statuses = statuses if teacher_view else None
    alerts: dict[UUID, int] = {}
    if a.proctoring and teacher_view:
        alerts = dict((await session.execute(
            select(ProctorEvent.student_id, func.count()).where(ProctorEvent.assignment_id == a.id, ProctorEvent.kind.in_(PROCTOR_ALERTS))
            .group_by(ProctorEvent.student_id)
        )).all())
    names = await views.names(session, [r.student_id for r in rows] + [a.teacher_id] + ([a.target_id] if a.target_type == "student" else []))
    students = sorted(
        (
            AssignmentStudentOut(
                student_id=r.student_id, full_name=names.get(r.student_id, "Ученик"), allowed_attempts=r.allowed_attempts,
                variant=attempts.variant_of(a, r.student_id),
                attempts=[_brief(t, answered.get(t.id, 0), correct if teacher_view or t.checked else None, a, task_statuses)
                          for t in all_attempts if t.student_id == r.student_id],
                proctor_alerts=alerts.get(r.student_id, 0),
            )
            for r in rows
        ),
        key=lambda s: s.full_name,
    )
    own = rows[0] if rows and not teacher_view else None
    items = attempts.items_for(a, p.user_id) if own is not None else a.items  # ученику — его вариант
    deadline = attempts.deadline_for(a, own) if own else a.deadline
    not_open_yet = bool(a.opens_at and now < a.opens_at)
    can_start, attempts_left = False, None
    if own is not None:
        mine = [t for t in all_attempts if t.student_id == p.user_id]
        limit = attempts.attempts_limit(a, own)
        attempts_left = None if limit is None else max(0, limit - len(mine))
        can_start = (
            a.closed_at is None and not a.paused_at and not not_open_yet and not (deadline and now >= deadline)
            and not any(t.status == IN_PROGRESS for t in mine) and (limit is None or len(mine) < limit)
        )
    test_id, test_title = a.test_id, a.test_title
    if own is not None and a.practice_exam_id and a.variants:
        variant = a.variants[attempts.variant_of(a, p.user_id) - 1]
        test_id, test_title = variant["test_id"], variant["test_title"]
    return AssignmentOut(
        practice_exam_id=a.practice_exam_id, practice_batch_id=a.practice_batch_id if teacher_view else None,
        paused_at=a.paused_at, hands_enabled=a.hands_enabled, is_module=a.module_session is not None,
        id=a.id, test_id=test_id, title=a.title, test_title=test_title, grade_level=a.grade_level,
        description=a.description, kind=a.kind,
        ai_proctoring_required=show_ai and a.ai_proctoring_required,
        ai_proctoring=show_ai, proctoring=a.proctoring, target_type=a.target_type,
        target_id=a.target_id, teacher_id=a.teacher_id, teacher_view=teacher_view,
        # Ученику — текущее имя из реплики («Фамилия Имя»), а не копия на момент выдачи.
        target_title=names.get(a.target_id, a.target_title) if a.target_type == "student" else a.target_title,
        teacher_name=names.get(a.teacher_id, "Педагог"), lesson_id=a.lesson_id, opens_at=a.opens_at,
        module=ModuleRef(id=a.module_id, title=a.module_title or "", course_id=a.course_id) if a.module_id else None,
        deadline=deadline, not_open_yet=not_open_yet, overdue=bool(deadline and (a.paused_at or now) >= deadline), closed=a.closed_at is not None,
        max_attempts=a.max_attempts, attempts_left=attempts_left,
        settings=attempts.settings_for(a, p.user_id) if own is not None else a.settings,
        tasks_count=len(items), max_score=sum(i["points"] for i in items), grade_scale=a.grade_scale,
        variants=[
            VariantOut(number=n, test_id=v["test_id"], test_title=v["test_title"], tasks_count=len(v["items"]),
                       max_score=sum(i["points"] for i in v["items"]), settings=v.get("settings", a.settings))
            for n, v in enumerate(a.variants, 1)
        ] if a.variants and teacher_view else None,
        needs_review=attempts.needs_review(a, None if teacher_view else p.user_id), result_after_review=a.defer_results,
        grade_to_journal=a.grade_to_journal,
        grade_type_id=a.grade_type_id, created_at=a.created_at, students=students, can_start=can_start, server_time=now,
    )


@router.get("/assignments", response_model=list[AssignmentOut])
async def list_assignments(
    exam: bool | None = Query(None, description="Ученику — варианты ЕГЭ и ОГЭ или остальные работы"),
    practice: bool | None = Query(None, description="Фильтр индивидуальных экзаменационных работ"),
    modules: bool | None = None,
    role: str = Query("student", pattern="^(teacher|student)$"),
    scope: str = Query("mine", pattern="^(mine|class)$",
                       description="Педагогу: mine — выданные им; class — все работы класса target_id от всех его педагогов "
                                   "(владельцу и коллеге с правом «Работы класса», решение №61)"),
    lesson_id: UUID | None = None,
    target_id: UUID | None = None,
    module_id: UUID | None = Query(None, description="Работы по модулю курса — для страницы модуля"),
    grade_level: str | None = Query(None, pattern=r"^(none|\d{1,2})$", description="Класс теста; none — класс не указан"),
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=100, description="Постранично: запросите на одну больше, чтобы узнать, есть ли ещё"),
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> list[AssignmentOut]:
    """Педагогу — выданные им работы (scope=mine) или все работы класса (scope=class — раздел «Работы класса» на странице
    класса, решение №61); ученику — выданные ему. Новые — первыми, постранично."""
    as_teacher = role == "teacher"
    if as_teacher:
        if not principal.has_any(ROLE_TEACHER, ROLE_MODERATOR):
            raise ApiError(403, "forbidden", "Недостаточно прав")
        if scope == "class":
            if not target_id or not principal.has_any(ROLE_TEACHER) or not await class_access.runs_class(target_id, principal.user_id):
                raise ApiError(404, "not_found", "Класс не найден")
            query = select(Assignment).where(
                Assignment.target_type == "group",
                Assignment.ai_proctoring.is_(False) | (Assignment.teacher_id == principal.user_id),
            )
        else:
            query = select(Assignment).where(Assignment.teacher_id == principal.user_id)
    else:
        query = select(Assignment).join(AssignmentStudent).where(AssignmentStudent.student_id == principal.user_id)
        if exam is not None:
            # В одном назначении ученикам могут достаться разные наборы задач.
            # Проверяем только свой вариант до пагинации, не раскрывая чужие номера.
            number = func.coalesce(AssignmentStudent.variant, 1) - 1
            items = func.coalesce(Assignment.variants[number]["items"], Assignment.items)
            row = func.jsonb_array_elements(items).table_valued("value").alias("position")
            missing = (
                select(1).select_from(row)
                .outerjoin(Task, Task.id == cast(row.c.value.op("->>")("task_id"), Uuid))
                .where(func.coalesce(func.cardinality(Task.exam_item_ids), 0) == 0)
                .correlate(Assignment, AssignmentStudent).exists()
            )
            is_exam = (Assignment.practice_exam_id.is_not(None) |
                       (Assignment.test_id.is_not(None) & (func.jsonb_array_length(items) > 0) & ~missing))
            query = query.where(is_exam if exam else ~is_exam)
    query = query.where(Assignment.kind != SELF)  # самостоятельные — под модулем курса и в карточке ученика
    if practice is not None:
        query = query.where(Assignment.practice_exam_id.is_not(None) if practice else Assignment.practice_exam_id.is_(None))
    if modules is not None:
        query = query.where(Assignment.test_id.is_(None) if modules else Assignment.test_id.is_not(None))
    if lesson_id:
        query = query.where(Assignment.lesson_id == lesson_id)
    if target_id:
        query = query.where(Assignment.target_id == target_id)
    if module_id:
        query = query.where(Assignment.module_id == module_id)
    if grade_level:
        query = query.where(Assignment.grade_level.is_(None) if grade_level == "none" else Assignment.grade_level == int(grade_level))
    query = query.order_by(Assignment.created_at.desc(), Assignment.id.desc()).offset(offset).limit(limit)
    found = (await session.execute(query)).scalars().all()
    out = [await assignment_out(session, a, principal, as_teacher) for a in found]
    await session.commit()  # просроченные попытки могли сдаться при просмотре
    return out


@router.get("/assignments/targets", response_model=list[AssignmentTarget])
async def assignment_targets(principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)) -> list[AssignmentTarget]:
    """Кому педагог назначал работы — для фильтра списка (группы и ученики)."""
    rows = (await session.execute(
        select(Assignment.target_type, Assignment.target_id, func.max(Assignment.target_title))
        .where(Assignment.teacher_id == principal.user_id, Assignment.kind != SELF,
               Assignment.practice_exam_id.is_(None))
        .group_by(Assignment.target_type, Assignment.target_id)
    )).all()
    names = await views.names(session, [r[1] for r in rows if r[0] == "student"])
    return sorted(
        (AssignmentTarget(target_type=t, target_id=i, target_title=names.get(i, title) if t == "student" else title) for t, i, title in rows),
        key=lambda x: (x.target_type, x.target_title.lower()),
    )


async def _self_viewer(session: AsyncSession, a: Assignment, student_id: UUID, p: Principal, write: bool) -> bool | None:
    """Самостоятельная работа (решение №44): владелец — сам ученик; его педагоги только смотрят."""
    if student_id == p.user_id:
        return False
    if not write and await access.linked(session, p.user_id, student_id):
        return True
    return None


async def _assignment(session: AsyncSession, assignment_id: UUID, p: Principal, write: bool = False) -> tuple[Assignment, bool]:
    """Работа и роль смотрящего: педагог-автор, педагог класса с правом «Работы класса» (решение №61) или ученик,
    которому выдано. write — действие педагога."""
    a = await session.get(Assignment, assignment_id)
    if a is not None and a.kind == SELF:
        role = await _self_viewer(session, a, a.target_id, p, write)
        if role is not None:
            return a, role
    elif a is not None:
        if a.teacher_id == p.user_id:
            return a, True
        if any(r.student_id == p.user_id for r in a.students):
            return a, False
        if await class_access.can_run(a, p):
            return a, True
    raise ApiError(404, "assignment_not_found", "Задание не найдено")


@router.put("/assignments/{assignment_id}/students/{student_id}/variant", response_model=AssignmentOut)
async def set_variant(
    assignment_id: UUID, student_id: UUID, body: VariantSet, principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> AssignmentOut:
    """Поменять ученику вариант (решение №48) — пока он не начал работу."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    if not a.variants or body.variant > len(a.variants):
        raise ApiError(422, "variant_invalid", "Такого варианта в работе нет")
    row = next((r for r in a.students if r.student_id == student_id), None)
    if row is None:
        raise ApiError(404, "student_not_found", "Ученику эта работа не выдана")
    started = await session.scalar(
        select(func.count()).select_from(Attempt).where(Attempt.assignment_id == a.id, Attempt.student_id == student_id)
    )
    if started:
        raise ApiError(409, "variant_locked", "Ученик уже начал работу — вариант не поменять")
    row.variant = body.variant
    await session.commit()
    return await assignment_out(session, a, principal, teacher_view=True)


@router.get("/assignments/{assignment_id}", response_model=AssignmentOut)
async def get_assignment(
    assignment_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> AssignmentOut:
    """Педагогу — сводка по ученикам (на уроке — прогресс в реальном времени), ученику — его попытки."""
    a, is_teacher = await _assignment(session, assignment_id, principal)
    out = await assignment_out(session, a, principal, is_teacher)
    await session.commit()
    return out


@router.post("/assignments/{assignment_id}/reassign", response_model=AssignmentOut)
async def reassign(
    assignment_id: UUID,
    student_id: UUID = Query(),
    deadline: datetime | None = Query(None, description="Новый личный дедлайн"),
    principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> AssignmentOut:
    """Переназначить ученику: ещё одна попытка. Все прошлые попытки сохраняются."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    row = next((r for r in a.students if r.student_id == student_id), None)
    if row is None:
        raise ApiError(404, "student_not_found", "Этому ученику задание не выдавалось")
    tried = (await session.execute(select(Attempt).where(Attempt.assignment_id == a.id, Attempt.student_id == student_id))).scalars().all()
    if any(t.status == IN_PROGRESS for t in tried):
        raise ApiError(409, "attempt_in_progress", "Ученик ещё проходит тест")
    if deadline is not None and (deadline.tzinfo is None or deadline <= datetime.now(UTC)):
        raise ApiError(422, "deadline_past", "Укажите будущий дедлайн с часовым поясом")
    if a.max_attempts is not None:
        row.allowed_attempts = max(row.allowed_attempts, len(tried) + 1)
    row.deadline = deadline
    if a.kind == LIVE:
        a.closed_at = None
    await outbox.event(
        session, "assessment.assignment.reassigned",
        {"assignment_id": str(a.id), "title": a.title, "kind": a.kind, "teacher_id": str(a.teacher_id),
         "student_id": str(student_id), "deadline": deadline.isoformat() if deadline else None},
        actor_id=principal.user_id,
    )
    await session.commit()
    return await assignment_out(session, a, principal, teacher_view=True)


async def _drop_attempts(session: AsyncSession, a: Assignment, student_ids: set[UUID] | None) -> None:
    """Удалить попытки (с ответами и отправками) — всех учеников или перечисленных."""
    query = select(Attempt).where(Attempt.assignment_id == a.id)
    if student_ids is not None:
        query = query.where(Attempt.student_id.in_(student_ids))
    tried = (await session.execute(query)).scalars().all()
    if tried:
        # Отправки работы и проверки кода по кнопке (решение №49) — вместе с попытками.
        await session.execute(delete(Submission).where(Submission.context_type.in_(("assignment", "check")),
                                                       Submission.context_id.in_([t.id for t in tried])))
        for t in tried:
            await outbox.event(session, "assessment.attempt.removed", {"attempt_id": str(t.id)})
            await session.delete(t)


@router.get("/assignments/{assignment_id}/parts", response_model=list[AssignmentPart])
async def assignment_parts(
    assignment_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)
) -> list[AssignmentPart]:
    """Педагогу — задания выданной работы с баллами по вариантам и баллы в тестах сейчас (для правки, решение №52)."""
    a, is_teacher = await _assignment(session, assignment_id, principal)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    parts = [(n, UUID(v["test_id"]), v["test_title"], v["items"]) for n, v in enumerate(a.variants, 1)] if a.variants \
        else [(None, a.test_id, a.test_title, a.items)]
    ids = {UUID(i["task_id"]) for *_, items in parts for i in items}
    tasks = {t.id: t for t in (await session.execute(select(Task).where(Task.id.in_(ids)))).scalars()}
    tests = {t.id: t for t in (await session.execute(select(Test).where(Test.id.in_([p[1] for p in parts])))).scalars()}
    out = []
    for variant, test_id, title, items in parts:
        now = {str(i.task_id): i.points for i in tests[test_id].items} if test_id in tests else {}
        out.append(AssignmentPart(
            variant=variant, test_id=test_id, test_title=title,
            items=[AssignmentPartItem(task_id=i["task_id"], number=tasks[UUID(i["task_id"])].number,
                                      title=tasks[UUID(i["task_id"])].title, points=i["points"])
                   for i in items if UUID(i["task_id"]) in tasks],
            test_points=[now.get(i["task_id"]) for i in items if UUID(i["task_id"]) in tasks],
        ))
    return out


@router.patch("/assignments/{assignment_id}", response_model=AssignmentOut)
async def update_assignment(
    assignment_id: UUID, body: AssignmentUpdate, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)
) -> AssignmentOut:
    """Изменить выданную работу (решение №52): название, сроки, попытки, критерии, баллы за задания, «результаты после
    проверки». Баллы, критерии и «результаты после проверки» пересчитывают сданные попытки — оценки в журнале обновятся;
    оценки, поставленные педагогом вручную, не меняются."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    sent = body.model_fields_set
    if body.title is not None:
        a.title = body.title
    if "opens_at" in sent:
        a.opens_at = body.opens_at
    if "deadline" in sent:
        a.deadline = body.deadline
    if a.opens_at and a.deadline and a.deadline <= a.opens_at:
        raise ApiError(422, "deadline_before_open", "Тест должен закрываться позже, чем откроется")
    if "max_attempts" in sent:
        a.max_attempts = body.max_attempts
    recount = False
    if not a.module_session and body.grade_scale is not None and body.grade_scale.stored() != a.grade_scale:
        a.grade_scale, recount = body.grade_scale.stored(), True
    if not a.module_session and body.result_after_review is not None and body.result_after_review != a.result_after_review:
        a.result_after_review, recount = body.result_after_review, True

    # Баллы — по вариантам: у каждого свой список по порядку заданий.
    lists = [v["items"] for v in a.variants] if a.variants else [a.items]
    if body.points_from_tests:
        test_ids = [UUID(v["test_id"]) for v in a.variants] if a.variants else [a.test_id]
        found = {t.id: t for t in (await session.execute(select(Test).where(Test.id.in_(test_ids)))).scalars()}
        new = []
        for tid, items in zip(test_ids, lists, strict=True):
            current = {str(i.task_id): i.points for i in found[tid].items} if tid in found else {}
            new.append([current.get(i["task_id"], i["points"]) for i in items])
    elif body.points is not None:
        if len(body.points) != len(lists) or any(len(p) != len(items) for p, items in zip(body.points, lists, strict=True)):
            raise ApiError(422, "points_shape", "Баллы нужно указать для каждого задания каждого варианта")
        new = body.points
    else:
        new = None
    if new is not None and new != [[i["points"] for i in items] for items in lists]:
        fixed = [[dict(i, points=p) for i, p in zip(items, pts, strict=True)] for items, pts in zip(lists, new, strict=True)]
        if a.variants:
            a.variants = [dict(v, items=f) for v, f in zip(a.variants, fixed, strict=True)]
            a.items = fixed[0]
        else:
            a.items = fixed[0]
        recount = True
    await session.flush()
    if recount:
        done = (await session.execute(
            select(Attempt).where(Attempt.assignment_id == a.id, Attempt.status == SUBMITTED).with_for_update()
        )).scalars().all()
        for t in done:
            await attempts.recompute(session, t, a)
    await outbox.event(
        session, "assessment.assignment.updated",
        {"assignment_id": str(a.id), "title": a.title, "teacher_id": str(a.teacher_id),
         "opens_at": a.opens_at.isoformat() if a.opens_at else None, "deadline": a.deadline.isoformat() if a.deadline else None},
        actor_id=principal.user_id,
    )
    await session.commit()
    return await assignment_out(session, a, principal, teacher_view=True)


@router.delete("/assignments/{assignment_id}", status_code=204)
async def delete_assignment(assignment_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)) -> None:
    """Удалить назначенный тест целиком: у всех учеников, с попытками и оценками в журнале (academic — по событию)."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    await _delete(session, a, principal)
    await session.commit()


async def _delete(session: AsyncSession, a: Assignment, principal: Principal) -> None:
    student_ids = [str(r.student_id) for r in a.students]
    await _drop_attempts(session, a, None)
    await session.delete(a)
    await outbox.event(
        session, "assessment.assignment.deleted",
        {"assignment_id": str(a.id), "title": a.title, "teacher_id": str(a.teacher_id), "student_ids": student_ids},
        actor_id=principal.user_id,
    )


@router.post("/assignments/{assignment_id}/add-students", response_model=AssignmentOut)
async def add_students(
    assignment_id: UUID, body: AddStudentsIn, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)
) -> AssignmentOut:
    """Добавить отдельных привязанных учеников в уже назначенную работу (решение №89)."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    existing = {r.student_id for r in a.students}
    to_add: list[UUID] = []
    for sid in body.student_ids:
        if sid in existing or sid in to_add:
            continue
        if not await access.linked(session, principal.user_id, sid):
            raise ApiError(404, "student_not_found", "Ученик не привязан к вам")
        to_add.append(sid)
    if not to_add:
        return await assignment_out(session, a, principal, teacher_view=True)

    numbers: dict[UUID, int] = {}
    if a.variants:
        count = len(a.variants)
        if any(not 1 <= v <= count for v in body.variants.values()):
            raise ApiError(422, "variant_invalid", "Такого варианта в работе нет")
        initial = [0] * count
        for r in a.students:
            v = r.variant or 1
            if 1 <= v <= count:
                initial[v - 1] += 1
        numbers = distribute(to_add, count, body.variants, initial=initial)

    for sid in to_add:
        a.students.append(AssignmentStudent(student_id=sid, allowed_attempts=a.max_attempts or 1, variant=numbers.get(sid)))
    await session.flush()
    await outbox.event(
        session, "assessment.assignment.students_added",
        {"assignment_id": str(a.id), "title": a.title, "kind": a.kind, "teacher_id": str(a.teacher_id),
         "student_ids": [str(s) for s in to_add], "deadline": a.deadline.isoformat() if a.deadline else None,
         "opens_at": a.opens_at.isoformat() if a.opens_at else None,
         "lesson_id": str(a.lesson_id) if a.lesson_id else None},
        actor_id=principal.user_id,
    )
    await session.commit()
    return await assignment_out(session, a, principal, teacher_view=True)


@router.post("/assignments/{assignment_id}/remove-students", response_model=RemovedOut)
async def remove_students(
    assignment_id: UUID, body: RemoveStudentsIn, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)
) -> RemovedOut:
    """Убрать работу у конкретных учеников или у всех, кто её не сдал. Их попытки и оценки в журнале удаляются.
    Если учеников не осталось — назначение удаляется целиком."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    targets = {r.student_id for r in a.students if r.student_id in set(body.student_ids)}
    if body.not_submitted:
        done = set((await session.execute(
            select(Attempt.student_id).where(Attempt.assignment_id == a.id, Attempt.status == SUBMITTED)
        )).scalars())
        targets |= {r.student_id for r in a.students if r.student_id not in done}
    if not targets:
        return RemovedOut(removed=0, deleted=False)
    if targets == {r.student_id for r in a.students}:
        await _delete(session, a, principal)
        await session.commit()
        return RemovedOut(removed=len(targets), deleted=True)
    await _drop_attempts(session, a, targets)
    a.students = [r for r in a.students if r.student_id not in targets]
    await outbox.event(
        session, "assessment.assignment.students_removed",
        {"assignment_id": str(a.id), "title": a.title, "teacher_id": str(a.teacher_id), "student_ids": [str(s) for s in targets]},
        actor_id=principal.user_id,
    )
    await session.commit()
    return RemovedOut(removed=len(targets), deleted=False)


@router.post("/assignments/{assignment_id}/close", response_model=AssignmentOut)
async def close(assignment_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)) -> AssignmentOut:
    """Завершить тест на уроке: незавершённые попытки сдаются с тем, что ученики успели ответить."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    a.paused_at = None
    a.closed_at = a.closed_at or datetime.now(UTC)
    for t in (await session.execute(select(Attempt).where(Attempt.assignment_id == a.id, Attempt.status == IN_PROGRESS).with_for_update())).scalars():
        await attempts.finalize(session, t, a, auto=True)
    await session.commit()
    return await assignment_out(session, a, principal, teacher_view=True)


# ---------- прохождение ----------


@router.post("/assignments/{assignment_id}/start", response_model=AttemptOut)
async def start(
    assignment_id: UUID, body: StartIn | None = None, principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> AttemptOut:
    """Начать попытку (или вернуться к начатой). Порядок заданий и вариантов — свой у каждого ученика.
    С прокторингом новая попытка начинается только с согласием ученика на мониторинг."""
    a, is_teacher = await _assignment(session, assignment_id, principal)
    if is_teacher:
        raise ApiError(403, "forbidden", "Тест проходят ученики")
    row = next(r for r in a.students if r.student_id == principal.user_id)
    mine = (await session.execute(
        select(Attempt).where(Attempt.assignment_id == a.id, Attempt.student_id == principal.user_id).with_for_update()
    )).scalars().all()
    await _sync_open(session, a, list(mine))
    current = next((t for t in mine if t.status == IN_PROGRESS), None)
    if current is None:
        _running(a)
        now = datetime.now(UTC)
        deadline = attempts.deadline_for(a, row)
        if a.closed_at is not None:
            raise ApiError(409, "assignment_closed", "Педагог завершил тест")
        if a.opens_at and now < a.opens_at:
            raise ApiError(409, "not_open_yet", "Тест ещё не открыт")
        if deadline and now >= deadline:
            raise ApiError(409, "overdue", "Срок сдачи прошёл")
        limit = attempts.attempts_limit(a, row)
        if limit is not None and len(mine) >= limit:
            raise ApiError(409, "already_submitted", "Попытки закончились. Пройти ещё раз можно, если педагог переназначит")
        if a.proctoring and not (body and body.consent):
            raise ApiError(409, "consent_required", "Тест с прокторингом: нужно согласие на мониторинг экрана")
        # Проверяем до запуска таймера. Без подтверждения допустим только добровольный режим.
        if a.ai_proctoring_required and not activity.enabled(a):
            raise ApiError(409, "pilot_closed", "ИИ-прокторинг приостановлен. Обратитесь к педагогу")
        consent_id = body.ai_consent_id if body and activity.enabled(a) else None
        state = await activity.consent(principal.user_id, optional=not a.ai_proctoring_required) if consent_id else {}
        data = None
        if consent_id and state.get("consent_id") == str(consent_id):
            try:
                data = await activity.snapshot(session, a.items, a.variants)
            except ApiError as exc:
                if a.ai_proctoring_required or exc.code != "ai_exam_only":
                    raise
        elif a.ai_proctoring_required:
            raise ApiError(409, "ai_consent_required", "Для начала работы нужно действующее согласие на ИИ-прокторинг")
        now = datetime.now(UTC)
        if deadline and now >= deadline:
            raise ApiError(409, "overdue", "Срок сдачи прошёл")
        settings = attempts.settings_for(a, principal.user_id)
        order = [i["task_id"] for i in attempts.items_for(a, principal.user_id)]
        rnd = random.SystemRandom()
        if settings.get("order_mode") == "random":
            rnd.shuffle(order)
        option_orders = {}
        if settings.get("shuffle_options"):
            tasks = (await session.execute(select(Task).where(Task.id.in_([UUID(i) for i in order]), Task.type == CHOICE))).scalars()
            for t in tasks:
                ids = [str(o.id) for o in t.options]
                rnd.shuffle(ids)
                option_orders[str(t.id)] = ids
        limit = settings.get("time_limit_s")
        current = Attempt(
            assignment_id=a.id, student_id=principal.user_id, number=len(mine) + 1, status=IN_PROGRESS, started_at=now,
            ends_at=now + timedelta(seconds=limit) if settings.get("time_mode") == "total" else None,
            learning={"tags": await learning.tags(session, [UUID(i) for i in order], snapshot=True)},
            task_order=order, option_orders=option_orders,
            current_started_at=now if settings.get("time_mode") == "per_task" else None,
            proctor_consent_at=now if a.proctoring else None,
            ai_consent_id=consent_id if data else None,
            ai_consent_version=state["version"] if data else None,
            ai_snapshot={key: data[key] for key in order} if data else None,
        )
        session.add(current)
        await session.flush()
        if a.proctoring:
            session.add(ProctorEvent(attempt_id=current.id, assignment_id=a.id, student_id=principal.user_id, kind="consent", at=now))
        await outbox.event(
            session, "assessment.attempt.started",
            {"attempt_id": str(current.id), "assignment_id": str(a.id), "student_id": str(principal.user_id),
             "teacher_id": str(a.teacher_id), "watcher_ids": await class_access.watchers(a)},
            actor_id=principal.user_id,
        )
    await session.commit()
    return await attempt_out(session, current, a, principal, teacher_view=False)


async def _attempt(
    session: AsyncSession, attempt_id: UUID, p: Principal, lock: bool = False, write: bool = False
) -> tuple[Attempt, Assignment, bool]:
    t = await session.get(Attempt, attempt_id, with_for_update=lock)
    if t is not None and (a := await session.get(Assignment, t.assignment_id)).kind == SELF:
        role = await _self_viewer(session, a, t.student_id, p, write)
        if role is not None:
            return t, a, role
    elif t is not None:
        a = await session.get(Assignment, t.assignment_id)
        if a.teacher_id == p.user_id:
            return t, a, True
        if t.student_id == p.user_id:
            return t, a, False
        if await class_access.can_run(a, p):
            return t, a, True
    raise ApiError(404, "attempt_not_found", "Попытка не найдена")


async def _exam_in_progress(session, t: Attempt, a: Assignment, tasks=None) -> bool:
    """Учитываем фактический вариант. В библиотеке сохраняем самопроверку."""
    if a.module_session or t.status != IN_PROGRESS or not t.task_order:
        return False
    if a.practice_exam_id:
        return True
    if tasks is not None:
        return len(tasks) == len(t.task_order) and all(task.exam_item_ids for task in tasks.values())
    count = await session.scalar(select(func.count()).select_from(Task).where(
        Task.id.in_([UUID(i) for i in t.task_order]), func.cardinality(Task.exam_item_ids) > 0,
    ))
    return count == len(t.task_order)


async def attempt_out(session: AsyncSession, t: Attempt, a: Assignment, p: Principal, teacher_view: bool) -> AttemptOut:
    """Попытка: ученику — задания без ответов (до сдачи) и с результатами (после), педагогу — всё, с ключами."""
    teacher_versions = dict((await session.execute(select(CodeRevision.task_id, func.max(CodeRevision.version)).where(
        CodeRevision.attempt_id == t.id, CodeRevision.teacher.is_(True)).group_by(CodeRevision.task_id))).all())
    submitted = t.status == SUBMITTED
    tasks = {x.id: x for x in (await session.execute(select(Task).where(Task.id.in_([UUID(i) for i in t.task_order])))).scalars()}
    drafts = {d.task_id: d for d in (await session.execute(select(AttemptAnswer).where(AttemptAnswer.attempt_id == t.id))).scalars()}
    subs = await attempts.latest_submissions(session, t.id) if submitted else {}
    # В старых снимках есть файлы и ссылки. В уроке доступны только задания и текстовая теория.
    lesson = None
    if a.module_session:
        lesson = {key: a.module_session.get(key) for key in ("course_title", "section_title", "layout")}
        lesson["practice"] = True
        lesson["materials"] = []
        for m in a.module_session["materials"]:
            step = m.get("step", 0)
            if m.get("task_id"):
                lesson["materials"].append({"kind": "task", "task_id": m["task_id"], "step": step})
            elif m.get("kind") in ("card", "text"):
                lesson["materials"].append({
                    "id": m.get("id"), "kind": m["kind"], "step": step,
                    "title": m.get("title", ""), "body": m.get("body", ""),
                    "collapsed_by_default": m.get("collapsed_by_default", False),
                })
    urls = await _file_urls([*subs.values(), *[_Files(d.files) for d in drafts.values()]])
    points = {i["task_id"]: i["points"] for i in attempts.items_for(a, t.student_id)}
    with_file = attempts.solution_tasks(a, t.student_id)
    checks = await _checks(session, t.id)
    settings = attempts.settings_for(a, t.student_id)
    per_task = settings.get("time_mode") == "per_task"
    # «Оценка после проверки педагогом» (решение №49): до проверки ученик не видит ни итога, ни «верно/неверно», ни разбора.
    hidden = not teacher_view and a.defer_results and t.reviewed_at is None

    exam = not teacher_view and await _exam_in_progress(session, t, a, tasks)
    out: list[AttemptTask] = []
    for n, task_id in enumerate(t.task_order):
        task = tasks.get(UUID(task_id))
        if task is None:
            continue
        # Таймер на каждое задание: следующие задания до своей очереди не показываются.
        if per_task and not submitted and not teacher_view and n > t.current_index:
            break
        # Педагог работы видит ключи всех её задач — и личных задач коллеги, чьим тестом он поделился (решение №58).
        view = await views.full(session, task, p if teacher_view else None, key=True if teacher_view else None)
        if order := t.option_orders.get(task_id):
            pos = {oid: i for i, oid in enumerate(order)}
            view.options.sort(key=lambda o: pos.get(str(o.id), 0))
        # Самопроверка в модуле не открывает разбор, пока педагог не завершит урок для всех.
        if submitted and not hidden and (not lesson or a.closed_at is not None):
            view.explanation = task.explanation
        sub, draft = subs.get(task.id), drafts.get(task.id)
        answer = sub.answer if sub else (draft.answer if draft else None)
        files = sub.files if sub else (draft.files if draft else [])
        mode = attempts.code_check(a, t.student_id, task_id) if task.type == CODE else None
        if exam and mode == CODE_LIVE:
            mode = CODE_AFTER
        out.append(AttemptTask(
            practice_correct=draft.practice_correct if lesson and draft else None,
            practice_best=(
                any(r.status == CORRECT for r in checks[task.id])
                if lesson and teacher_view and task.id in checks else None
            ),
            teacher_version=teacher_versions.get(task.id, 0), task=view, points=points.get(task_id, 1), answer=answer,
            files=[FileRef(**f, url=urls.get(f["id"])) for f in files],
            locked=submitted or (per_task and n < t.current_index), solution_file=task_id in with_file,
            solution_optional=task_id in (t.learning or {}).get("tags", {}) and task_id not in with_file,
            code_check=mode,
            check=_check_out(checks.get(task.id, []), len(task.tests), hidden) if task.type == CODE and mode == CODE_LIVE else None,
            result=views.submission_out(sub, with_log=teacher_view, urls=urls) if sub and not hidden else None,
            earned=attempts._earned(sub, points.get(task_id, 1)) if submitted and (t.checked or teacher_view) else None,
        ))
    return AttemptOut(
        ai_proctoring=bool(activity.enabled(a) and t.ai_consent_id and not submitted and not teacher_view),
        module_session=lesson, paused_at=a.paused_at, hands_enabled=a.hands_enabled, hand_up=t.hand_up,
        id=t.id, assignment_id=a.id, self_study=a.kind == SELF, title=a.title, student_id=t.student_id, number=t.number, status=t.status,
        settings=settings, started_at=t.started_at, ends_at=t.ends_at, current_index=t.current_index,
        current_ends_at=attempts.current_ends_at(t, a) if not submitted else None, submitted_at=t.submitted_at,
        auto_submitted=t.auto_submitted, score=t.score if t.checked or teacher_view else None, max_score=t.max_score,
        percent=t.percent, grade=None if a and a.module_session else t.grade, checked=t.checked, needs_review=attempts.needs_review(a, t.student_id), reviewed_at=t.reviewed_at,
        grade_override=None if a.module_session else t.grade_override, grade_scale=a.grade_scale, server_time=datetime.now(UTC), proctoring=a.proctoring,
        finished_by_teacher=t.finished_by_teacher, screen_ok=_screen_ok(t, a), tasks=out, results_hidden=hidden and submitted,
    )


class _Files:
    """Обёртка, чтобы получить ссылки на файлы черновиков тем же способом, что и для отправок."""

    def __init__(self, files: list[dict]) -> None:
        self.files = files


def _screen_ok(t: Attempt, a: Assignment) -> bool:
    """Прокторинг: пока ученик не показывает экран (по данным сервера видеосвязи), ответы не принимаются."""
    return not a.proctoring or t.status != IN_PROGRESS or t.screen_sharing


def _closed(t: Attempt) -> ApiError:
    if t.finished_by_teacher:
        return ApiError(409, "finished_by_teacher", "Педагог завершил работу — ответы сохранены и отправлены")
    return ApiError(409, "time_over", "Время вышло — работа сдана автоматически")


SCREEN_REQUIRED = ApiError(409, "screen_required", "Покажите экран, чтобы продолжить — это тест с прокторингом")


async def _synced(session: AsyncSession, t: Attempt, a: Assignment) -> bool:
    """Продвинуть таймер; если время вышло — сдать. Возвращает True, если попытка ещё идёт."""
    row = next((r for r in a.students if r.student_id == t.student_id), None)
    if t.status == IN_PROGRESS and attempts.sync_timer(t, a, datetime.now(UTC), attempts.deadline_for(a, row)):
        await attempts.finalize(session, t, a, auto=True)
    return t.status == IN_PROGRESS


@router.get("/attempts/{attempt_id}", response_model=AttemptOut)
async def get_attempt(attempt_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> AttemptOut:
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True)
    await _synced(session, t, a)
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=is_teacher)


@router.put("/attempts/{attempt_id}/answers/{task_id}", response_model=AttemptOut)
async def save_answer(
    attempt_id: UUID,
    task_id: UUID,
    body: DraftIn,
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> AttemptOut:
    """Сохранить черновик ответа. Проверка — только после сдачи всей работы."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True)
    _running(a)
    if is_teacher:
        raise ApiError(403, "forbidden", "Отвечает ученик")
    if not await _synced(session, t, a):
        await session.commit()
        raise _closed(t)
    if not _screen_ok(t, a):
        raise SCREEN_REQUIRED
    if str(task_id) not in t.task_order:
        raise ApiError(404, "task_not_found", "Такого задания нет в работе")
    if attempts.settings_for(a, t.student_id).get("time_mode") == "per_task" and t.task_order.index(str(task_id)) != t.current_index:
        raise ApiError(409, "task_locked", "К этому заданию уже нельзя вернуться")
    task = await session.get(Task, task_id)
    draft = await session.get(AttemptAnswer, (t.id, task_id)) or AttemptAnswer(attempt_id=t.id, task_id=task_id, files=[])

    files = [f for f in draft.files if UUID(f["id"]) in body.file_ids]
    new_ids = [i for i in body.file_ids if str(i) not in {f["id"] for f in files}]
    files_allowed = str(task_id) in (t.learning or {}).get("tags", {}) or (task.type == LONG and task.file_mode != "none") or str(task_id) in attempts.solution_tasks(a, t.student_id)
    if (new_ids or files) and not files_allowed:
        raise ApiError(422, "files_not_allowed", "К этому заданию нельзя прикрепить файл")
    if new_ids:
        claimed = await media.post(
            "/internal/files/claim",
            json={"owner_id": str(principal.user_id), "purpose": "answer", "file_ids": [str(i) for i in new_ids], "claimed_by": "assessment"},
        )
        files += [{k: f[k] for k in ("id", "filename", "mime", "size")} for f in claimed]
    if task.type == CODE:
        await _student_code(session, t, task_id, body.teacher_version, body.answer.code or "")
    incoming = body.answer.model_dump(exclude_none=True, mode="json")
    if incoming != draft.answer:
        draft.practice_correct = None
    learning.saved(t, task_id, draft.answer, incoming)
    if activity.enabled(a):
        activity.saved(session, t, task_id, draft.answer, incoming)
    draft.answer = incoming
    draft.files = files
    draft.updated_at = datetime.now(UTC)
    session.add(draft)
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=False)


async def _student_code(session: AsyncSession, t: Attempt, task_id: UUID, teacher_version: int, code: str) -> None:
    previous = await session.scalar(select(CodeRevision).where(
        CodeRevision.attempt_id == t.id, CodeRevision.task_id == task_id, CodeRevision.teacher.is_(True)
    ).order_by(CodeRevision.version.desc()).limit(1))
    if previous and previous.version != teacher_version:
        raise ApiError(409, "teacher_edit", "Код обновился. Повторите проверку.",
                       {"code": previous.source, "version": previous.version})
    await _record_code(session, t, task_id, t.student_id, False, code)


@router.post("/attempts/{attempt_id}/tasks/{task_id}/practice")
async def check_lesson_answer(attempt_id: UUID, task_id: UUID, principal: Principal = Depends(auth.principal),
                              session: AsyncSession = Depends(db.session)) -> bool:
    """Проверяем сохранённый ответ в уроке, не создавая итоговую отправку и не раскрывая ключ."""
    t, a, staff = await _attempt(session, attempt_id, principal, lock=True)
    if staff or not a.module_session or str(task_id) not in t.task_order:
        raise ApiError(403, "disabled", "Проверка недоступна")
    _running(a)
    if not await _synced(session, t, a):
        await session.commit()
        raise _closed(t)
    if not _screen_ok(t, a):
        raise SCREEN_REQUIRED
    task = await session.get(Task, task_id)
    draft = await session.get(AttemptAnswer, (t.id, task_id))
    if not task or task.type in (CODE, LONG) or not draft:
        raise ApiError(422, "empty", "Сначала дайте ответ")
    sub = attempts.build_submission(task, draft.answer, [], t.student_id, t.id, datetime.now(UTC),
                                    compact_pair=await answer_layout.compact_pair(session, task, draft.answer))
    if not sub:
        raise ApiError(422, "empty", "Сначала дайте ответ")
    # Успешная проверка в уроке сразу доступна в соответствующей карточке курса.
    if draft.practice_correct is None:
        sub.context_type = "check"
        session.add(sub)
    draft.practice_correct = sub.status == CORRECT
    await session.commit()
    return sub.status == CORRECT


@router.post("/attempts/{attempt_id}/tasks/{task_id}/check", response_model=AttemptOut)
async def check_code(
    attempt_id: UUID,
    task_id: UUID,
    body: CodeCheckIn,
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> AttemptOut:
    """Проверить код по кнопке (решение №49) — если так задано в тесте. Ученик видит, сколько тестов не прошло;
    проверять можно сколько угодно раз, в оценку пойдёт лучшая проверка. Код сохраняется как черновик."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True)
    _running(a)
    if is_teacher:
        raise ApiError(403, "forbidden", "Отвечает ученик")
    if not await _synced(session, t, a):
        await session.commit()
        raise _closed(t)
    if not _screen_ok(t, a):
        raise SCREEN_REQUIRED
    if str(task_id) not in t.task_order:
        raise ApiError(404, "task_not_found", "Такого задания нет в работе")
    task = await session.get(Task, task_id)
    if (not task or task.type != CODE or attempts.code_check(a, t.student_id, str(task_id)) != CODE_LIVE
            or await _exam_in_progress(session, t, a)):
        raise ApiError(409, "check_not_allowed", "Эту задачу проверят после сдачи работы")
    if attempts.settings_for(a, t.student_id).get("time_mode") == "per_task" and t.task_order.index(str(task_id)) != t.current_index:
        raise ApiError(409, "task_locked", "К этому заданию уже нельзя вернуться")
    if not body.code.strip():
        raise ApiError(422, "code_empty", "Напишите код")
    running = await session.scalar(
        select(func.count()).select_from(Submission).where(
            Submission.context_type == "check", Submission.context_id == t.id, Submission.task_id == task_id,
            Submission.status == CHECKING,
        )
    )
    if running:
        raise ApiError(409, "check_running", "Предыдущая проверка ещё идёт")
    now = datetime.now(UTC)
    draft = await session.get(AttemptAnswer, (t.id, task_id)) or AttemptAnswer(attempt_id=t.id, task_id=task_id, files=[])
    await _student_code(session, t, task_id, body.teacher_version, body.code)
    learning.saved(t, task_id, draft.answer, {"code": body.code})
    if activity.enabled(a):
        activity.saved(session, t, task_id, draft.answer, {"code": body.code})
        activity.record(session, t, "code_run", task_id)
    draft.answer, draft.updated_at = {"code": body.code}, now
    session.add(draft)
    sub = Submission(task_id=task_id, student_id=t.student_id, context_type="check", context_id=t.id,
                     answer={"code": body.code}, files=[], status=CHECKING, created_at=now)
    session.add(sub)
    await session.flush()
    await outbox.command(session, queue="assessment.code", type="assessment.code.check",
                         data={"submission_id": str(sub.id)}, actor_id=t.student_id)
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=False)


async def _checks(session: AsyncSession, attempt_id: UUID) -> dict[UUID, list[Submission]]:
    """Проверки по кнопке в попытке — по задачам, по порядку."""
    out: dict[UUID, list[Submission]] = {}
    for s in (await session.execute(
        select(Submission).where(Submission.context_type == "check", Submission.context_id == attempt_id).order_by(Submission.created_at)
    )).scalars():
        out.setdefault(s.task_id, []).append(s)
    return out


def _check_out(checks: list[Submission], total: int, hidden: bool = False) -> CodeCheckOut | None:
    """total — тестов у задачи: песочница останавливается на первом упавшем, поэтому «не прошли» — все, кроме пройденных."""
    if not checks:
        return None
    last = checks[-1]
    if hidden:
        return CodeCheckOut(status=CHECKING if last.status == CHECKING else "hidden", failed=None, count=len(checks))
    done = last.status in (CORRECT, INCORRECT)
    passed = sum(1 for c in last.run_log or [] if c.get("status") == "passed")
    return CodeCheckOut(
        forbidden_word=last.forbidden_word, failed_test=last.failed_test,
        status=last.status, failed=(0 if last.status == CORRECT else max(1, total - passed)) if done else None,
        total=total if done else None, count=len(checks), passed_once=any(c.status == CORRECT for c in checks),
    )


@router.post("/attempts/{attempt_id}/next", response_model=AttemptOut)
async def next_task(attempt_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> AttemptOut:
    """Таймер на каждое задание: перейти к следующему (вернуться нельзя). После последнего — сдача."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True)
    _running(a)
    if is_teacher or attempts.settings_for(a, t.student_id).get("time_mode") != "per_task":
        raise ApiError(409, "not_sequential", "В этой работе задания открыты все сразу")
    if await _synced(session, t, a):
        if not _screen_ok(t, a):
            raise SCREEN_REQUIRED
        current = t.task_order[t.current_index]
        if current in attempts.solution_tasks(a, t.student_id) and current in (t.learning or {}).get("tags", {}):
            draft = await session.get(AttemptAnswer, (t.id, UUID(current)))
            if not draft or not draft.files:
                raise ApiError(422, "file_required", "Приложите файл с решением перед переходом")
        t.current_index += 1
        t.current_started_at = datetime.now(UTC)
        if t.current_index >= len(t.task_order):
            await attempts.finalize(session, t, a, auto=False)
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=False)


@router.get("/attempts/{attempt_id}/status", response_model=AttemptStatusOut)
async def attempt_status(attempt_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> AttemptStatusOut:
    t, a, _ = await _attempt(session, attempt_id, principal, lock=True)
    await _synced(session, t, a)
    await session.commit()
    return AttemptStatusOut(status=t.status, screen_ok=_screen_ok(t, a), finished_by_teacher=t.finished_by_teacher)


@router.post("/attempts/{attempt_id}/finish", response_model=AttemptOut)
async def finish_by_teacher(attempt_id: UUID, principal: Principal = Depends(auth.principal),
                            session: AsyncSession = Depends(db.session)) -> AttemptOut:
    """Педагог завершает попытку ученика досрочно: сохранённые ответы отправляются на проверку, как при сдаче."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True, write=True)
    if not is_teacher:
        raise ApiError(403, "forbidden", "Завершить чужую работу может только педагог")
    if await _synced(session, t, a):
        if a.proctoring:
            session.add(ProctorEvent(attempt_id=t.id, assignment_id=a.id, student_id=t.student_id, kind="finished_by_teacher"))
        await attempts.finalize(session, t, a, auto=False, by_teacher=principal.user_id)
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=True)


@router.post("/attempts/{attempt_id}/submit", response_model=AttemptOut)
async def submit(attempt_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> AttemptOut:
    """Сдать работу. Отправка — один раз; повторно — только после переназначения."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True)
    _running(a)
    if a.module_session:
        raise ApiError(403, "lesson_teacher_only", "Урок завершает педагог")
    if is_teacher:
        raise ApiError(403, "forbidden", "Сдаёт ученик")
    if t.status != IN_PROGRESS:
        raise ApiError(409, "already_submitted", "Работа уже сдана")
    if await _synced(session, t, a):
        required = attempts.solution_tasks(a, t.student_id) & set((t.learning or {}).get("tags", {}))
        if attempts.per_task_limit(a, t.student_id):
            required &= {t.task_order[t.current_index]}
        if required:
            present = {str(d.task_id) for d in await session.scalars(
                select(AttemptAnswer).where(AttemptAnswer.attempt_id == t.id)) if d.files}
            missing = [str(n) for n, k in enumerate(t.task_order, 1) if k in required - present]
            if missing:
                raise ApiError(422, "file_required", "Приложите решение к заданиям № " + ", ".join(missing))
        await attempts.finalize(session, t, a, auto=False)
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=False)


@router.post("/submissions/{submission_id}/recheck", response_model=SubmissionOut)
async def recheck(submission_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)) -> SubmissionOut:
    """Перепроверить код, если песочница была недоступна (в работе ученик не может отправить заново)."""
    sub = await session.get(Submission, submission_id, with_for_update=True)
    if sub is None or not await access.can_see_student_work(session, principal, sub.student_id):
        raise ApiError(404, "submission_not_found", "Решение не найдено")
    if sub.status != ERROR:
        raise ApiError(409, "not_failed", "Решение уже проверено")
    sub.status = CHECKING
    await outbox.command(session, queue="assessment.code", type="assessment.code.check", data={"submission_id": str(sub.id)},
                         actor_id=principal.user_id)
    await session.commit()
    return views.submission_out(sub, with_log=True)


@router.post("/attempts/{attempt_id}/review", response_model=AttemptOut)
async def review_attempt(
    attempt_id: UUID, body: AttemptReviewIn, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)
) -> AttemptOut:
    """Проверка работы педагогом: засчитать или не засчитать задания (в том числе проверенные автоматически)
    и поставить оценку вручную (null — по критериям работы). После этого итог виден ученику и уходит в журнал."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal, lock=True, write=True)
    if not is_teacher:
        raise ApiError(404, "attempt_not_found", "Попытка не найдена")
    if t.status != SUBMITTED:
        raise ApiError(409, "not_submitted", "Ученик ещё не сдал работу")
    if a.module_session and body.grade is not None:
        raise ApiError(422, "lesson_no_grade", "За урок по модулю оценка не выставляется")
    unknown = [str(i) for i in {*body.tasks, *body.points} if str(i) not in t.task_order]
    if unknown:
        raise ApiError(422, "task_not_found", "Такого задания нет в работе", {"task_ids": unknown})
    now = datetime.now(UTC)
    subs = await attempts.latest_submissions(session, t.id)
    item_points = {UUID(i["task_id"]): i["points"] for i in attempts.items_for(a, t.student_id)}
    # Доля балла за задание: «верно/неверно» — 1 или 0; баллы — от 0 до баллов за задание.
    shares = {task_id: 1.0 if correct else 0.0 for task_id, correct in body.tasks.items()}
    for task_id, earned in body.points.items():
        full = item_points.get(task_id, 1)
        if not 0 <= earned <= full:
            raise ApiError(422, "points_out_of_range", f"Баллы за задание — от 0 до {full}", {"task_id": str(task_id)})
        shares[task_id] = round(earned / full, 4)
    tasks = {x.id: x for x in (await session.execute(select(Task).where(Task.id.in_(list(shares))))).scalars()}
    for task_id, share in shares.items():
        sub = subs.get(task_id)
        if sub is None:
            if not share:
                continue  # без ответа и так 0 баллов
            sub = Submission(task_id=task_id, student_id=t.student_id, context_type="assignment", context_id=t.id,
                             answer={}, files=[], created_at=now)
            session.add(sub)
        # Развёрнутый ответ и частичный балл — «проверено педагогом» с долей балла; иначе — верно/неверно.
        partial = 0 < share < 1
        sub.status = REVIEWED if tasks[task_id].type == LONG or partial else CORRECT if share else INCORRECT
        sub.score, sub.checked_at = share, sub.checked_at or now
        sub.reviewer_id, sub.reviewed_at = principal.user_id, now
    t.reviewed_at, t.grade_override = now, body.grade
    await session.flush()
    await attempts.recompute(session, t, a)
    await outbox.event(
        session, "assessment.attempt.reviewed",
        {"attempt_id": str(t.id), "assignment_id": str(a.id), "student_id": str(t.student_id), "teacher_id": str(a.teacher_id),
         "tasks": {str(k): v for k, v in body.tasks.items()}, "points": {str(k): v for k, v in body.points.items()},
         "grade": t.grade, "grade_override": body.grade, "watcher_ids": await class_access.watchers(a)},
        actor_id=principal.user_id,
    )
    await session.commit()
    return await attempt_out(session, t, a, principal, teacher_view=True)


# ---------- прокторинг ----------

MAX_PROCTOR_EVENTS = 1000  # на попытку — защита от засорения журнала


@router.post("/attempts/{attempt_id}/proctor-events", status_code=204)
async def proctor_event(
    attempt_id: UUID, body: ProctorEventIn, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> None:
    """Страница теста сообщает о событиях: показ экрана, смена вкладки, камера. Педагог видит их сразу — через комнату
    прокторинга, а здесь они сохраняются для разбора после теста."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal)
    if is_teacher or not a.proctoring:
        raise ApiError(404, "attempt_not_found", "Попытка не найдена")
    if t.status != IN_PROGRESS:
        return
    count = await session.scalar(select(func.count()).select_from(ProctorEvent).where(ProctorEvent.attempt_id == t.id))
    if count >= MAX_PROCTOR_EVENTS:
        return
    session.add(ProctorEvent(attempt_id=t.id, assignment_id=a.id, student_id=t.student_id, kind=body.kind))
    await session.commit()


@router.get("/attempts/{attempt_id}/proctor-events", response_model=list[ProctorEventOut])
async def proctor_events(attempt_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)) -> list[ProctorEventOut]:
    t, _, _ = await _attempt(session, attempt_id, principal)
    rows = (await session.execute(select(ProctorEvent).where(ProctorEvent.attempt_id == t.id).order_by(ProctorEvent.at))).scalars()
    return [ProctorEventOut(kind=e.kind, at=e.at) for e in rows]


def _running(a):
    if a.paused_at:
        raise ApiError(409, "paused", "Внимание на доску. Работа приостановлена")


async def _record_code(session, attempt, task_id, author, by_teacher, source, base=None):
    # Вызывающий держит блокировку попытки до фиксации кода и версии.
    latest = await session.scalar(select(CodeRevision).where(
        CodeRevision.attempt_id == attempt.id, CodeRevision.task_id == task_id
    ).order_by(CodeRevision.version.desc()).limit(1))
    version = latest.version if latest else 0
    if base is not None and version != base:
        raise ApiError(409, "new_version", "Ученик успел изменить код. Сверьте новую версию перед сохранением.")
    if latest and latest.source == source:
        return version
    session.add(CodeRevision(attempt_id=attempt.id, task_id=task_id, author_id=author, teacher=by_teacher,
                             version=version + 1, source=source))
    return version + 1


@router.get("/attempts/{attempt_id}/code/{task_id}")
async def history(attempt_id: UUID, task_id: UUID, after: int = 0, principal: Principal = Depends(teacher),
                  session: AsyncSession = Depends(db.session)):
    t, a, allowed = await _attempt(session, attempt_id, principal)
    if not allowed or a.kind == SELF or str(task_id) not in t.task_order:
        raise ApiError(404, "missing", "Задание недоступно")
    rows = await session.scalars(select(CodeRevision).where(
        CodeRevision.attempt_id == t.id, CodeRevision.task_id == task_id,
        CodeRevision.version > after).order_by(CodeRevision.version).limit(100))
    return [dict(version=r.version, code=r.source, teacher=r.teacher, at=r.created_at) for r in rows]


@router.get("/attempts/{attempt_id}/code/{task_id}/my-checks")
async def own_code_runs(attempt_id: UUID, task_id: UUID, offset: int = Query(0, ge=0),
                        principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)):
    """Собственные отправки ученика. Полный протокол и ключи остаются у педагога."""
    t, a, is_teacher = await _attempt(session, attempt_id, principal)
    if is_teacher or str(task_id) not in t.task_order or attempts.code_check(a, t.student_id, str(task_id)) != CODE_LIVE:
        raise ApiError(404, "missing", "Задание недоступно")
    if await _exam_in_progress(session, t, a):
        raise ApiError(403, "hidden", "Результаты откроются после сдачи работы")
    if a.defer_results and t.reviewed_at is None:
        raise ApiError(403, "hidden", "Результаты откроются после проверки")
    runs = (await session.scalars(select(Submission).join(Task, Task.id == Submission.task_id).where(
        Task.type == CODE, Submission.context_type == "check", Submission.context_id == t.id,
        Submission.student_id == principal.user_id, Submission.task_id == task_id,
    ).order_by(Submission.created_at.desc(), Submission.id.desc()).offset(offset).limit(20))).all()
    return [views.submission_out(run, with_log=False) for run in runs]


@router.get("/attempts/{attempt_id}/code/{task_id}/checks", response_model=SubmissionOut)
async def code_run(attempt_id: UUID, task_id: UUID, number: int = Query(ge=1),
                   principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)):
    """Один прогон по порядку отправки, с протоколом только для педагога этой работы."""
    t, a, allowed = await _attempt(session, attempt_id, principal)
    if not allowed or a.kind == SELF or str(task_id) not in t.task_order:
        raise ApiError(404, "missing", "Задание недоступно")
    run = await session.scalar(select(Submission).join(Task, Task.id == Submission.task_id).where(
        Task.type == CODE, Submission.context_type == "check", Submission.context_id == t.id,
        Submission.student_id == t.student_id, Submission.task_id == task_id,
    ).order_by(Submission.created_at, Submission.id).offset(number - 1).limit(1))
    if not run:
        raise ApiError(404, "missing", "Проверка не найдена")
    return views.submission_out(run, with_log=True)


@router.put("/attempts/{attempt_id}/code/{task_id}")
async def edit_code(attempt_id: UUID, task_id: UUID, base: int, body: CodeEditIn, principal: Principal = Depends(teacher),
                    session: AsyncSession = Depends(db.session)):
    t, a, allowed = await _attempt(session, attempt_id, principal, lock=True, write=True)
    if not allowed or a.kind == SELF or str(task_id) not in t.task_order or (await session.get(Task, task_id)).type != CODE:
        raise ApiError(404, "missing", "Задание недоступно")
    _running(a)
    if not await _synced(session, t, a):
        await session.commit()
        raise _closed(t)
    if attempts.per_task_limit(a, t.student_id) and t.task_order[t.current_index] != str(task_id):
        raise ApiError(409, "locked", "У ученика открыто другое задание")
    version = await _record_code(session, t, task_id, principal.user_id, True, body.code, base)
    draft = await session.get(AttemptAnswer, (t.id, task_id)) or AttemptAnswer(attempt_id=t.id, task_id=task_id)
    draft.answer = {"code": body.code}
    session.add(draft)
    await session.commit()
    return version


@router.put("/attempts/{attempt_id}/viewing")
async def viewing(attempt_id: UUID, task_id: UUID | None = None, principal: Principal = Depends(auth.principal),
                  session: AsyncSession = Depends(db.session)):
    t, a, staff = await _attempt(session, attempt_id, principal, lock=True)
    if staff or t.status != IN_PROGRESS or a.kind == SELF:
        raise ApiError(403, "disabled", "Работа недоступна")
    if task_id and (str(task_id) not in t.task_order or (
        attempts.per_task_limit(a, t.student_id) and t.task_order[t.current_index] != str(task_id)
    )):
        raise ApiError(404, "missing", "Задание недоступно")
    # Не трогаем current_index: им управляет только таймер по заданиям.
    t.viewing_task_id = task_id
    t.viewing_at = datetime.now(UTC)
    await session.commit()
    return True


@router.get("/attempts/{attempt_id}/live")
async def live(attempt_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)):
    t, a, _ = await _attempt(session, attempt_id, principal)
    latest = select(CodeRevision.task_id, func.max(CodeRevision.version).label("version")).where(
        CodeRevision.attempt_id == t.id, CodeRevision.teacher.is_(True)
    ).group_by(CodeRevision.task_id).subquery()
    edits = await session.scalars(select(CodeRevision).join(latest, (latest.c.task_id == CodeRevision.task_id) &
        (latest.c.version == CodeRevision.version)).where(CodeRevision.attempt_id == t.id))
    return dict(paused=a.paused_at is not None, enabled=a.hands_enabled, hand=t.hand_up,
                finished=t.status != IN_PROGRESS, edits={r.task_id: dict(version=r.version, code=r.source) for r in edits})


@router.put("/attempts/{attempt_id}/hand")
async def hand(attempt_id: UUID, raised: bool, principal: Principal = Depends(auth.principal),
               session: AsyncSession = Depends(db.session)):
    t, a, staff = await _attempt(session, attempt_id, principal, lock=True)
    if a.kind == SELF or (staff and raised) or not a.hands_enabled or t.status != IN_PROGRESS:
        raise ApiError(403, "disabled", "Поднятие руки недоступно")
    t.hand_up = raised
    await session.commit()
    return raised


@router.put("/assignments/{assignment_id}/control")
async def control(assignment_id: UUID, paused: bool | None = None, hands: bool | None = None,
                  principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)):
    a, staff = await _assignment(session, assignment_id, principal, write=True)
    if not staff or a.kind == SELF:
        raise ApiError(404, "missing", "Работа недоступна")
    await session.refresh(a, ["paused_at", "closed_at", "deadline"], with_for_update=True)
    if a.closed_at:
        raise ApiError(409, "closed", "Работа завершена")
    active = list(await session.scalars(select(Attempt).where(
        Attempt.assignment_id == a.id, Attempt.status == IN_PROGRESS).with_for_update()))
    now = datetime.now(UTC)
    if hands is not None:
        a.hands_enabled = hands
        if not hands:
            for t in active:
                t.hand_up = False
    if paused and not a.paused_at:
        await _sync_open(session, a, active)
        for t in active:
            learning.touch(t, None, now)
        a.paused_at = now
    elif paused is False and a.paused_at:
        delta = now - a.paused_at
        for t in active:
            if t.ends_at:
                t.ends_at += delta
            if t.current_started_at:
                t.current_started_at += delta
        for row in [a, *a.students]:
            if row.deadline and row.deadline > a.paused_at:
                row.deadline += delta
        a.paused_at = None
    await session.commit()
    return {"paused": bool(a.paused_at), "enabled": a.hands_enabled}


@router.get("/assignments/{assignment_id}/guide")
async def guide(assignment_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)):
    a, staff = await _assignment(session, assignment_id, principal)
    if not staff or a.kind == SELF:
        raise ApiError(404, "missing", "Работа недоступна")
    variants = [v["items"] for v in a.variants] if a.variants else [a.items]
    tasks = await session.scalars(select(Task).where(Task.id.in_({UUID(i["task_id"]) for v in variants for i in v})))
    details = {str(t.id): await views.full(session, t, principal, key=True) for t in tasks}
    return [[details[i["task_id"]] for i in items if i["task_id"] in details] for items in variants]


@router.get("/assignments/{assignment_id}/portraits")
async def student_portraits(assignment_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)):
    a, staff = await _assignment(session, assignment_id, principal)
    if not staff:
        raise ApiError(404, "missing", "Работа недоступна")
    ids = [str(s.student_id) for s in a.students]
    result = {}
    for n in range(0, len(ids), 200):
        result.update(await identity.post("/internal/users/portraits", json={"user_ids":ids[n:n+200]}))
    return result


@router.get("/colleagues/{user_id}/access")
async def test_grants(user_id: UUID, principal: Principal = Depends(teacher), session: AsyncSession = Depends(db.session)):
    rows = await session.execute(select(Test.id, Test.title).join(TestShare, TestShare.test_id == Test.id).where(
        TestShare.user_id == user_id, (Test.owner_id == principal.user_id) | (TestShare.shared_by == principal.user_id)))
    return [dict(id=tid, title=title) for tid,title in rows]


@router.post("/attempts/{attempt_id}/activity")
async def activity_batch(attempt_id: UUID, body: activity.Batch, principal: Principal = Depends(auth.principal),
                         session: AsyncSession = Depends(db.session)):
    t, a, staff = await _attempt(session, attempt_id, principal)
    if staff or t.student_id != principal.user_id:
        raise ApiError(403, "forbidden", "События отправляет только ученик")
    if t.status != IN_PROGRESS or not t.ai_consent_id or not activity.enabled(a):
        return {"enabled": False}
    if not await activity.authorized(t):
        return {"enabled": False}
    # Не задерживаем сохранение ответа на время обращения к identity.
    await session.refresh(t, with_for_update=True)
    if not t.ai_consent_id or t.status != IN_PROGRESS:
        return {"enabled": False}
    if t.screen_sharing and not a.paused_at:
        await activity.append(session, t, body)
        await session.commit()
    return {"enabled": True}


@router.post("/attempts/{attempt_id}/visit")
async def visit(attempt_id: UUID, task_id: UUID | None = None, principal: Principal = Depends(auth.principal),
                session: AsyncSession = Depends(db.session)):
    t, a, staff = await _attempt(session, attempt_id, principal, lock=True)
    if staff or t.student_id != principal.user_id:
        raise ApiError(403, "forbidden", "Только автор попытки может отметить переход")
    if task_id and str(task_id) not in t.task_order:
        raise ApiError(422, "invalid_task", "Нет такого задания")
    if t.status == IN_PROGRESS and not a.paused_at:
        learning.touch(t, str(task_id) if task_id else None, datetime.now(UTC))
        await session.commit()
    return {"ok": True}
