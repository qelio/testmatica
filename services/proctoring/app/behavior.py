"""Сопоставление действий в рамках одного посещения задания ЕГЭ."""

from . import sequences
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


def workspace(ctx, frames, observations):
    """Серии кадров одной программы. Изменение картинки не доказывает набор кода."""
    series = []
    current = None
    for f in frames:
        o = observations[f["media_id"]]
        kind, _ = identify(o.application)
        # Редактор рядом с заданием виден, даже если главное окно — ТестМатика.
        application = o.alongside if kind == "task" and o.alongside else o.application
        if application != o.application:
            kind, _ = identify(application)
        if (o.category != "normal" or o.action == "notification"
                or (kind != "tool" and o.activity != "workspace")):
            current = None
            continue
        if (current is None or current["application"] != application
                or o.at_ms - current["last_ms"] > 50000
                or not any(a <= current["first_ms"] <= o.at_ms < b for a, b in ctx["intervals"])):
            current = dict(application=application, first_ms=o.at_ms, last_ms=o.at_ms, frames=0)
            series.append(current)
        current["frames"] += 1
        current["last_ms"] = o.at_ms
    return series


def numeric_evidence(ctx, frames, observations, complete, match, activity):
    if not match:
        return []
    o = observations[match.frame_id]
    source = next(f for f in frames if f["media_id"] == match.frame_id)
    saved = activity["last_save_ms"]
    end = next(b for a, b in ctx["intervals"] if a <= o.at_ms < saved < b)
    # Не считаем повторное сохранение ранее введённого числа новым независимым эпизодом.
    change = activity["first_change_ms"]
    first = (activity["first_save_ms"] == saved and change is not None and abs(change - saved) <= 500
             and sum(e["kind"] == "answer_saved" for e in ctx["events"]) == 1)
    edits = [e for e in ctx["events"] if e["kind"] == "answer_delta" and abs(e["at_ms"] - saved) <= 500]
    grew = len(edits) == 1 and edits[0]["size"] == len(o.external_digits)
    returned = [f for f in frames if o.at_ms < f["at_ms"] < end and abs(f["at_ms"] - saved) <= 3000
                and f.get("digest") and source.get("digest") and f["digest"] != source["digest"]
                and observations[f["media_id"]].category == "normal"
                and observations[f["media_id"]].action != "notification"
                and identify(observations[f["media_id"]].application)[0] == "task"]
    strong = bool(match.method == "model" and match.confirmed_twice and complete and first and grew and returned and len(o.external_digits) >= 4
                  and saved - o.at_ms <= 15000)
    activity["numeric_match"] = dict(source=match.source, seen_ms=o.at_ms, saved_ms=saved,
                                     confirmed_twice=match.confirmed_twice, method=match.method,
                                     corroborated=strong)
    activity["reasons"].append("corroborated_number" if strong else "same_number")
    if returned:
        return [source, min(returned, key=lambda f: abs(f["at_ms"] - saved))]
    return [source]


def inspect(ctx, frames, observations, complete, match=None, breaks=(), checks=None):
    activity = dict(ctx.get("timing") or timing(ctx["events"], ctx["intervals"]))
    keep = set(checks or {})
    if match:
        keep.add(observations[match.frame_id].at_ms)
    activity["journey"] = sequences.reconstruct(ctx, frames, observations, breaks, keep)
    series = workspace(ctx, frames, observations)
    activity.update(workspace_ms=series[0]["first_ms"] if series else None, workspaces=series[:40],
                    workspace_count=len(series), review_ms=None, transfer_ms=None, reasons=[], answer_only=False)
    reasons = activity["reasons"]
    review, support, previous = [], [], {}
    only_task = True
    for f in frames:
        o = observations[f["media_id"]]
        kind, _ = identify(o.application)
        if kind != "task" or o.alongside or o.activity not in ("idle", "other") or o.category != "normal":
            only_task = False
        if o.category in {"unreadable", "uncertain"} or o.action == "notification":
            previous.clear()
            continue
        if kind in {"task", "tool"} or (previous and any(key[1] != o.application for key in previous)):
            previous.clear()
        if o.activity in HELP:
            review.append(f)
            reasons.append("task_help")
        elif o.category in FORBIDDEN:
            review.append(f)
            reasons.append("restricted_window")
        if not complete or "sequence" in reasons or o.activity not in HELP or o.category not in FORBIDDEN or o.action != "use":
            continue
        span = next(((a, b) for a, b in ctx["intervals"] if a <= o.at_ms < b), None)
        if not span or kind not in ("engine", "ai_chat", "messenger", "solutions"):
            continue
        key = (span, o.application)
        before = previous.get(key)
        if before:
            earlier = observations[before["media_id"]]
            steps = (earlier.activity, o.activity)
            interrupted = any(e["kind"] in ("screen_gap", "screen_start") and earlier.at_ms < e["at_ms"] <= o.at_ms
                              for e in ctx["events"])
            interrupted |= any(a <= o.at_ms and b > earlier.at_ms for a, b in breaks)
            if (not interrupted and 1000 <= o.at_ms - earlier.at_ms <= 60000 and f.get("digest")
                    and before.get("digest") and f["digest"] != before["digest"]
                    and steps in {("request", "solution"), ("request", "copied"), ("solution", "copied")}):
                support = [before, f]
                reasons.append("sequence")
        previous[key] = f
    # Слабая временная связь не даёт основания утверждать, что ответ перенесён.
    if complete:
        for entry in activity["journey"]["inserts"]:
            if entry.get("nearby_edit_ms") is not None and entry["size"] >= 3 and activity["transfer_ms"] is None:
                activity["transfer_ms"] = entry["nearby_edit_ms"]
            if not entry["same_length"] or entry["size"] < 3 or entry["seen_ms"] is None:
                continue
            activity["transfer_ms"] = entry["edit_ms"]
            if not entry["saved_growth"] or entry["return_ms"] > entry["paste_ms"]:
                continue
            reasons.append("transfer")
            marks = (entry["seen_ms"], entry["return_ms"])
            support.extend(f for f in frames if f["at_ms"] in marks)
            break
    matched_frames = numeric_evidence(ctx, frames, observations, complete, match, activity)
    reasons[:] = list(dict.fromkeys(reasons))
    # Не выводим способ решения из отсутствия ввода. Время относится к сохранению, а не к нажатию клавиши.
    activity["answer_only"] = bool(complete and only_task and not ctx["away_ms"]
        and ctx.get("exam", "ege") == "ege" and ctx.get("number") in PROGRAMMING and (activity["active_before_change_ms"] or 0) >= 120000
        and activity["changes"] == 1 and not activity["large_increases"]
        and not activity["pastes"])
    priority = matched_frames + support + sorted(review, key=lambda x: observations[x["media_id"]].activity not in HELP)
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
        "transfer": "После показа решения была вставка и рост ответа той же длины. Одинаковая длина не подтверждает совпадение текста.",
        "task_help": "Возможен запрос или получение помощи по этому заданию. Сверьте кадр с условием.",
        "restricted_window": "Распознано окно запрещённого сервиса. Открытое окно не подтверждает получение помощи.",
    }
    parts = []
    if match := activity.get("numeric_match"):
        if not match["confirmed_twice"]:
            parts.append(f"При повторном чтении распознано совпадение с ответом ({match['source']}). "
                         "Первое чтение не подтвердило источник и число вместе. Проверьте снимок вручную.")
        else:
            parts.append(f"Распознанное число ({match['source']}) совпадает со сданным ответом. "
                         "Совпадение не устанавливает способ получения ответа.")
    for reason in ("sequence", "transfer", "task_help", "restricted_window"):
        if match and reason != "sequence":
            break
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
