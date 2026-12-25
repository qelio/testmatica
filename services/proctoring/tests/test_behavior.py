"""Регрессии по ложным тревогам и доказательствам на экранах ЕГЭ."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from app import catalog, inference, verdicts
from app.deps import db
from app.models import Rule
from app.recognition import identify


def scene(app, activity, category="normal", action="use"):
    return dict(application=app, activity=activity, category=category, action=action,
                description="Не публиковать личное сообщение")


def report(scenes, *, number=17, events=(), intervals=None, stamps=None, same=False, gaps=None, damaged=None,
           missing=False, away=0, demo=False, truncated=False, model_risk="questions"):
    stamps = stamps or [i * 2000 for i in range(len(scenes))]
    intervals = intervals or [[0, stamps[-1] + 1000]]
    frames = [dict(media_id=str(i), at_ms=t, digest="same" if same else str(i), signals=[])
              for i, t in enumerate(stamps)]
    ctx = dict(number=number, duration_ms=sum(b-a for a, b in intervals), intervals=intervals,
               counts={}, events=list(events), away_ms=away, truncated=truncated)
    results = []
    # Каждый кадр в своём пакете, чтобы проверить объединение на границе запросов.
    for f, data in zip(frames, scenes, strict=True):
        raw = dict(risk=model_risk, explanation="Не публиковать личное сообщение",
                   observations=[dict(**data, frame_id=f["media_id"], at_ms=f["at_ms"])])
        results.append(inference.validated(json.dumps(raw), [f]))
    manifest = dict(parts=[dict(damaged=damaged or [])], gaps=gaps or [], missing_recordings=missing, expires_at="2027-01-01")
    risk, details = verdicts.summarize(ctx, dict(frames=frames), manifest, results, demo)
    assert "Не публиковать" not in str(details) and "digest" not in str(details)
    return risk, details


TASK = scene("ТестМатика", "other", action="open")
REQUEST = scene("chatgpt.com", "request", "search")
SOLUTION = scene("ChatGPT", "solution", "solutions")
COPIED = scene("ChatGPT", "copied", "solutions")


@pytest.mark.parametrize("name,expect", [
    ("https://chat.deepseek.com/c/abc", "DeepSeek"), ("alice.yandex.ru", "Алиса AI"),
    ("giga.chat", "ГигаЧат"), ("inf-ege.sdamgia.ru", "Решу ЕГЭ"),
    ("chatgpt.com.example.org", ""), ("telegram.py", ""), ("https://chatgpt.com@site.test", ""),
    ("[", ""), ("IDLE Shell 3.10.7", "IDLE"),
])
async def test_exact_origin(name, expect):
    assert identify(name)[1] == expect


@pytest.mark.parametrize("item", [
    scene("Telegram", "request", "messenger", "notification"),
    scene("Google", "reference", "search"), scene("Яндекс", "reference", "search"),
    scene("Редактор без логотипа", "workspace"), scene("Google Sheets", "workspace"),
    scene("PyCharm", "workspace", "search"), scene("LibreOffice Calc", "workspace"),
])
async def test_control_cases(item):
    risk, d = report([item, TASK], away=2000, events=[dict(kind="paste", size=250, at_ms=1900)])
    assert risk == "clean"
    assert d["behavior"]["pastes"] == 1
    if item["activity"] == "workspace":
        assert d["behavior"]["workspace_ms"] == 0


@pytest.mark.parametrize("pair", [[REQUEST, SOLUTION], [SOLUTION, COPIED], [REQUEST, COPIED]])
async def test_distinct_semantic_steps(pair):
    risk, d = report([TASK, TASK, TASK, TASK, *pair, TASK])
    assert risk == "high"
    assert [f["at_ms"] for f in d["evidence"][:2]] == [8000, 10000]
    assert d["evidence"][0]["observation"]["category"] == "ai_chat"
    assert "sequence" in d["behavior"]["reasons"]


@pytest.mark.parametrize("pair,kwargs", [
    ([REQUEST, SOLUTION], dict(same=True)), ([SOLUTION, SOLUTION], {}),
    ([REQUEST, SOLUTION], dict(stamps=[0, 500])), ([SOLUTION, REQUEST], {}),
    ([REQUEST, SOLUTION], dict(intervals=[[0, 1000], [2000, 3000]])),
    ([REQUEST, SOLUTION], dict(truncated=True)), ([REQUEST, SOLUTION], dict(missing=True)),
    ([REQUEST, SOLUTION], dict(stamps=[0, 6000], gaps=[[1000, 5000]])),
    ([REQUEST, scene("Claude", "solution")], {}),
    ([scene("Telegram Desktop", "idle", action="open"), TASK], {}),
    ([scene("РЕШУ ЕГЭ", "other", action="open"), TASK], {}),
    ([scene("неизвестный сайт", "solution"), TASK], {}),
])
async def test_no_escalation(pair, kwargs):
    assert report(pair, **kwargs)[0] == "questions"


@pytest.mark.parametrize("paste,edit,size,linked", [
    (1000, 1900, 8, True), (1000, 1900, 7, False), (0, 1900, 8, False),
    (1900, 1000, 8, False), (1000, 8000, 8, False),
])
async def test_transfer_requires_matching_growth_and_return(paste, edit, size, linked):
    events = [dict(kind="paste", size=8, at_ms=paste), dict(kind="answer_delta", size=size, at_ms=edit)]
    risk, d = report([SOLUTION, TASK, TASK], events=events, stamps=[0, 2000, 9000])
    assert risk == "questions"
    assert (d["behavior"]["transfer_ms"] is not None) == linked
    assert report([SOLUTION, SOLUTION], events=events)[0] == "questions"


async def test_pause_is_not_a_phone_detector():
    kw = dict(stamps=[0, 42000, 84000, 126000], events=[dict(kind="answer_delta", size=4, at_ms=125000)])
    risk, d = report([TASK]*4, **kw)
    assert risk == "clean" and d["behavior"]["answer_only"]
    assert d["behavior"]["active_before_change_ms"] == 125000
    assert not report([TASK]*4, number=13, **kw)[1]["behavior"]["answer_only"]
    assert not report([TASK]*4, away=500, **kw)[1]["behavior"]["answer_only"]
    assert not report([TASK, scene("Любая IDE", "workspace"), TASK, TASK], **kw)[1]["behavior"]["answer_only"]
    assert report([TASK]*4, missing=True, **kw)[0] == "insufficient"
    assert report([REQUEST, SOLUTION], demo=True)[0] == "insufficient"


async def test_timing_excludes_other_tasks_and_preserves_small_edits():
    start = datetime.now(UTC)

    def at(sec):
        return (start + timedelta(seconds=sec)).isoformat()

    data = dict(started_at=at(0), submitted_at=at(120), tasks={"a": {"statement": "Задача"}},
                intervals=[dict(task_id="a", start=at(a), end=at(b)) for a, b in [(0, 5), (15, 120)]],
                events=[dict(at=at(10), task_id="b", kind="answer_delta", size=90)] +
                       [dict(at=at(i), task_id="a", kind="answer_delta", size=1) for i in range(20, 119)])
    ctx = verdicts.context(data, "a", dict(number=17, duration_ms=110000), catalog.LEGACY_CODE)
    assert ctx["timing"]["active_before_change_ms"] == 10000
    assert ctx["timing"]["last_change_ms"] == 118000
    assert ctx["events"][0]["at_ms"] == 20000 and ctx["truncated"]
    assert ctx["rule"] == catalog.instruction(17)


async def test_seed_keeps_existing_custom_profile():
    async with db.sessionmaker() as s, s.begin():
        for number in [17, 25]:
            old = await s.get(Rule, (number, 1))
            old.instruction = catalog.LEGACY_CODE
        s.add(Rule(number=25, version=2, instruction="Особое правило"))
        await s.flush()
        await catalog.seed(s)
        await catalog.seed(s)
        assert (await s.get(Rule, (17, 2))).instruction == catalog.instruction(17)
        assert (await s.get(Rule, (25, 2))).instruction == "Особое правило"


async def test_attempt_note_requires_different_numbers_and_accepts_old_reports():
    from app.behavior import repeated_pauses

    tasks = [dict(number=n, behavior=dict(answer_only=True)) for n in (17, 17, 24)]
    assert repeated_pauses(tasks + [dict(number=27)]) is None
    note = repeated_pauses(tasks + [dict(number=27, behavior=dict(answer_only=True))])
    assert note["numbers"] == [17, 24, 27]


async def test_external_workspace_series_split_at_revisits_and_app_changes():
    editor = scene("Незнакомый редактор", "workspace")
    risk, d = report([editor, editor, editor, scene("Terminal", "workspace"), TASK],
                     intervals=[[0, 3500], [4000, 9000]])
    assert risk == "clean"
    assert d["behavior"]["workspace_count"] == 3
    assert d["behavior"]["workspaces"][0] == dict(
        application="Внешняя программа", first_ms=0, last_ms=2000, frames=2)
    assert d["behavior"]["workspaces"][-1]["application"] == "Терминал"


async def test_external_editor_commands_are_not_searches():
    risk, d = report([scene("IDE", "request", "normal"), TASK])
    assert risk == "clean" and d["behavior"]["workspace_count"] == 1
    assert report([scene("Новый сервис", "request", "ai_chat"), TASK])[0] == "questions"
    assert report([scene("VS Code", "request", "ai_chat"), TASK])[0] == "questions"


async def test_uncertain_search_cannot_be_reported_as_clean_or_cheating():
    assert report([scene("Google", "other", "uncertain", "open"), TASK])[0] == "insufficient"


def test_incomplete_video_affects_only_matching_task():
    args = dict(stamps=[0, 4000])
    assert report([TASK, TASK], damaged=[[5000, 6000]], **args)[0] == "clean"
    risk, details = report([TASK, TASK], damaged=[[2000, 2300]], **args)
    assert risk == "insufficient" and "Повреждённые" in str(details["limitations"])
    assert report([TASK, TASK], gaps=[[100, 2100]], **args)[0] == "clean"
    assert report([TASK, TASK], gaps=[[100, 2101]], **args)[0] == "insufficient"


async def test_length_hint_does_not_hide_later_semantic_sequence():
    events = [dict(kind="paste", size=7, at_ms=1000), dict(kind="answer_delta", size=7, at_ms=1800)]
    risk, details = report([SOLUTION, TASK, REQUEST, SOLUTION], events=events)
    assert risk == "high" and "sequence" in details["behavior"]["reasons"]
    assert [f["at_ms"] for f in details["evidence"][:2]] == [4000, 6000]
