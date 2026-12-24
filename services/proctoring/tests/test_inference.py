import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest

from app import deps, inference, verdicts
from app.config import settings


def frames():
    return [dict(media_id=str(uuid4()), at_ms=t, signals=[], offset_ms=t, recording_id="fragment") for t in (0, 2000)]


def answer(batch, category="normal", action="none", risk="clean"):
    return dict(risk=risk, explanation="Наблюдения по заданию.", observations=[
        dict(frame_id=f["media_id"], at_ms=f["at_ms"], category=category, action=action,
             application="Редактор", activity="other", description="Наблюдение") for f in batch])


@pytest.mark.parametrize("category,action,risk,expected", [
    ("normal", "none", "clean", "clean"),
    ("messenger", "notification", "clean", "clean"),
    ("ai_chat", "open", "clean", "questions"),
    ("uncertain", "none", "questions", "insufficient"),
    ("unreadable", "none", "clean", "insufficient"),
    ("solutions", "use", "high", "questions"),
    ("ai_chat", "use", "high", "questions"),
    ("search", "use", "high", "questions"),
    ("messenger", "use", "high", "questions"),
])
async def test_scenarios(category, action, risk, expected):
    batch = frames()
    ctx = dict(duration_ms=3000, intervals=[[0, 3000]], counts={}, events=[], away_ms=0, truncated=False)
    manifest = dict(parts=[], expires_at="2027-01-01T00:00:00Z")

    def decide(items, **extra):
        result = inference.validated(json.dumps(answer(items, category, action, risk)), items)
        return verdicts.summarize(ctx, dict(frames=items), manifest | extra, [result], False)[0]

    assert decide(batch) == expected
    assert decide(batch[:1]) not in ("clean", "high")
    assert decide(batch, missing_recordings=["lost"]) != "clean"
    assert verdicts.summarize(ctx, dict(frames=[]), manifest, [], False)[0] == "insufficient"


async def test_reject_invented_mismatched_and_duplicate_frames():
    batch = frames()
    for change in ({"frame_id": str(uuid4())}, {"at_ms": 111}, {"unknown": True},
                   {"frame_id": batch[1]["media_id"], "at_ms": 2000}):
        body = answer(batch)
        body["observations"][0].update(change)
        with pytest.raises(ValueError):
            inference.validated(json.dumps(body), batch)
    with pytest.raises(ValueError):
        inference.validated(json.dumps(answer(batch, risk="high")), batch)


async def test_vllm_transport_and_retry(monkeypatch):
    batch = frames()
    requests = []
    monkeypatch.setattr(settings, "proctoring_vllm_url", "http://local/v1")
    monkeypatch.setattr(deps.media, "transport", httpx.MockTransport(lambda req: httpx.Response(200, json={"jpeg": "/9j/2Q=="})))

    def respond(req):
        requests.append(req)
        assert req.url.path == "/v1/chat/completions"
        schema = json.loads(req.content)["response_format"]["json_schema"]["schema"]
        assert schema["properties"]["observations"]["maxItems"] == 2
        assert schema["$defs"]["Observation"]["properties"]["at_ms"]["enum"] == [0, 2000]
        content = json.loads(req.content)["messages"][1]["content"]
        assert len(content) == 3 and content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,")
        assert json.loads(content[0]["text"])["number"] == 22
        reply = json.dumps(answer(batch if len(requests) > 1 else frames()))
        return httpx.Response(200, json={"choices": [{"message": {"content": reply}, "finish_reason": "stop"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        assert (await inference.infer(client, uuid4(), {"number": 22}, batch, False)).risk == "clean"
    assert len(requests) == 2


async def test_context_does_not_double_count_blur_or_expose_teacher_edits():
    start = datetime.now(UTC)

    def at(sec):
        return (start + timedelta(seconds=sec)).isoformat()

    data = dict(started_at=at(0), submitted_at=at(10), tasks={"a": {"statement": "Задача"}},
                intervals=[dict(task_id="a", start=at(0), end=at(10))],
                events=[dict(at=at(i), kind=kind, task_id="a", teacher=i == 5)
                        for i, kind in enumerate(("focus_lost", "tab_hidden", "focus_back", "tab_visible",
                                                  "code_revision", "code_revision"))])
    ctx = verdicts.context(data, "a", dict(number=17, duration_ms=10000), "Правило")
    assert ctx["away_ms"] == 3000 and "code_revision" not in ctx["counts"]


@pytest.mark.parametrize("layout,expected", [
    ([["notification"], ["chat"]], ["notification", "use"]),
    ([["chat", "chat"], []], ["open", "open"]),
    ([["bad"], ["uncertain"]], ["open", "open"]),
    ([None, ["chat"]], ["open", "use"]),
])
async def test_messenger_second_pass(layout, expected):
    from app.messenger import verify

    batch = frames()
    body = answer(batch, "messenger", "use", "high")
    for item in body["observations"]:
        item.update(application="Telegram", activity="request")
    result = inference.validated(json.dumps(body), batch)
    images = [dict(type="image_url", image_url={"url": f"image{i}"}) for i in range(2)]

    def respond(req):
        content = json.loads(req.content)["messages"][0]["content"]
        assert len(content) == 2
        item = layout[images.index(content[1])]
        if item is None:
            return httpx.Response(503)
        return httpx.Response(200, json={"choices": [{"message": {
            "content": json.dumps({"windows": item})}, "finish_reason": "stop"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        checked = await verify(client, "http://local", {}, "test", result, batch, images)
    assert [o.action for o in checked.observations] == expected


@pytest.mark.parametrize("relation,activity,action", [
    ("same_task", "request", "use"), ("empty", "idle", "use"), ("unrelated", "reference", "use"),
    ("uncertain", "other", "open"), ("malformed", "other", "open"),
])
async def test_search_query_second_pass(relation, activity, action):
    from app.search_check import verify

    batch = frames()
    body = answer(batch, "search", "use", "questions")
    body["observations"][0].update(application="Google", activity="request")
    body["observations"][1].update(application="ChatGPT", activity="request")
    verdict = inference.validated(json.dumps(body), batch)
    images = [dict(type="image_url", image_url={"url": f"image{i}"}) for i in range(2)]

    def respond(req):
        content = json.loads(req.content)["messages"][0]["content"]
        assert content[1:] == images[:1] and "Условие 17" in content[0]["text"]
        return httpx.Response(200, json={"choices": [{"message": {
            "content": json.dumps({"relation": relation})}, "finish_reason": "stop"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        await verify(client, "http://local", {}, "test", verdict, batch, images, "Условие 17")
    first, second = verdict.observations
    assert (first.activity, first.action) == (activity, action)
    assert (second.activity, second.action) == ("request", "use")


def test_batches_preserve_order_and_pixel_budget():
    old = [{"at_ms": i} for i in range(7)]
    large = [dict(width=1920, height=1080, at_ms=i) for i in range(7, 11)]
    groups = list(inference.batches(old + large))
    assert [len(g) for g in groups] == [6, 3, 2]
    assert [f for g in groups for f in g] == old + large
    assert list(inference.batches([])) == []
