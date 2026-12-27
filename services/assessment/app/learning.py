"""Учебные агрегаты не содержат событий экрана и не зависят от согласия на ИИ."""
import re
from datetime import UTC, datetime
from hashlib import sha256
from unicodedata import normalize
from uuid import UUID

from sqlalchemy import func, select

from .models import Exam, ExamItem, Task, TaskProfile


def subtype(tags):
    """Только короткое название подтипа, без произвольных тегов автора."""
    return next((t[7:].strip() for t in tags if t.startswith("шаблон:") and 0 < len(t[7:].strip()) <= 120), None)


def identity(statement, tags):
    """Точное совпадение условия и отдельно — сходство числовых вариантов."""
    normalized = " ".join(normalize("NFC", statement).split())
    template = next((t for t in tags if t.startswith("шаблон:")), None)
    if not template:
        template = re.sub(r"\d+", "#", normalized)
    return (sha256(normalized.encode()).hexdigest(), sha256(template.encode()).hexdigest())


async def previous_subtypes(session, states, viewer):
    """Для старых снимков сверяем отпечаток шаблона, не пересчитывая историю."""
    from .models import PUBLISHED, REMOVED

    missing = {}
    for state in states:
        for key, tag in (state or {}).get("tags", {}).items():
            label = tag.get("passport") or {}
            if "subtype" not in label and label.get("family"):
                missing.setdefault(UUID(key), set()).add(label["family"])
    if not missing:
        return {}
    result = {}
    query = select(Task.id, Task.tags).where(
        Task.id.in_(missing), Task.status != REMOVED,
        (Task.owner_id == viewer) | (Task.status == PUBLISHED))
    for key, labels in await session.execute(query):
        if name := subtype(labels):
            template = identity("", labels)[1]
            if template in missing[key]:
                result[str(key), template] = name
    return result


async def tags(session, ids, *, snapshot=False):
    """Снимок навыков фиксируем при старте. Старые попытки не переписываем задним числом."""
    if not ids:
        return {}
    fields = [Task.id, Task.title, ExamItem.number, Exam.id.label("exam_id"), Exam.kind, Exam.subject_name]
    if snapshot:
        fields.extend([Task.number.label("code"), Task.difficulty, Task.type, Task.statement, Task.tags,
                       TaskProfile.skills, TaskProfile.source])
    query = (select(*fields).select_from(Task)
             .join(ExamItem, ExamItem.id == Task.exam_item_ids[1])
             .join(Exam, Exam.id == ExamItem.exam_id)
             .where(Task.id.in_(ids), func.cardinality(Task.exam_item_ids) == 1))
    if snapshot:
        query = query.outerjoin(TaskProfile, (TaskProfile.task_id == Task.id) & (TaskProfile.item_id == ExamItem.id))
    result = {}
    for task in await session.execute(query):
        key = str(task.id)
        tag = dict(exam=task.kind, number=task.number, subject=task.subject_name,
                   exam_id=str(task.exam_id), title=task.title)
        if snapshot:
            exact, family = identity(task.statement, task.tags)
            # Условия, авторские теги, ключи проверки и файлы не попадают в паспорт попытки.
            tag["passport"] = dict(id=key, code=task.code, number=task.number, level=task.difficulty,
                                   kind=task.type, exact=exact, family=family, subtype=subtype(task.tags), tags=[], topic=None,
                                   skills=task.skills or [], source=task.source or "catalog")
        result[key] = tag
    return result


def elapsed(t, now):
    return max(0, int((now - t.started_at).total_seconds() * 1000))


def touch(t, task, now):
    # Один активный интервал на попытку. После обрыва связи не начисляем время простоя.
    state = dict(t.learning or {})
    at = elapsed(t, now)
    visits = list(state.get("visits", []))
    if state.get("open") and visits:
        key, start, end = visits[-1]
        at = max(at, end)
        visits[-1] = [key, start, min(at, end + 15000)]
        if key == task and at - end <= 15000:
            t.learning = dict(state, visits=visits)
            return
    if task and len(visits) < 2000:
        visits.append([task, at, at])
    elif task:
        state["truncated"] = True
        task = None
    t.learning = dict(state, visits=visits, open=bool(task))


def saved(t, task_id, old, new):
    key = str(task_id)
    state = dict(t.learning or {})
    saves = dict(state.get("saves", {}))
    event = dict(saves.get(key, {}))
    at = elapsed(t, datetime.now(UTC))
    event.setdefault("first", at)
    event.update(last=at, saves=event.get("saves", 0) + 1,
                 changes=event.get("changes", 0) + int(old != new))
    saves[key] = event
    t.learning = dict(state, saves=saves)


def outcome(status, score):
    from .models import CORRECT, INCORRECT, REVIEWED

    if status in (CORRECT, INCORRECT, REVIEWED):
        return status == CORRECT or (status == REVIEWED and score == 1)
    return None


async def peer_stats(session, rows, student):
    """Только одноклассники из тех же групповых работ, с тем же номером попытки и UUID задания."""
    from collections import defaultdict
    from statistics import median

    from sqlalchemy import tuple_

    from .models import AssignmentStudent, Attempt, Submission, SUBMITTED

    pairs = {(a.id, t.number): set(t.task_order) for t, a, _ in rows if a.target_type == "group"}
    if not pairs:
        return {}
    cohort = (select(Attempt.id, Attempt.assignment_id, Attempt.number,
                     Attempt.learning["visits"], Attempt.learning["truncated"], Attempt.task_order)
              .join(AssignmentStudent, (Attempt.assignment_id == AssignmentStudent.assignment_id) &
                    (Attempt.student_id == AssignmentStudent.student_id))
              .where(Attempt.student_id != student, Attempt.status == SUBMITTED,
                     tuple_(Attempt.assignment_id, Attempt.number).in_(list(pairs))))
    keys = {}
    times, scores = defaultdict(list), defaultdict(list)
    for aid, assignment, number, visits, truncated, task_order in await session.execute(cohort):
        shared = pairs[assignment, number].intersection(task_order)
        if not shared:
            continue
        keys[aid] = (assignment, number, shared)
        if truncated:
            continue
        totals = defaultdict(int)
        for task, start, end in visits or []:
            if task in shared:
                totals[task] += max(0, end - start)
        for task, duration in totals.items():
            if duration > 0:
                times[assignment, number, task].append(duration)
    if not keys:
        return {}
    answers = (select(Submission.context_id, Submission.task_id, Submission.status, Submission.score)
               .where(Submission.context_type == "assignment",
                      tuple_(Submission.context_id, Submission.student_id).in_(
                          cohort.with_only_columns(Attempt.id, Attempt.student_id)))
               .order_by(Submission.created_at, Submission.id))
    latest = {(aid, str(tid)): outcome(status, score)
              for aid, tid, status, score in await session.execute(answers)}
    for (aid, task), value in latest.items():
        if aid in keys and value is not None:
            assignment, number, shared = keys[aid]
            if task in shared:
                scores[assignment, number, task].append(value)
    result = {}
    for key in times.keys() | scores.keys():
        item = {}
        if len(times[key]) >= 5:
            item.update(duration=median(times[key]), timed=len(times[key]))
        if len(scores[key]) >= 5:
            item.update(correct=sum(scores[key]), graded=len(scores[key]))
        if item:
            result[key] = item
    return result


def credit(status, score):
    """Доля балла для прогноза. Пропуск в проверенной работе даёт ноль."""
    from .models import CORRECT, INCORRECT, REVIEWED

    if status == CORRECT:
        return 1
    if status in (INCORRECT, None):
        return 0
    if status == REVIEWED and score is not None and 0 <= score <= 1:
        return score
    return None
