"""Диспетчер текстовых паспортов. Вызовы assessment заменены синтетическими ответами."""

import asyncio
import hashlib
import json
from datetime import timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app import profiles, queue
from app.config import settings
from app.deps import assessment, db
from app.models import ProfileJob
from conftest import bearer
from sqlalchemy import select, text, update
from test_queue import register
from testmatica_common.errors import ApiError
from testmatica_common.testing import make_envelope

PROMPT = {
    "exam": "ege",
    "number": 9,
    "instruction": "Выделите навыки.",
    "fragments": ["Найдите все строки таблицы с чётными числами."],
    "choices": ["чётность", "недостаточно данных"],
}
CLAIM = "/v1/profiles/claim"
SUBMIT = "/v1/profiles/submit"
RELEASE = "/v1/profiles/release"


@pytest.fixture
async def fixture(client, monkeypatch):
    owner = uuid4()
    monkeypatch.setattr(settings, "environment", "prod")
    monkeypatch.setattr(settings, "ai_pilot_teacher_id", str(owner))
    monkeypatch.setattr(settings, "proctoring_mode", "compute")
    monkeypatch.setattr(settings, "task_profile_compute", True)
    devices = [await register(client, owner) for _ in range(3)]
    monkeypatch.setattr(
        settings, "task_profile_device_ids", ", ".join(d for d, _ in devices[:2])
    )
    monkeypatch.setattr(assessment, "post", AsyncMock(return_value=PROMPT))
    return owner, devices


async def enqueue(producer="assessment", **changes):
    data = {
        "task": str(uuid4()),
        "item": str(uuid4()),
        "revision": str(uuid4()),
        "digest": hashlib.sha256(
            json.dumps(PROMPT, sort_keys=True).encode()
        ).hexdigest(),
        "choices": 2,
        "fragments": 1,
        "expires": (queue.now() + timedelta(hours=2)).isoformat(),
        **changes,
    }
    for _ in range(2):
        async with db.sessionmaker() as s, s.begin():
            await profiles.enqueue(
                make_envelope("compute.profile.enqueue", data, producer=producer), s
            )
    return data


async def jobs():
    async with db.sessionmaker() as s:
        return list(await s.scalars(select(ProfileJob)))


async def claim(client, headers):
    response = await client.post(CLAIM, headers=headers)
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "no-store"
    ), response.text
    return response.json()


async def test_profile_isolated_from_screen_work(client, fixture, monkeypatch):
    owner, ((_device, h), (_, h2), (_, stranger)) = fixture
    await enqueue(producer="proctoring")
    await enqueue(expires=(queue.now() - timedelta(minutes=1)).isoformat())
    await enqueue(answers="лишние данные")
    assert not await jobs()
    ref = await enqueue()
    assert len(await jobs()) == 1
    assert (
        await client.post(CLAIM, headers=bearer(owner, ["admin"]))
    ).status_code == 403
    assert (await client.post(CLAIM, headers=stranger)).status_code == 403
    beat = {"chip": "M2", "ram": 16, "version": "0.8.1", "auto": True}
    for key in (h, stranger):
        signal = (await client.post("/v1/heartbeat", headers=key, json=beat)).json()
        assert signal.get("profiles", False) == (key == h) and not signal["network"]
    assert (await client.get("/v1/orders", headers=h)).json() == []
    assert (await client.post("/v1/claim?automatic=all", headers=h)).json() is None
    assessment.post.assert_not_called()
    job = await claim(client, h)
    assert job == {"kind": "task_profile", "token": job["token"], "prompt": PROMPT}
    expected = {k: ref[k] for k in ("task", "item", "revision", "digest")}
    assessment.post.assert_awaited_once_with("/internal/profiles/prompt", json=expected)
    assert await claim(client, h) == job
    assert await claim(client, h2) is None
    body = {"token": job["token"], "indices": [1], "evidence": 1}
    assert (await client.post(SUBMIT, headers=h2, json=body)).status_code == 409
    for changes in (
        {"indices": [True]},
        {"indices": ["1"]},
        {"indices": [0]},
        {"indices": [3]},
        {"indices": [1, 1]},
        {"indices": [1, 2]},
        {"observation": "кадр"},
        {"evidence": 2},
    ):
        assert (
            await client.post(SUBMIT, headers=h, json={**body, **changes})
        ).status_code == 422
    assert (await client.post(SUBMIT, headers=h, json=body)).status_code == 200
    assert (await client.post(SUBMIT, headers=h, json=body)).status_code == 409
    async with db.sessionmaker() as session:
        payload = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox WHERE routing_key='assessment.profile_results'"
                )
            )
        ).scalar_one()
        assert payload["type"] == "assessment.profile.submit"
        assert payload["data"] == {**expected, "indices": [1], "evidence": 1}
    assert not await jobs()
    assert (await client.get("/v1/admin", headers=bearer(owner, ["admin"]))).json()[
        "history"
    ] == []
    monkeypatch.setattr(settings, "task_profile_compute", False)
    await enqueue()
    assert not await jobs()
    assert (await client.post(CLAIM, headers=h)).status_code == 403
    assert (await client.post("/v1/heartbeat", headers=h, json=beat)).json() == {
        "name": "Mac",
        "network": False,
        "paused": False,
    }


async def test_parallel_claim_and_expiration(client, fixture):
    _, ((_, h), (_, key), _) = fixture
    await enqueue()
    claims = await asyncio.gather(claim(client, h), claim(client, key))
    assert sum(bool(j) for j in claims) == 1
    if not claims[0]:
        claims.reverse()
        h, key = key, h
    token = claims[0]["token"]
    assert (await client.post(RELEASE, headers=h, json={"token": token})).is_success
    assert await claim(client, key) is None
    async with db.sessionmaker() as s, s.begin():
        await s.execute(
            update(ProfileJob).values(until=queue.now() - timedelta(minutes=1))
        )
    new = await claim(client, key)
    assert new["token"] != token
    old = {"token": token, "indices": [1], "evidence": 1}
    assert (await client.post(SUBMIT, headers=h, json=old)).status_code == 409
    async with db.sessionmaker() as s, s.begin():
        await s.execute(
            update(ProfileJob).values(expires=queue.now() - timedelta(minutes=1))
        )
    assert (
        await client.post(RELEASE, headers=key, json={"token": new["token"]})
    ).status_code == 409
    await queue.cleanup()
    assert not await jobs()


@pytest.mark.parametrize("reason", ["revoke", "pause", "untrusted"])
async def test_access_lost_during_request(client, fixture, monkeypatch, reason):
    owner, ((device, h), _, _) = fixture
    await enqueue()

    async def delayed(*_, **kwargs):
        if reason == "untrusted":
            monkeypatch.setattr(settings, "task_profile_device_ids", "")
        else:
            assert (
                await client.post(
                    "/v1/devices/" + device,
                    headers=bearer(owner),
                    json={"action": reason},
                )
            ).is_success
        return PROMPT

    monkeypatch.setattr(assessment, "post", delayed)
    r = await client.post(CLAIM, headers=h)
    assert r.status_code == 403 and "fragments" not in r.text


@pytest.mark.parametrize("reason", ["private", "extra", "changed", "unavailable"])
async def test_no_prompt_on_bad_upstream(client, fixture, monkeypatch, reason):
    _, ((_, h), _, _) = fixture
    await enqueue()
    if reason in ("private", "unavailable"):
        fake = AsyncMock(
            side_effect=ApiError(
                404 if reason == "private" else 503, "stop", "Нет доступа"
            )
        )
    else:
        fake = AsyncMock(
            return_value=PROMPT
            | ({"owner": "лишнее"} if reason == "extra" else {"number": 10})
        )
    monkeypatch.setattr(assessment, "post", fake)
    assert await claim(client, h) is None
    items = await jobs()
    if reason == "unavailable":
        assert (
            len(items) == 1 and items[0].device is None and items[0].until > queue.now()
        )
    else:
        assert not items
