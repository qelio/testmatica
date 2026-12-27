"""Объединение пакетов одного задания. Оценка знаний и журнал не меняются."""

from collections import Counter

from . import behavior, sequences
from .catalog import LEGACY_CODE, instruction as default_rule
from .recognition import normalize
from .sampling import Timeline


def overall(risks):
    for risk in ("high", "questions", "insufficient", "clean"):
        if risk in risks:
            return risk
    return "insufficient"


def context(data, task_id, group, instruction):
    clock = Timeline(data)
    task = data["tasks"][task_id]
    intervals = [[a, b] for a, b, tid in clock.spans if tid == task_id]
    events = []
    away = []
    hidden = set()
    left = None
    for event in data["events"]:
        kind, at = event["kind"], clock.ms(event["at"])
        if kind in ("focus_lost", "tab_hidden"):
            if not hidden:
                left = at
            hidden.add(kind)
        elif kind in ("focus_back", "tab_visible", "screen_gap"):
            if kind == "screen_gap":
                hidden.clear()
            else:
                hidden.discard("focus_lost" if kind == "focus_back" else "tab_hidden")
            if not hidden and left is not None:
                away.append((left, at))
                left = None
        if kind in ("heartbeat", "code_run", "code_revision", "code_delta") or event.get("teacher"):
            continue
        if (event.get("task_id") or clock.task(at)) == task_id:
            events.append(dict(at_ms=at, kind=kind, size=event.get("size"), version=event.get("version")))
    if left is not None:
        away.append((left, clock.end))
    away_ms = sum(max(0, min(b, end) - max(a, start)) for a, b in intervals for start, end in away)
    counts = dict(Counter(e["kind"] for e in events))
    if task.get("exam") == "oge":
        instruction = ("ОГЭ по информатике. Учитывай именно условие. Разрешены бумага, электронные таблицы, "
                       "редакторы текста, графики и кода, КуМир. Не требуй конкретной программы.")
    elif instruction == LEGACY_CODE:
        instruction = default_rule(group["number"])
    # Первые и последние сохранения не теряются даже при длинной истории правок.
    major = events if len(events) <= 80 else events[:20] + events[-60:]
    return dict(_started_at=data["started_at"], learning=bool(task.get("learning")), exam=task.get("exam", "ege"), number=group["number"], statement=task["statement"][:8000], rule=instruction,
                duration_ms=group["duration_ms"], intervals=intervals[:100], away_ms=away_ms,
                counts=counts, timing=behavior.timing(events, intervals), events=major,
                _events=events, _spans=intervals,
                truncated=len(events) > 80 or len(intervals) > 100 or len(task["statement"]) > 8000)


def summarize(ctx, group, manifest, results, demo, match=None, checks=None):
    frames = sorted(group["frames"], key=lambda f: f["at_ms"])
    observations = {o.frame_id: normalize(o) for r in results for o in r.observations}
    ordered = [observations[f["media_id"]] for f in frames]
    apps = list(dict.fromkeys(app for o in ordered for app in (o.application, o.alongside) if app))
    readable = sum(o.category != "unreadable" for o in ordered)
    notes = []
    if demo:
        notes.append("Демонстрация. Распознавание экрана отключено.")
    if not frames:
        notes.append("Нет кадров в интервалах задания.")
    elif len(frames) < 2:
        notes.append("Доступен только один кадр.")
    if not demo and readable < len(frames):
        notes.append("Часть кадров не удалось прочитать.")
    if manifest.get("missing_recordings"):
        notes.append("Отсутствует часть исходной записи.")
    gaps = list(manifest.get("gaps", []))
    for part in manifest["parts"]:
        gaps.extend(part.get("gaps", []))
        if any(min(b, y) > max(a, x) for a, b in ctx["intervals"] for x, y in part.get("damaged", [])):
            notes.append("Повреждённые кадры исключены из анализа задания.")
        if part.get("duration_mismatch") and any(
                part.get("start_ms", 0) < b and part.get("end_ms", b) > a for a, b in ctx["intervals"]):
            notes.append("Длительность записи расходится с таймкодами.")
    if any(min(b, y) - max(a, x) > 2000 for a, b in ctx["intervals"] for x, y in gaps):
        notes.append("В записи задания есть разрыв более двух секунд.")
    # Даже два читаемых снимка из начала длинного интервала не подтверждают его покрытие.
    for start, end in ctx["intervals"]:
        points = [f["at_ms"] for f in frames if start <= f["at_ms"] < end]
        if not points or any(b - a > 50000 for a, b in zip([start] + points, points + [end])):
            notes.append("Не все интервалы работы покрыты кадрами.")
            break
    if not ctx["intervals"] or not ctx["duration_ms"] or ctx["truncated"]:
        notes.append("Данные задания неполны.")
    if any(r.risk == "insufficient" for r in results) and not demo:
        notes.append("Модели не хватило данных для части задания.")
    if any(o.category == "uncertain" for o in ordered):
        notes.append("Часть действий не удалось определить.")
    breaks = gaps + [pair for part in manifest["parts"] for pair in part.get("damaged", [])]
    activity, priority = behavior.inspect(ctx, frames, observations, not notes and readable > 0,
                                          match if not demo else None, breaks, checks)
    if not demo:
        activity["episodes"] = sequences.episodes(activity, checks or {})
    if demo or not readable:
        risk = "insufficient"
    elif "sequence" in activity["reasons"] or "corroborated_number" in activity["reasons"]:
        risk = "high"
    elif activity["reasons"]:
        risk = "questions"
    elif notes:
        risk = "insufficient"
    else:
        risk = "clean"
    priority += [f for f in frames if f["signals"]]
    if frames:
        priority += [frames[0], frames[-1]]
    evidence = []
    seen = set()
    # Ключевые кадры остаются первыми. Полная лента нужна для сверки событий с записью.
    reel = []
    for frame in frames:
        observation = observations[frame["media_id"]].model_dump(exclude={"frame_id", "at_ms", "external_digits", "formula_visible"})
        if not ctx.get("learning"):
            observation.update(method="", snippet="")
        reel.append(dict(**{k: v for k, v in frame.items() if k != "digest"}, observation=observation))
    by_id = {f["media_id"]: f for f in reel}
    for f in priority + frames:
        if f["media_id"] in seen:
            continue
        seen.add(f["media_id"])
        evidence.append(by_id[f["media_id"]])
        if len(evidence) == 4:
            break
    return risk, dict(duration_ms=ctx["duration_ms"], intervals=ctx["intervals"], away_ms=ctx["away_ms"],
                      counts=ctx["counts"], events=ctx["events"], applications=apps[:50],
                      frame_count=len(frames), readable=readable, evidence=evidence,
                      reel=reel, analysis_version=3 if demo else 6, learning=bool(ctx.get("learning")) and not demo, exam=ctx.get("exam", "ege"), behavior=activity, explanation=behavior.explain(activity, risk),
                      limitations=list(dict.fromkeys(notes)), evidence_expires_at=manifest["expires_at"])
