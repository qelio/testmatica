"""Хронология одного задания. Ни совпадение длины, ни близость по времени не доказывают источник."""
from bisect import bisect_right

from .inference import FORBIDDEN
from .recognition import HELP, identify


def _visual(o):
    kind, app = identify(o.application)
    if o.action == "notification" or o.category in {"unreadable", "uncertain"}:
        return "unknown", ""
    if kind == "task" and o.category == "normal" and not o.alongside:
        return "task", ""
    if o.category in FORBIDDEN and kind in ("engine", "ai_chat", "solutions", "messenger"):
        return (o.activity if o.activity in HELP else "source"), app
    if o.category == "normal" and (kind == "tool" or o.alongside or o.activity == "workspace"):
        return "tool", o.alongside if kind == "task" else (app or "Внешняя программа")
    return "unknown", ""


def reconstruct(ctx, frames, observations, breaks=(), keep=()):
    """Каждое посещение и каждую вставку обрабатываем отдельно, в том числе при повторном решении."""
    events = ctx.get("_events", ctx["events"])
    spans = ctx.get("_spans", ctx["intervals"])
    visits, inserts = [], []
    saved_outside = pasted_outside = 0
    starts = [a for a, _ in spans]
    rows = [[] for _ in spans]

    def visit(at):
        pos = bisect_right(starts, at) - 1
        return pos if pos >= 0 and at < spans[pos][1] else None

    exits = {e["at_ms"] for e in events if e["kind"] == "task_leave"}
    delayed = [[] for _ in spans]
    submitted = None
    for e in events:
        if e["kind"] == "answer_submitted":
            submitted = e["at_ms"]
        pos = visit(e["at_ms"])
        if pos is None:
            saved_outside += int(e["kind"] == "answer_saved")
            pasted_outside += int(e["kind"] == "paste")
            # Для текстового ответа в вебе действует задержка отправки 700 мс.
            # Не расширяем посещение и не повышаем риск из-за позднего подтверждения.
            prev = bisect_right(starts, e["at_ms"]) - 1
            if prev >= 0 and spans[prev][1] in exits and e["at_ms"] - spans[prev][1] <= 1000:
                if e["kind"] in {"answer_saved", "answer_delta", "screen_start", "screen_gap", "paste"}:
                    delayed[prev].append(e)
        elif e["kind"] in {"paste", "answer_delta", "answer_saved", "focus_back", "focus_lost",
                           "tab_hidden", "tab_visible", "screen_start", "screen_gap"}:
            rows[pos].append((e["at_ms"], e["kind"], e.get("size")))
    for f in frames:
        pos = visit(f["at_ms"])
        if pos is not None:
            kind, name = _visual(observations[f["media_id"]])
            rows[pos].append((f["at_ms"], kind, name))
    # Даже короткое повреждение разрывает цепочку. Снимки внутри него не восстанавливаем.
    for a, b in breaks:
        for at in (a, b):
            pos = visit(at)
            if pos is not None:
                rows[pos].append((at, "screen_gap", None))

    for i, (start, end) in enumerate(spans):
        steps = []
        last_image = pending = source = back = awaiting_frame = None
        edits = saves = 0
        last_edit = None
        first_insert = len(inserts)
        # Сохранение и дельта пишутся в одной транзакции. Не считаем их независимыми вводами.
        entries = sorted(rows[i], key=lambda x: (x[0], x[1] == "answer_saved"))
        for at, kind, value in entries:
            if kind in {"task", "solution", "copied", "request", "tool", "source"} and any(
                    a <= at < b for a, b in breaks):
                kind, value = "unknown", ""
            # Снимок после вставки даёт только временную близость. Не считаем его возвратом до вставки.
            if awaiting_frame is not None and kind not in {"answer_saved", "answer_delta", "focus_back", "tab_visible"}:
                if kind == "task":
                    awaiting_frame["_after"] = at
                awaiting_frame = None
            if kind in {"screen_gap", "screen_start", "unknown"}:
                source = back = None
                if kind != "unknown":
                    pending = last_image = None
            elif kind in {"tool", "source", "request", "solution", "copied"}:
                source = (at, value) if kind in {"solution", "copied"} else None
                back = None
            elif kind == "task":
                if source and at > source[0] and back is None:
                    back = at
            elif kind in {"focus_lost", "tab_hidden"}:
                if back is not None:
                    source = back = None
            elif kind == "paste":
                pending = dict(visit=i + 1, paste_ms=at, size=value, source=None, seen_ms=None,
                               return_ms=None, edit_ms=None, saved_ms=None, same_length=False)
                if source and back is None and 0 < at - source[0] <= 15000:
                    awaiting_frame = pending
                if source and back is not None and 0 < at - source[0] <= 15000:
                    pending.update(source=source[1], seen_ms=source[0], return_ms=back)
                inserts.append(pending)
                source = back = None
            elif kind in {"answer_delta", "answer_saved"}:
                if kind == "answer_delta":
                    last_edit = at
                edits += int(kind == "answer_delta")
                saves += int(kind == "answer_saved")
                source = back = None
                if pending and at - pending["paste_ms"] <= 5000:
                    key = "edit_ms" if kind == "answer_delta" else "saved_ms"
                    if pending[key] is not None:
                        pending = None
                    else:
                        pending[key] = at
                        if kind == "answer_delta":
                            pending["same_length"] = bool(value and value > 0 and value == pending["size"])
                        if pending["edit_ms"] is not None and pending["saved_ms"] is not None:
                            if abs(pending["edit_ms"] - pending["saved_ms"]) > 500:
                                pending["same_length"] = False
                            pending = None
            if kind in {"task", "unknown", "tool", "source", "request", "solution", "copied"}:
                if (kind, value) == last_image and at not in keep:
                    continue
                last_image = (kind, value)
            steps.append(dict(at=at, kind=kind, value=value))
        if pending and pending["saved_ms"] is None and end - pending["paste_ms"] <= 1000:
            later = delayed[i]
            saves_after = [e for e in later if e["kind"] == "answer_saved"]
            edits_after = [e for e in later if e["kind"] == "answer_delta"]
            if (len(later) == 2 and len(saves_after) == len(edits_after) == 1
                    and abs(saves_after[0]["at_ms"] - edits_after[0]["at_ms"]) <= 500
                    and not any(a <= saves_after[0]["at_ms"] and b >= end for a, b in breaks)):
                pending["late_save_ms"] = saves_after[0]["at_ms"]
                pending["late_same_length"] = edits_after[0]["size"] == pending["size"]
        for entry in inserts[first_insert:]:
            after = entry.pop("_after", None)
            if after is not None and entry["same_length"] and abs(after - entry["edit_ms"]) <= 3000:
                entry["nearby_edit_ms"] = entry["edit_ms"]
            entry["changed_later"] = entry["edit_ms"] is not None and last_edit > entry["edit_ms"]
            entry["saved_growth"] = bool(entry["same_length"] and entry["saved_ms"] is not None)
        visits.append(dict(start=start, end=end, steps=steps, saves=saves, edits=edits))
    return dict(visits=visits, inserts=inserts, submitted_ms=submitted, outside_saves=saved_outside, outside_pastes=pasted_outside)


def episodes(activity, checks):
    """Карточки для ручной проверки. Смежность событий не повышает риск."""
    result = []
    journey = activity["journey"]
    match = activity.get("numeric_match") or {}
    for index, visit in enumerate(journey["visits"], 1):
        current = None
        steps = visit["steps"]
        for pos, step in enumerate(steps):
            at, kind, value = step["at"], step["kind"], step["value"]
            if kind in {"screen_gap", "screen_start", "tool", "unknown"}:
                current = None
            if current and "seen_ms" not in current and kind in {
                    "task", "paste", "answer_delta", "answer_saved", "focus_lost", "tab_hidden"}:
                current = None
            if kind == "unknown" and checks.get(at) == "unresolved":
                result.append(dict(visit=index, source="", status="unresolved", images=[dict(at=at, kind=kind)]))
            if kind in {"source", "request", "solution", "copied"}:
                if (not current or current["source"] != value or "return_ms" in current
                        or at - current["images"][0]["at"] > 60000 or kind in {"request", "source"}
                        or current["status"] in {"matched", "different"}):
                    current = dict(visit=index, source=value, images=[])
                    result.append(current)
                if current["images"] and current["images"][-1]["kind"] == kind:
                    current["images"].pop()
                current["images"].append(dict(at=at, kind=kind))
                current["status"] = checks.get(at, kind)
                if kind in {"solution", "copied"}:
                    current["seen_ms"] = at
                    if at == match.get("seen_ms") and value == match["source"]:
                        current["status"] = "matched" if match["confirmed_twice"] else "possible"
                continue
            if not current or "seen_ms" not in current:
                continue
            if at - current["seen_ms"] > 15000 or kind in {"focus_lost", "tab_hidden"}:
                current = None
            elif kind == "task" and "return_ms" not in current and at > current["seen_ms"]:
                current["return_ms"] = at
                current["images"].append(dict(at=at, kind="task"))
            elif kind == "paste":
                if "return_ms" not in current or "paste_ms" in current:
                    current = None
                else:
                    current["paste_ms"] = at
            elif kind == "answer_delta":
                if "return_ms" not in current or "edit_ms" in current or (value or 0) <= 0:
                    current = None
                else:
                    current["edit_ms"] = at
            elif kind == "answer_saved":
                # В одной транзакции событие сохранения иногда опережает дельту на несколько мс.
                following = steps[pos + 1] if pos + 1 < len(steps) else None
                if ("return_ms" in current and "edit_ms" not in current and following
                        and following["kind"] == "answer_delta" and (following["value"] or 0) > 0
                        and following["at"] - at <= 500):
                    current["edit_ms"] = following["at"]
                if "edit_ms" in current and abs(at - current["edit_ms"]) <= 500:
                    current["saved_ms"] = at
                current = None
    return result
