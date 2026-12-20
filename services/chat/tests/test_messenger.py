from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from testmatica_common.testing import make_envelope

from app import push
from app.deps import db
from app.models import PushDevice

from .conftest import bearer, event, outbox
from .test_chat import group_chat, send


async def test_quote_edit_search_and_privacy(client, school):
    a, b = school["anya"], school["petya"]
    await event("identity.user.updated", user_id=a, first_name="Анна", last_name="Смирнова",
                full_name="Смирнова Анна Петровна")
    cid = (await group_chat(client, a))["id"]
    mid = (await send(client, cid, a, "Пример")).json()["id"]
    url = f"/conversations/{cid}/messages"
    reply = {"text": "Ответ", "reply_to": mid}
    row = (await client.post(url, json=reply, headers=bearer(b))).json()
    assert row["reply"]["author_name"] == "Анна Смирнова"
    other = (await client.post("/conversations/direct", json={"user_id": str(b)}, headers=bearer(a))).json()["id"]
    assert (await client.post(f"/conversations/{other}/messages", json=reply, headers=bearer(b))).status_code == 404
    edit = {"text": "Скидка 25%"}
    assert (await client.patch(f"/messages/{mid}", json=edit, headers=bearer(b))).status_code == 404
    assert (await client.patch(f"/messages/{mid}", json=edit, headers=bearer(a))).status_code == 204
    assert "text" not in (await outbox("chat.message.edited"))[0]["data"]
    rows = (await client.get(url, params={"q": "%"}, headers=bearer(b))).json()
    assert len(rows) == 1 and rows[0]["edited_at"]
    assert (await client.get(url, headers=bearer(b))).json()[0]["reply"]["text"] == edit["text"]
    await client.delete(f"/messages/{mid}", headers=bearer(a))
    assert (await client.get(url, headers=bearer(b))).json()[0]["reply"]["text"] == "Сообщение удалено"
    assert not (await client.get(url, params={"q": "Скидка"}, headers=bearer(b))).json()


async def test_receipts_and_mute(client, school):
    a, b = school["anya"], school["petya"]
    cid = (await group_chat(client, a))["id"]
    path = f"/conversations/{cid}"
    assert (await client.get(path + "/participants", headers=bearer(school["vasya"]))).status_code == 404
    assert (await client.put(path + "/mute?muted=true", headers=bearer(b))).status_code == 204
    t1, t2 = [(await send(client, cid, a, text)).json()["created_at"] for text in ("Раз", "Два")]
    assert str(b) not in (await outbox("notification.inapp"))[0]["data"]["user_ids"]
    for action, at in (("delivered", t2), ("read", t1)):
        assert (await client.post(path + "/" + action, json={"at": at}, headers=bearer(b))).status_code == 204
    assert (await group_chat(client, b))["unread"] == 1
    rows = (await client.get(path + "/participants", headers=bearer(a))).json()
    peer = next(m for m in rows if m["id"] == str(b))
    assert datetime.fromisoformat(peer["read_at"]) == datetime.fromisoformat(t1)
    assert datetime.fromisoformat(peer["delivered_at"]) == datetime.fromisoformat(t2)
    assert (await client.post(path + "/read", json={"at": t2}, headers=bearer(b))).status_code == 204
    assert (await client.post(path + "/read", json={"at": t1}, headers=bearer(b))).status_code == 204
    assert (await group_chat(client, b))["unread"] == 0


async def test_push_device_and_expiry(client, school, monkeypatch):
    a, b = school["anya"], school["petya"]
    key = (await client.get("/push/key", headers=bearer(b))).json()
    assert (await client.get("/push/key", headers=bearer(b))).json() == key
    sub = {"endpoint": "http://localhost/test", "keys": {"auth": "A"*22, "p256dh": key}}
    assert (await client.put("/push/subscription", json=sub, headers=bearer(b))).status_code == 422
    sub["endpoint"] = "https://fcm.googleapis.com/fcm/send/test"
    assert (await client.put("/push/subscription", json=sub, headers=bearer(b))).status_code == 204
    sub["endpoint"] += "-second"
    assert (await client.put("/push/subscription", json=sub, headers=bearer(b))).status_code == 204
    cid = (await group_chat(client, a))["id"]
    await send(client, cid, a, "Проверка уведомления")
    cmd, other = [item["data"] for item in await outbox("chat.push")]
    assert cmd["device"] != other["device"]
    assert cmd["owner"] == str(b) and len(cmd["device"]) == 64
    def expired(device, key, conversation):
        assert device.user_id == b and conversation == UUID(cid)
        return 410
    monkeypatch.setattr(push, "_send", expired)
    async with db.sessionmaker() as session, session.begin():
        await push.dispatch(make_envelope("chat.push.send", cmd), session)
        await session.flush()
        assert (await session.scalars(select(PushDevice.fingerprint()))).all() == [other["device"]]
        await push.dispatch(make_envelope("chat.push.send", other), session)
        await session.flush()
        assert not await session.scalar(select(PushDevice))


async def test_hide_only_in_own_history(client, school):
    a, b = school["anya"], school["petya"]
    cid = (await group_chat(client, a))["id"]
    path = f"/conversations/{cid}"
    mid = (await send(client, cid, a, "Привет")).json()["id"]
    url = f"/messages/{mid}"
    assert (await client.delete(url + "?scope=all", headers=bearer(b))).status_code == 404
    assert (await client.delete(url + "?scope=me", headers=bearer(school["vasya"]))).status_code == 404
    assert (await client.delete(url + "?scope=me", headers=bearer(b))).status_code == 204
    conv = (await client.get(path, headers=bearer(b))).json()
    assert conv["last_message"] is None and conv["unread"] == 0
    assert not (await client.get(path + "/messages?q=Привет", headers=bearer(b))).json()
    assert (await client.get(path + "/messages", headers=bearer(a))).json()[0]["id"] == mid
    reply = {"text": "Ответ", "reply_to": mid}
    assert (await client.post(path + "/messages", json=reply, headers=bearer(b))).status_code == 404
    assert (await client.post(path + "/messages", json=reply, headers=bearer(a))).status_code == 201
    assert (await client.get(path + "/messages", headers=bearer(b))).json()[0]["reply"] is None


async def test_media_kinds_and_hidden_files(client, school, fake_media):
    a, b = school["anya"], school["petya"]
    cid = (await group_chat(client, a))["id"]
    url = f"/conversations/{cid}/messages"
    photo, file, voice = [fake_media.add(a, name) for name in ("a.png", "b.png", "c.weba")]
    for fid in (photo, file):
        fake_media.files[fid]["mime"] = "image/png"
    fake_media.files[voice]["mime"] = "audio/webm"
    body = {"attachment_ids": [photo, file, voice], "attachment_kinds": {photo: "photo", file: "file", voice: "voice"}}
    result = await client.post(url, json=body, headers=bearer(a))
    assert result.status_code == 201
    mid = result.json()["id"]
    row = (await client.get(url, headers=bearer(b))).json()[0]
    assert [att["kind"] for att in row["attachments"]] == ["photo", "file", "voice"]
    await client.delete(f"/messages/{mid}?scope=me", headers=bearer(b))
    link = f"/conversations/{cid}/attachments/{voice}"
    assert (await client.get(link, headers=bearer(b))).status_code == 404
    assert (await client.get(link, headers=bearer(a))).status_code == 200
    body["attachment_kinds"][voice] = "photo"
    assert (await client.post(url, json=body, headers=bearer(a))).status_code == 422


async def test_plus_reactions(client, school, monkeypatch):
    from app.deps import billing
    a, b = school["anya"], school["petya"]
    plans = {str(a): "student", str(b): "free", str(school["vasya"]): "basic"}

    async def lookup(path, json):
        assert path == "/internal/plus"
        return plans

    monkeypatch.setattr(billing, "post", lookup)
    cid = (await group_chat(client, a))["id"]
    url = f"/conversations/{cid}/messages"
    body = {"text": "Отлично!", "effect": "stars"}
    assert (await client.post(url, json=body, headers=bearer(b))).status_code == 403
    row = (await client.post(url, json=body, headers=bearer(a))).json()
    assert row["effect"] == "stars"
    path = f"/messages/{row['id']}/reaction"

    async def react(uid, emoji):
        return await client.put(path, headers=bearer(uid), json={"emoji": emoji})

    assert (await react(b, "🔥")).status_code == 403
    assert (await react(school["vasya"], "🔥")).status_code == 404
    assert (await react(a, "bad")).status_code == 422
    for _ in range(2):
        assert (await react(a, "🔥")).json() == {"counts": {"🔥": 1}, "mine": "🔥", "version": 1}
    other = (await client.get(url, headers=bearer(b))).json()[0]
    assert other["reactions"] == {"counts": {"🔥": 1}, "mine": None, "version": 1}
    plans[str(b)] = "basic"
    assert (await react(b, "🔥")).json()["counts"] == {"🔥": 2}
    assert (await react(a, "👏")).json()["counts"] == {"🔥": 1, "👏": 1}
    assert (await react(a, None)).json()["counts"] == {"🔥": 1}
    await client.delete(path.removesuffix("/reaction") + "?scope=me", headers=bearer(b))
    assert (await react(b, "👏")).status_code == 404
    await client.delete(path.removesuffix("/reaction"), headers=bearer(a))
    assert (await react(a, "🔥")).status_code == 404
