"""Механика сверки на вымышленных ответах, без данных и кадров класса."""

import json
from base64 import b64encode
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest

from app import behavior, inference, numeric, verdicts
from app.recognition import identify
from app.sampling import Timeline

DIGITS = "6081427"
JPEG = b"\xff\xd8synthetic"


def build(*, source="giga.chat", digits=DIGITS, activity="solution", action="use",
          seen=4000, save=10000, extra=(), intervals=None, return_app="ТестМатика"):
    frames = [dict(media_id="source", at_ms=seen, signals=[], digest=sha256(JPEG).hexdigest()),
              dict(media_id="return", at_ms=save + 300, signals=[], digest="other")]
    events = sorted([*extra, dict(kind="answer_saved", size=None, at_ms=save),
                     dict(kind="answer_delta", size=len(digits), at_ms=save+1)], key=lambda e: e["at_ms"])
    intervals = intervals or [[0, 45000]]
    ctx = dict(number=18, statement="Таблица робота", events=events, intervals=intervals,
               away_ms=0, counts={}, duration_ms=45000, truncated=False, timing=behavior.timing(events, intervals))
    data = [dict(application=source, category="ai_chat", activity=activity, action=action,
                 alongside="LibreOffice Calc", external_digits=digits),
            dict(application=return_app, category="normal", activity="other", action="open")]
    results = [inference.validated(json.dumps(dict(risk="questions", explanation="Текст",
               observations=[dict(**o, at_ms=f["at_ms"], frame_id=f["media_id"], description="Скрыто")])), [f])
               for f, o in zip(frames, data)]
    return ctx, frames, results


@pytest.mark.parametrize("changes", [
    dict(source="Calc", activity="workspace"), dict(source="testmatica.ru"), dict(source="Telegram"),
    dict(source="drive.google.com"), dict(source="chatgpt.com.example.org"), dict(source="Неизвестно"),
    dict(activity="idle"), dict(action="notification"), dict(action="open"), dict(digits=""),
    dict(seen=10500), dict(seen=9800), dict(save=40000),
    dict(intervals=[[0, 5000], [8000, 45000]]),
    dict(extra=[dict(kind="screen_gap", at_ms=7000)]),
])
async def test_no_candidate(changes):
    ctx, _, results = build(**changes)
    assert numeric.candidate(ctx, results) is None


@pytest.mark.parametrize("source, expected", [
    ("https://yandex.ru/alice/chat/abc", "Алиса AI"), ("https://google.com.al/search?q=abc", "Google"),
    ("https://www.google.com/search?q=abc", "Google"), ("chat.deepseek.com", "DeepSeek"),
    ("docs.google.com/spreadsheets/d/id", "Google Sheets"), ("mail.google.com", ""),
    ("https://example.org/?url=yandex.ru/alice/chat/", ""),
])
async def test_sources(source, expected):
    assert identify(source)[1] == expected


@pytest.mark.parametrize("changes, gaps, high", [
    ({}, [], True), (dict(source="google.com.al"), [], True),
    (dict(digits="0428"), [], True), (dict(digits="17"), [], False),
    (dict(return_app="Calc"), [], False), (dict(save=25000), [], False),
    (dict(extra=[dict(kind="answer_saved", at_ms=1000)]), [], False),
    ({}, [[5000, 9000]], False),
])
async def test_local_evidence(changes, gaps, high):
    ctx, frames, results = build(**changes)
    match = numeric.candidate(ctx, results)
    assert match
    risk, details = verdicts.summarize(ctx, dict(frames=frames), dict(parts=[], gaps=gaps, expires_at="later"),
                                      results, False, numeric.Match(match.frame_id, match.application, True))
    assert risk == ("high" if high else "questions")
    assert details["behavior"]["numeric_match"]["corroborated"] == high
    assert "LibreOffice Calc" in details["applications"]
    assert DIGITS not in str(details) and "external_digits" not in str(details)
    assert details["evidence"][0]["media_id"] == "source"


@pytest.mark.parametrize("second, matched, expected", [
    ({}, True, "source"), ({}, False, None),
    (dict(digits="6081428"), True, None), (dict(source="ChatGPT"), True, None),
    (dict(relation="uncertain"), True, None), (dict(digits=""), True, None),
    (dict(digits="123 456"), True, None), (dict(relation="different"), True, None),
])
async def test_two_reads_and_scoped_comparison(monkeypatch, second, matched, expected):
    ctx, frames, results = build()
    work = dict(run=uuid4(), teacher=uuid4(), aid=uuid4(), tid=uuid4())
    monkeypatch.setattr(numeric.settings, "proctoring_vllm_url", "https://model.invalid/v1")
    calls = []

    async def get(path):
        assert path == f"/internal/frames/{work['run']}/source"
        return dict(jpeg=b64encode(JPEG).decode())

    async def compare(path, json):
        calls.append(path)
        assert path == f"/internal/proctoring/attempts/{work['aid']}/compare-number"
        assert json == dict(teacher_id=str(work["teacher"]), task_id=str(work["tid"]), digits=DIGITS)
        return dict(matched=matched)

    def respond(request):
        assert DIGITS not in request.content.decode()
        assert str(work["teacher"]) not in request.content.decode()
        reading = dict(source="ГигаЧат", relation="same_task", digits=DIGITS) | second
        return httpx.Response(200, json=dict(choices=[dict(finish_reason="stop",
                                                       message=dict(content=json.dumps(reading)))]))

    monkeypatch.setattr(numeric.media, "get", get)
    monkeypatch.setattr(numeric.assessment, "post", compare)
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        found = await numeric.verify(client, work, ctx, frames, results)
        assert found == (numeric.Match("source", "ГигаЧат", True) if expected else None)
    assert len(calls) == int(not second)


async def test_final_save_anchors_only_last_edit_per_task():
    def stamp(n):
        return f"2026-01-01T10:00:{n:02d}+00:00"

    data = dict(started_at=stamp(0), submitted_at=stamp(40), intervals=[],
                events=[dict(kind="answer_saved", at=stamp(n), task_id=k)
                        for n, k in [(5, "a"), (20, "a"), (30, "b")]])
    assert set(Timeline(data).events) == {28, 34, 38, 40, 42, 48, 54, 58, 60, 62}


@pytest.mark.parametrize("changes,source", [
    (dict(source="LibreOffice Calc"), "giga.chat"),
    (dict(source="Google", activity="request", digits=""), "google.com"),
    (dict(source="", activity="other", digits="", action="none",
          extra=[dict(kind="focus_back", at_ms=7000)]), "chat.deepseek.com"),
    (dict(source=""), "inf-ege.sdamgia.ru"),
])
async def test_partial_reading_needs_teacher(monkeypatch, changes, source):
    ctx, frames, results = build(**changes)

    async def get(path):
        return dict(jpeg=b64encode(JPEG).decode())

    async def compare(path, json):
        assert json["digits"] == DIGITS
        return dict(matched=True)

    def respond(request):
        reading = dict(source=source, relation="same_task", digits=DIGITS)
        return httpx.Response(200, json=dict(choices=[dict(finish_reason="stop",
                                                       message=dict(content=json.dumps(reading)))]))

    monkeypatch.setattr(numeric.media, "get", get)
    monkeypatch.setattr(numeric.assessment, "post", compare)
    monkeypatch.setattr(numeric.settings, "proctoring_vllm_url", "https://model.invalid/v1")
    work = dict(run=uuid4(), teacher=uuid4(), aid=uuid4(), tid=uuid4())
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        match = await numeric.verify(client, work, ctx, frames, results)
    assert match and not match.confirmed_twice
    risk, details = verdicts.summarize(ctx, dict(frames=frames), dict(parts=[], expires_at="later"),
                                      results, False, match)
    assert risk == "questions" and DIGITS not in str(details)
    assert "вручную" in details["explanation"]


def test_response_schema_requires_both_observation_fields():
    required = inference.response_schema()["$defs"]["Observation"]["required"]
    assert {"external_digits", "alongside"} <= set(required)


async def test_visible_own_answer_is_not_external_help():
    ctx, frames, results = build(source="testmatica.ru")
    assert numeric.candidate(ctx, results) is None
    risk, details = verdicts.summarize(ctx, dict(frames=frames), dict(parts=[], expires_at="later"),
                                      results, False)
    assert risk == "clean" and DIGITS not in str(details)


@pytest.mark.parametrize("source, activity", [
    ("LibreOffice Calc", "workspace"), ("ТестМатика", "solution"), ("ГигаЧат", "idle"),
])
async def test_control_frames_never_read_twice(source, activity):
    ctx, frames, results = build(source=source, activity=activity,
                                 extra=[dict(kind="focus_back", at_ms=7000)])
    assert await numeric.verify(None, {}, ctx, frames, results) is None


async def test_changed_frame_is_rejected(monkeypatch):
    async def replaced(path):
        return dict(jpeg=b64encode(b"replaced").decode())

    monkeypatch.setattr(numeric.media, "get", replaced)
    ctx, frames, results = build()
    with pytest.raises(ValueError, match="Кадр изменился"):
        await numeric.verify(None, dict(run=uuid4()), ctx, frames, results)


async def test_no_reuse_of_solution_after_reconnection():
    ctx, _, results = build(extra=[dict(kind="screen_start", at_ms=5000)])
    assert numeric.candidate(ctx, results) is None


def test_mac_anchor_is_single_and_excludes_discontinuities():
    ctx, frames, _ = build(extra=[dict(kind="tab_visible", at_ms=4800)])
    group = dict(frames=[*frames, dict(media_id="late", at_ms=4750)])
    for manifest in (dict(parts=[]), dict(parts=[dict(duration_mismatch=True, start_ms=1, end_ms=3000)])):
        assert numeric.anchor(ctx, group, manifest) == "source"
    for manifest in (dict(parts=[], gaps=[[4500, 4600]]), dict(parts=[dict(damaged=[[9000, 9001]])]),
                     dict(parts=[], missing_recordings=True), dict(parts=[dict(duration_mismatch=True)])):
        assert numeric.anchor(ctx, group, manifest) is None
    for changes in (dict(intervals=[[0, 9800]]), dict(truncated=True), dict(intervals=[[0, 5000], [6000, 12000]])):
        assert numeric.anchor(dict(ctx, **changes), group, dict(parts=[])) is None


@pytest.mark.parametrize("paste", [True, False])
def test_mac_number_does_not_establish_transfer(paste):
    events = [dict(kind="paste", at_ms=8700, size=7)] if paste else []
    ctx, frames, results = build(extra=events)
    frames[1]["at_ms"] = results[1].observations[0].at_ms = 7000
    results[0].observations[0].external_digits = ""
    risk, data = verdicts.summarize(ctx, dict(frames=frames), dict(parts=[], expires_at=""),
                                   results, False, numeric.Match("source", "ГигаЧат", True, "ocr"))
    assert risk == "questions" and DIGITS not in str(data)
    assert data["behavior"]["numeric_match"]["method"] == "ocr"
    [episode] = data["behavior"]["episodes"]
    assert episode["status"] == "matched" and episode["saved_ms"] == 10000
    assert ("paste_ms" in episode) == paste
    assert [f["at"] for f in episode["images"]] == [4000, 7000]


@pytest.mark.parametrize("event", ["screen_gap", "focus_lost", "tab_hidden", "screen_start"])
def test_episode_break_before_return(event):
    ctx, frames, results = build(extra=[dict(kind=event, at_ms=6000)])
    frames[1]["at_ms"] = results[1].observations[0].at_ms = 7000
    _, details = verdicts.summarize(ctx, dict(frames=frames), dict(parts=[], expires_at=""),
                                   results, False, checks={4000: "different"})
    [episode] = details["behavior"]["episodes"]
    assert episode["status"] == "different"
    assert "return_ms" not in episode and "saved_ms" not in episode


def test_repeated_frame_does_not_hide_compared_image():
    ctx, frames, results = build()
    frames.insert(0, dict(frames[0], media_id="previous", at_ms=2500))
    earlier = results[0].observations[0].model_copy(update=dict(frame_id="previous", at_ms=2500))
    results.insert(0, inference.Verdict(risk="questions", explanation="Кадр", observations=[earlier]))
    _, details = verdicts.summarize(ctx, dict(frames=frames), dict(parts=[], expires_at=""),
                                   results, False, numeric.Match("source", "ГигаЧат", True, "ocr"))
    [episode] = details["behavior"]["episodes"]
    assert episode["images"] == [dict(at=4000, kind="solution")]
    assert episode["status"] == "matched"
