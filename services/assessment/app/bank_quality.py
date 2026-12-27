"""Диагностика экзаменационного банка без передачи решений или идентификаторов учеников."""

from collections import Counter, defaultdict
from statistics import median

from sqlalchemy import select

from .learning import credit
from .models import SUBMITTED, Attempt, Submission


def calibrate(observations):
    """Сравнение с предшествующими работами ученика. Один вклад ученика на задачу."""
    prior = defaultdict(list)
    seen = set()
    grouped = defaultdict(list)
    for uid, exam, results in observations:
        history = prior[uid, exam]
        # База фиксируется до обработки всей работы, исключая утечку соседних ответов.
        baseline = sum(history[-20:]) / len(history[-20:]) if len(history) >= 5 else None
        for tid, score, ms in results:
            if (uid, tid) in seen:
                continue
            seen.add((uid, tid))
            grouped[tid].append((score, baseline, ms))
            history.append(score)
    values = {}
    for tid, data in grouped.items():
        adjusted = [base - score for score, base, _ in data if base is not None]
        times = [ms for score, _, ms in data if score == 1 and ms]
        # Десять нейтральных наблюдений сглаживают единичные отклонения.
        gap = sum(adjusted) / (len(adjusted) + 10)
        values[tid] = dict(
            count=len(data),
            compared=len(adjusted),
            percent=round(100 * sum(s for s, _, _ in data) / len(data)) if len(data) >= 5 else None,
            gap=round(100 * gap, 1) if len(adjusted) >= 10 else None,
            seconds=round(median(times) / 1000) if len(times) >= 5 else None,
        )
    return values


async def statistics(session, allowed):
    t, s = Attempt, Submission
    # Ограничиваем объём запроса идентификаторами попыток, не извлекаем ответ, код и файлы.
    attempts = (
        select(
            t.id,
            t.student_id,
            t.started_at,
            t.submitted_at,
            t.task_order,
            t.learning["tags"].label("tags"),
            t.learning["visits"].label("visits"),
            t.learning["truncated"].label("truncated"),
        )
        .where(t.number == 1, t.status == SUBMITTED, t.checked.is_(True), t.learning["tags"].is_not(None))
        .order_by(t.started_at, t.id)
        .execution_options(yield_per=250)
    )

    async def batches():
        async for part in (await session.stream(attempts)).partitions(250):
            query = (
                select(s.context_id, s.student_id, s.task_id, s.status, s.score)
                .where(s.context_type == "assignment", s.context_id.in_([r.id for r in part]))
                .order_by(s.created_at, s.id)
            )
            scores = {
                (aid, uid, str(tid)): credit(status, score)
                for aid, uid, tid, status, score in await session.execute(query)
            }
            for row in part:
                duration = Counter()
                if not row.truncated:
                    for tid, start, end in row.visits or []:
                        duration[tid] += max(0, end - start)
                works = defaultdict(list)
                for tid in row.task_order:
                    tag = (row.tags or {}).get(tid) or {}
                    key = tag.get("exam_id")
                    if not key or tid not in allowed or key != allowed[tid]:
                        continue
                    score = scores.get((row.id, row.student_id, tid), 0)
                    if score is not None:
                        works[key].append((tid, score, duration[tid]))
                for key, results in works.items():
                    yield row.student_id, key, results

    return calibrate([entry async for entry in batches()])


def format_issue(kind, n, task_type, skills):
    if (kind, n, task_type) in {("oge", 15, "code"), ("oge", 16, "robot")}:
        return "Архивный формат"
    if kind == "ege" and n == 12 and any("замена подстрок" in s or "исходной строки" in s for s in skills):
        if not any("лент" in s or "переходов" in s for s in skills):
            return "Архивный формат"
    if (
        kind == "ege"
        and n == 27
        and not any("кластер" in s or "центр" in s or "производный признак" in s for s in skills)
    ):
        return "Проверить формат №27"
    return None
