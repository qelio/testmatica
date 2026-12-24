from datetime import UTC, datetime, timedelta
from uuid import uuid4

from testmatica_common.testing import make_envelope

from app import frames, storage
from app.deps import db
from app.models import PrivateFrame
from .conftest import INTERNAL


async def test_protected_frames(client, monkeypatch):
    run = str(uuid4())
    path = "/internal/frames/" + run
    now = datetime.now(UTC)
    params = {"expires_at": (now + timedelta(days=1)).isoformat()}
    data = b"\xff\xd8test\xff\xd9"
    assert (await client.post(path, params=params, content=data)).status_code == 403
    for days in (-1, 15):
        assert (await client.post(path, params={"expires_at": (now + timedelta(days=days)).isoformat()},
                                  content=data, headers=INTERNAL)).status_code == 422
    response = await client.post(path, params=params, content=data, headers=INTERNAL)
    fid = response.json()["media_id"]
    assert (await client.get(path + "/" + fid)).status_code == 403
    assert (await client.get(path + "/" + fid, headers=INTERNAL)).status_code == 200
    assert (await client.get(f"/internal/frames/{uuid4()}/{fid}", headers=INTERNAL)).status_code == 404
    async with db.sessionmaker() as s, s.begin():
        await frames.discard(make_envelope("media.frames.discard", {"run_id": run}, producer="proctoring"), s)
    assert (await client.get(path + "/" + fid, headers=INTERNAL)).status_code == 404
    assert (await client.post(path, params=params, content=data, headers=INTERNAL)).status_code == 409

    async def fail(key):
        raise OSError()

    with monkeypatch.context() as patch:
        patch.setattr(storage, "delete", fail)
        await frames.expire()
        async with db.sessionmaker() as s:
            assert await s.get(PrivateFrame, fid)
    await frames.expire()
    async with db.sessionmaker() as s:
        assert not await s.get(PrivateFrame, fid)
