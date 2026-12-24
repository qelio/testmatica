"""Сопоставление действий в рамках одного посещения задания ЕГЭ."""

from .inference import FORBIDDEN
from .recognition import HELP, identify

PROGRAMMING = {2, 5, 6, 8, 12, 14, 16, 17, 19, 20, 21, 23, 24, 25, 26, 27}


def timing(events, intervals):
    edits = [e for e in events if e["kind"] == "answer_delta"]
    saves = [e["at_ms"] for e in events if e["kind"] == "answer_saved"]
    first = next((e["at_ms"] for e in edits if (e["size"] or 0) > 0), None)
    elapsed = None
    if first is not None and any(a <= first <= b for a, b in intervals):
        elapsed = sum(max(0, min(b, first) - a) for a, b in intervals)
    return dict(first_change_ms=first, active_before_change_ms=elapsed,
                last_change_ms=edits[-1]["at_ms"] if edits else None,
                first_save_ms=saves[0] if saves else None, last_save_ms=saves[-1] if saves else None,
                changes=len(edits), pastes=sum(e["kind"] == "paste" for e in events),
                large_increases=sum((e["size"] or 0) >= 80 for e in edits))


def transfer(events, at, end):
    # Оба события должны попасть в текущее посещение. Длина не подтверждает совпадение текста.
    for paste in events:
        if paste["kind"] != "paste" or not at < paste["at_ms"] <= min(at + 15000, end):
            continue
        if (paste["size"] or 0) < 3:
            continue
        for edit in events:
            if (edit["kind"] == "answer_delta" and edit["size"] == paste["size"]
                    and paste["at_ms"] <= edit["at_ms"] <= min(paste["at_ms"] + 5000, end)):
                return edit["at_ms"]
    return None


def workspace(ctx, frames, observations):
    """Серии кадров одной программы. Изменение картинки не доказывает набор кода."""
    series = []
    current = None
    for f in frames:
        o = observations[f["media_id"]]
        kind, _ = identify(o.application)
        if (o.category != "normal" or o.action == "notification"
                or (kind != "tool" and o.activity != "workspace")):
            current = None
            continue
        if (current is None or current["application"] != o.application
                or o.at_ms - current["last_ms"] > 50000
                or not any(a <= current["first_ms"] <= o.at_ms < b for a, b in ctx["intervals"])):
            current = dict(application=o.application, first_ms=o.at_ms, last_ms=o.at_ms, frames=0)
            series.append(current)
        current["frames"] += 1
        current["last_ms"] = o.at_ms
    return series


def inspect(ctx, frames, observations, complete):
    activity = dict(ctx.get("timing") or timing(ctx["events"], ctx["intervals"]))
    series = workspace(ctx, frames, observations)
    activity.update(workspace_ms=series[0]["first_ms"] if series else None, workspaces=series[:40],
                    workspace_count=len(series), review_ms=None, transfer_ms=None, reasons=[], answer_only=False)
    reasons = activity["reasons"]
    review, support, previous = [], [], {}
    only_task = True
    for f in frames:
        o = observations[f["media_id"]]
        kind, _ = identify(o.application)
        if kind != "task" or o.activity not in ("idle", "other") or o.category != "normal":
            only_task = False
        if o.category == "unreadable" or o.action == "notification":
            continue
        if o.activity in HELP:
            review.append(f)
            reasons.append("task_help")
        elif o.category in FORBIDDEN:
            review.append(f)
            reasons.append("restricted_window")
        if not complete or support or o.activity not in HELP or o.category not in FORBIDDEN or o.action != "use":
            continue
        span = next(((a, b) for a, b in ctx["intervals"] if a <= o.at_ms < b), None)
        if not span or kind not in ("engine", "ai_chat", "messenger", "solutions"):
            continue
        key = (span, o.application)
        before = previous.get(key)
        if before:
            earlier = observations[before["media_id"]]
            steps = (earlier.activity, o.activity)
            if (1000 <= o.at_ms - earlier.at_ms <= 60000 and f.get("digest")
                    and before.get("digest") and f["digest"] != before["digest"]
                    and steps in {("request", "solution"), ("request", "copied"), ("solution", "copied")}):
                support = [before, f]
                reasons.append("sequence")
        previous[key] = f
        if not support and o.activity in ("solution", "copied"):
            edit_at = transfer(ctx["events"], o.at_ms, span[1])
            if edit_at is not None:
                nearby = [x for x in frames if o.at_ms < x["at_ms"] < span[1]
                          and abs(x["at_ms"] - edit_at) <= 3000
                          and identify(observations[x["media_id"]].application)[0] == "task"]
                if nearby:
                    support = [f, min(nearby, key=lambda x: abs(x["at_ms"] - edit_at))]
                    activity["transfer_ms"] = edit_at
                    reasons.append("transfer")
    reasons[:] = list(dict.fromkeys(reasons))
    # Не выводим способ решения из отсутствия ввода. Время относится к сохранению, а не к нажатию клавиши.
    activity["answer_only"] = bool(complete and only_task and not ctx["away_ms"]
        and ctx.get("number") in PROGRAMMING and (activity["active_before_change_ms"] or 0) >= 120000
        and activity["changes"] == 1 and not activity["large_increases"]
        and not activity["pastes"])
    priority = support + sorted(review, key=lambda x: observations[x["media_id"]].activity not in HELP)
    if priority:
        activity["review_ms"] = priority[0]["at_ms"]
    if series:
        longest = max(series, key=lambda x: x["last_ms"] - x["first_ms"])
        priority += [x for x in frames if x["at_ms"] in (longest["first_ms"], longest["last_ms"])]
    if activity["first_change_ms"] is not None and frames:
        priority.append(min(frames, key=lambda x: abs(x["at_ms"] - activity["first_change_ms"])))
    return activity, priority


def explain(activity, risk):
    messages = {
        "sequence": "На разных кадрах распознаны последовательные действия с решением текущего задания.",
        "transfer": "После показа решения была вставка и рост ответа той же длины. Совпадение текста не проверялось.",
        "task_help": "Возможен запрос или получение помощи по этому заданию. Сверьте кадр с условием.",
        "restricted_window": "Распознано окно запрещённого сервиса. Открытое окно не подтверждает получение помощи.",
    }
    parts = []
    for reason in ("transfer", "sequence", "task_help", "restricted_window"):
        if reason in activity["reasons"]:
            parts.append(messages[reason])
            break
    if activity["workspace_ms"] is not None:
        parts.append("На экране видна внешняя рабочая программа.")
    if activity["answer_only"]:
        parts.append("До сохранения короткого ответа видна только страница задания. Способ решения неизвестен.")
    if activity["large_increases"] or activity["pastes"]:
        parts.append("Вставка или рост ответа сами по себе не подтверждают внешнюю помощь.")
    if risk == "insufficient":
        parts.append("Недостаточно данных для оценки задания.")
    if risk == "clean" and not parts:
        parts.append("На доступных кадрах признаков запрещённой помощи не обнаружено.")
    return " ".join(parts)


def repeated_pauses(tasks):
    """Пояснение для попытки без автоматического изменения статуса отдельных заданий."""
    numbers = sorted({t["number"] for t in tasks if t.get("behavior", {}).get("answer_only")})
    if len(numbers) < 3:
        return None
    return dict(numbers=numbers, explanation=(
        "В нескольких заданиях до сохранения ответа видна только страница задания. "
        "Способ решения неизвестен. Можно попросить ученика объяснить один из шагов. "
        "Телефон или второй монитор за пределами записи не видны."))
