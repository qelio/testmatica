from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import update

from app import rooms
from app.deps import db
from app.models import ProctorRecording

from .conftest import bearer, outbox, webhook

T = ("teacher",)


async def test_proctoring_join_and_screen_recording(client, lk, proctored, s3, monkeypatch):
    teacher, pupil, idle, stranger = uuid4(), uuid4(), uuid4(), uuid4()
    assignment, attempt = uuid4(), uuid4()
    proctored.assignments[str(assignment)] = {"teacher_id": str(teacher), "students": {str(pupil): str(attempt), str(idle): None}}

    # Педагог смотрит, ученик с идущей попыткой показывает экран; без попытки и посторонним — нельзя.
    t = (await client.post(f"/proctoring/{assignment}/join", headers=bearer(teacher, T))).json()
    assert t["role"] == "teacher" and len(t["students"]) == 2 and lk.tokens[-1]["teacher"] is True
    s = (await client.post(f"/proctoring/{assignment}/join", headers=bearer(pupil))).json()
    assert s["role"] == "student" and s["token"] == f"proctor-token-{pupil}"
    assert lk.tokens[-1]["metadata"] == {"role": "student", "teacher_id": str(teacher), "title": "Контрольная", "attempt_id": str(attempt)}
    assert (await client.post(f"/proctoring/{assignment}/join", headers=bearer(idle))).json()["error"]["code"] == "no_attempt"
    assert (await client.post(f"/proctoring/{assignment}/join", headers=bearer(stranger))).status_code == 404
    assert lk.rooms[f"proctor-{assignment}"] == 46  # до 40 учеников, педагог и запас на переподключения

    # Ученик включил показ экрана — дорожка пишется в отдельный файл; камера не пишется.
    room = f"proctor-{assignment}"
    # Как в настоящих вебхуках о дорожках: только идентификатор участника, без метаданных пропуска.
    await webhook("track_published", room, identity=str(pupil), track_sid="TR_cam", track_source="CAMERA")
    await webhook("track_published", room, identity=str(teacher), track_sid="TR_x", track_source="SCREEN_SHARE")  # не ученик
    await webhook("track_published", room, identity=str(pupil), track_sid="TR_screen", track_source="SCREEN_SHARE")
    [(egress_id, path)] = lk.egress.items()
    assert path.startswith(f"proctoring/{assignment}/{pupil}/") and path.endswith("TR_screen")
    # Показ экрана — сигнал для assessment (ответы без показа не принимаются); у педагога — нет.
    await webhook("track_unpublished", room, identity=str(pupil), track_sid="TR_screen", track_source="SCREEN_SHARE")
    await webhook("participant_left", room, identity="EG_recorder")  # служебный участник — без сигнала
    screen = [e["data"] for e in await outbox("video.proctor.screen")]
    assert [(e["student_id"], e["sharing"]) for e in screen] == [(str(pupil), True), (str(pupil), False)]
    assert screen[0]["assignment_id"] == str(assignment)
    await webhook("egress_ended", room, egress_id=egress_id, egress_status="EGRESS_COMPLETE", file_size=5000, file_duration_s=900,
                  file_name=f"{path}.webm")

    recs = (await client.get(f"/proctoring/{assignment}/recordings", headers=bearer(teacher, T))).json()
    assert len(recs) == 1 and recs[0]["status"] == "ready" and recs[0]["attempt_id"] == str(attempt) and recs[0]["url"]
    assert datetime.fromisoformat(recs[0]["expires_at"]) - datetime.now(UTC) > timedelta(days=13)
    assert (await client.get(f"/proctoring/{assignment}/recordings", headers=bearer(pupil))).status_code == 404

    meta_url = "/internal/proctoring/recordings"
    scope = dict(assignment_id=str(assignment), teacher_id=str(teacher), attempt_ids=[str(attempt)])
    internal = {"X-Internal-Token": "dev-internal-token"}
    assert (await client.post(meta_url, json=scope)).status_code == 403
    meta = (await client.post(meta_url, json=scope, headers=internal)).json()
    assert len(meta) == 1 and meta[0]["duration_s"] == 900 and "url" not in meta[0] and "key" not in meta[0]
    assert not (await client.post(meta_url, json=scope | {"teacher_id": str(stranger)}, headers=internal)).json()

    source = f"{meta_url}/{meta[0]['id']}/source"
    access = dict(assignment_id=str(assignment), teacher_id=str(teacher), student_id=str(pupil), attempt_id=str(attempt))
    assert (await client.post(source, json=access)).status_code == 403
    for field in access:
        assert (await client.post(source, json=access | {field: str(stranger)}, headers=internal)).status_code == 404
    assert (await client.post(source, json=access, headers=internal)).json()["size"] == 5000

    # Через 14 дней файл удаляется.
    async with db.sessionmaker() as ses, ses.begin():
        await ses.execute(update(ProctorRecording).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    async def unavailable(key):
        raise OSError()

    with monkeypatch.context() as patch:
        patch.setattr("app.storage.delete", unavailable)
        await rooms.enforce_limits()
        assert (await client.post(source, json=access, headers=internal)).status_code == 404
        assert (await client.get(f"/proctoring/{assignment}/recordings", headers=bearer(teacher, T))).json() == []
    await rooms.enforce_limits()
    assert s3 == [f"{path}.webm", f"{path.rsplit('/', 1)[0]}/{egress_id}.json"]
    assert (await client.get(f"/proctoring/{assignment}/recordings", headers=bearer(teacher, T))).json() == []


def test_egress_duration_sanity():
    from app.lk import _duration_s

    started = 1_790_455_815 * 10**9
    assert _duration_s(-started, started, started + 27 * 10**9) == 27  # мусор в duration — по началу и концу
    assert _duration_s(600 * 10**9, 0, 0) == 600
    assert _duration_s(-started, 0, 0) is None


async def test_live_quality(client, lk, proctored, monkeypatch):
    import httpx

    from app.deps import assessment, livekit

    teacher, pupil, aid, tid = uuid4(), uuid4(), uuid4(), uuid4()
    proctored.assignments[str(aid)] = {"teacher_id": str(teacher), "students": {str(pupil): str(tid)}}
    await webhook("track_published", f"proctor-{aid}", identity=str(pupil), track_sid="TR_now", track_source="SCREEN_SHARE")
    [job] = lk.egress
    now = datetime.now(UTC)
    old = (now - timedelta(minutes=2)).isoformat()
    row = dict(student_id=str(pupil), attempt_id=str(tid), started_at=old, screen_changed_at=old,
               expected=True, required=True, received_at=now.isoformat())

    def quality(request):
        assert request.url.path == f"/internal/proctoring/{aid}/quality"
        if request.url.params["user_id"] != str(teacher):
            return httpx.Response(404, json={"error": {"code": "missing", "message": "Нет доступа"}})
        return httpx.Response(200, json=[row])

    frames = {str(pupil): ("TR_now", 1920, 1080)}
    jobs = {job: "EGRESS_ACTIVE"}

    async def status(room):
        assert room == f"proctor-{aid}"
        return frames, jobs

    monkeypatch.setattr(assessment, "transport", httpx.MockTransport(quality))
    monkeypatch.setattr(livekit, "screen_status", status)
    path = f"/proctoring/{aid}/quality"
    assert (await client.get(path, headers=bearer(pupil))).status_code == 403
    assert (await client.get(path, headers=bearer(uuid4(), ("teacher", "admin")))).status_code == 404

    async def check(recording, telemetry):
        res = await client.get(path, headers=bearer(teacher, T))
        assert "no-store" in res.headers["cache-control"]
        [item] = res.json()["rows"]
        assert (item["recording"], item["telemetry"]) == (recording, telemetry)
        assert not {"egress_id", "track_sid", "key", "url"}.intersection(item)
        return item

    assert (await check("active", "ok"))["width"] == 1920
    jobs[job] = "EGRESS_STARTING"
    row["received_at"] = old
    await check("starting", "delayed")
    jobs[job] = "EGRESS_ACTIVE"
    frames[str(pupil)] = ("TR_new", 1920, 1080)
    await check("missing", "delayed")
    from app import proctoring
    from app.lk import WebhookEvent

    monkeypatch.setattr(proctoring, "_queue", {})
    proctoring.enqueue(WebhookEvent("track_published", f"proctor-{aid}", identity=str(pupil), track_sid="TR_new"))
    await check("starting", "delayed")
    monkeypatch.setattr(proctoring, "monotonic", lambda: float("inf"))
    await check("missing", "delayed")
    frames.clear()
    row["received_at"] = None
    await check("no_screen", "missing")
    row["expected"] = False
    await check("no_screen", "revoked")
    row.update(required=False, started_at=now.isoformat(), screen_changed_at=None)
    await check("starting", "off")

    async def unavailable(room):
        raise TimeoutError

    monkeypatch.setattr(livekit, "screen_status", unavailable)
    await check("unknown", "off")


async def test_repair_egress_and_missed_end(lk, proctored, monkeypatch):
    from app.deps import livekit
    from app.lk import LiveKitError, WebhookEvent
    from app.proctoring import reconcile_recordings

    pupil, attempt, aid = map(str, (uuid4(), uuid4(), uuid4()))
    room = f"proctor-{aid}"
    proctored.assignments[aid] = {"teacher_id": str(uuid4()), "students": {pupil: attempt}}
    active = {room}
    screens = {"TR_test": (pupil, attempt)}
    jobs = {}

    async def inventory(prefix):
        return active

    async def snapshot(name, connected):
        assert name == room and connected == bool(active)
        return screens, jobs

    async def unavailable(*args):
        raise LiveKitError("нет ресурсов")

    async def has_screen(name, user, sid):
        return name == room and user == pupil and sid in screens

    monkeypatch.setattr(livekit, "has_screen", has_screen)
    monkeypatch.setattr(livekit, "published_rooms", inventory)
    monkeypatch.setattr(livekit, "recording_snapshot", snapshot)
    with monkeypatch.context() as patch:
        patch.setattr(livekit, "start_track_recording", unavailable)
        await webhook("track_published", room, identity=pupil, track_sid="TR_test", track_source="SCREEN_SHARE")
    assert not lk.egress
    await reconcile_recordings()
    await webhook("track_published", room, identity=pupil, track_sid="TR_test", track_source="SCREEN_SHARE")
    await reconcile_recordings()
    assert len(lk.egress) == 1
    jobs["EG_T1"] = WebhookEvent("egress_ended", room, egress_id="EG_T1", egress_status="EGRESS_FAILED")
    await reconcile_recordings()
    assert len(lk.egress) == 2
    active.clear()
    screens.clear()
    jobs["EG_T2"] = WebhookEvent("egress_ended", room, egress_id="EG_T2", egress_status="EGRESS_COMPLETE",
                                 file_name=lk.egress["EG_T2"] + ".webm", file_size=555, file_duration_s=12)
    await reconcile_recordings()
    from sqlalchemy import select
    async with db.sessionmaker() as session:
        rows = (await session.scalars(select(ProctorRecording).order_by(ProctorRecording.egress_id))).all()
        assert [r.status for r in rows] == ["failed", "ready"]
        assert rows[1].size == 555 and rows[1].key.endswith(".webm")


async def test_repair_checks_attempt_and_adopts_running_job(lk, proctored, monkeypatch):
    from app.deps import livekit
    from app.lk import WebhookEvent
    from app.proctoring import reconcile_recordings
    from sqlalchemy import select

    pupil, attempt, aid = map(str, (uuid4(), uuid4(), uuid4()))
    room = f"proctor-{aid}"
    proctored.assignments[aid] = {"teacher_id": str(uuid4()), "students": {pupil: attempt}}
    track = "TR_lost"
    screens = {track: (pupil, str(uuid4()))}
    job = WebhookEvent("egress_updated", room, track_sid=track, egress_id="EG_lost",
                       file_name=f"proctoring/{aid}/{pupil}/file-{track}")

    async def inventory(prefix):
        return {room}

    async def snapshot(name, connected):
        return screens, {job.egress_id: job}

    async def has_screen(name, user, sid):
        return name == room and user == pupil and sid in screens

    monkeypatch.setattr(livekit, "has_screen", has_screen)
    monkeypatch.setattr(livekit, "published_rooms", inventory)
    monkeypatch.setattr(livekit, "recording_snapshot", snapshot)
    await reconcile_recordings()
    assert not await outbox("video.proctor.screen")
    screens[track] = (pupil, attempt)
    await reconcile_recordings()
    await reconcile_recordings()
    assert not lk.egress
    async with db.sessionmaker() as session:
        [rec] = (await session.scalars(select(ProctorRecording))).all()
        assert rec.egress_id == "EG_lost" and str(rec.attempt_id) == attempt and rec.key == job.file_name


async def test_resume_only_for_live_track_and_keep_old_file(lk, proctored, monkeypatch):
    import asyncio
    from app.deps import livekit
    from app.proctoring import resume_after_end
    from sqlalchemy import select

    pupil, attempt, aid = map(str, (uuid4(), uuid4(), uuid4()))
    proctored.assignments[aid] = {"teacher_id": str(uuid4()), "students": {pupil: attempt}}
    room = f"proctor-{aid}"
    showing = False

    async def has_screen(name, user, sid):
        return showing and (name, user, sid) == (room, pupil, "TR_live")

    monkeypatch.setattr(livekit, "has_screen", has_screen)
    await webhook("track_published", room, identity=pupil, track_sid="TR_live", track_source="SCREEN_SHARE")
    await webhook("egress_ended", room, egress_id="EG_T1", egress_status="EGRESS_COMPLETE",
                  file_name=lk.egress["EG_T1"] + ".mp4", file_size=500, file_duration_s=7)
    await resume_after_end("EG_T1")
    assert len(lk.egress) == 1
    showing = True
    await asyncio.gather(resume_after_end("EG_T1"), resume_after_end("EG_T1"))
    assert len(set(lk.egress.values())) == 2
    async with db.sessionmaker() as session:
        first, second = (await session.scalars(select(ProctorRecording).order_by(ProctorRecording.egress_id))).all()
        assert first.status == "ready" and first.key.endswith(".mp4") and first.size == 500
        assert second.status == "recording" and first.attempt_id == second.attempt_id


async def test_queue_and_spool(lk, proctored, monkeypatch, tmp_path):
    from sqlalchemy import select

    from app import proctoring, spool
    from app.deps import livekit
    from app.lk import WebhookEvent

    pupil, attempt, aid = map(str, (uuid4(), uuid4(), uuid4()))
    room = f"proctor-{aid}"
    proctored.assignments[aid] = {"teacher_id": str(uuid4()), "students": {pupil: attempt}}
    screens = {"TR_ok": (pupil, attempt)}

    async def snapshot(name, connected):
        return screens, {}

    async def has_screen(name, user, sid):
        return sid in screens

    monkeypatch.setattr(livekit, "recording_snapshot", snapshot)
    monkeypatch.setattr(livekit, "has_screen", has_screen)
    monkeypatch.setattr(proctoring, "_queue", {})
    for sid in ("TR_gone", "TR_ok", "TR_ok"):
        proctoring.enqueue(WebhookEvent("track_published", room, identity=pupil, track_sid=sid))
    await proctoring.start_next()
    assert not lk.egress
    await proctoring.start_next()
    assert not proctoring._queue and len(lk.egress) == 1
    key = lk.egress["EG_T1"] + ".mp4"
    name = key.rsplit("/", 1)[-1]
    monkeypatch.setattr(spool, "ROOT", tmp_path)
    local = tmp_path / name
    local.write_bytes(b"test")
    for _ in range(2):
        await webhook("egress_ended", room, egress_id="EG_T1", egress_status="EGRESS_COMPLETE",
                      file_name="/spool/ready/" + name, file_size=4, file_duration_s=7)
    sent = []

    async def upload(path, target, size):
        assert (path, target, size) == (local, key, 4)
        sent.append(target)
        if len(sent) == 1:
            raise TimeoutError

    monkeypatch.setattr(spool, "upload", upload)
    await spool.drain()
    assert local.exists()
    async with db.sessionmaker() as session:
        rec = await session.scalar(select(ProctorRecording))
        assert rec.ended_at and rec.status == "recording"
        assert rec.error.startswith("upload:") and rec.error.endswith(":1")
    await spool.drain()
    assert sent == [key] and local.exists()
    async with db.sessionmaker() as session, session.begin():
        await session.execute(update(ProctorRecording).values(error="upload:000000000001:1"))
    await spool.drain()
    await spool.drain()
    assert not local.exists() and sent == [key, key]
    async with db.sessionmaker() as session:
        rec = await session.scalar(select(ProctorRecording))
        assert rec.status == "ready" and rec.error is None


async def test_stalled_start_recovered(lk, proctored, monkeypatch):
    from sqlalchemy import select

    from app.deps import livekit
    from app.lk import WebhookEvent
    from app.proctoring import reconcile_recordings

    pupil, attempt, aid = map(str, (uuid4(), uuid4(), uuid4()))
    room = f"proctor-{aid}"
    proctored.assignments[aid] = {"teacher_id": str(uuid4()), "students": {pupil: attempt}}
    await webhook("track_published", room, identity=pupil, track_sid="TR_wait", track_source="SCREEN_SHARE")
    jobs = {"EG_T1": WebhookEvent("egress_updated", room, track_sid="TR_wait",
                                  egress_id="EG_T1", egress_status="EGRESS_STARTING")}

    async def inventory(prefix):
        return {room}

    async def snapshot(name, connected):
        return {"TR_wait": (pupil, attempt)}, jobs

    async def has_screen(*args):
        return True

    monkeypatch.setattr(livekit, "published_rooms", inventory)
    monkeypatch.setattr(livekit, "recording_snapshot", snapshot)
    monkeypatch.setattr(livekit, "has_screen", has_screen)
    await reconcile_recordings()
    assert not lk.stopped
    async with db.sessionmaker() as session, session.begin():
        rec = await session.scalar(select(ProctorRecording))
        assert rec.error.startswith("watch:EGRESS_STARTING:")
        rec.error = "watch:EGRESS_STARTING:1"
    await reconcile_recordings()
    assert lk.stopped == ["EG_T1"]
    jobs.clear()
    await reconcile_recordings()
    assert len(lk.egress) == 2
    await webhook("egress_ended", room, egress_id="EG_T1", egress_status="EGRESS_COMPLETE",
                  file_name=lk.egress["EG_T1"] + ".mp4", file_size=128, file_duration_s=7)
    async with db.sessionmaker() as session:
        rec = await session.scalar(select(ProctorRecording).where(ProctorRecording.egress_id == "EG_T1"))
        assert rec.status == "ready" and not rec.error


async def test_orphaned_egress_stop_times_out(lk, proctored, monkeypatch):
    from sqlalchemy import select

    from app.deps import livekit
    from app.lk import WebhookEvent
    from app.proctoring import reconcile_recordings

    pupil, attempt, aid = map(str, (uuid4(), uuid4(), uuid4()))
    room = f"proctor-{aid}"
    proctored.assignments[aid] = {"teacher_id": str(uuid4()), "students": {pupil: attempt}}
    await webhook("track_published", room, identity=pupil, track_sid="TR_old", track_source="SCREEN_SHARE")

    async def inventory(prefix):
        return set()

    async def snapshot(name, connected):
        assert not connected
        return {}, {"EG_T1": WebhookEvent("egress_updated", room, track_sid="TR_old",
                                           egress_id="EG_T1", egress_status="EGRESS_STARTING")}

    async def timeout(egress_id):
        lk.stopped.append(egress_id)
        raise TimeoutError

    monkeypatch.setattr(livekit, "published_rooms", inventory)
    monkeypatch.setattr(livekit, "recording_snapshot", snapshot)
    monkeypatch.setattr(livekit, "stop_recording", timeout)
    async with db.sessionmaker() as session, session.begin():
        await session.execute(update(ProctorRecording).values(error="watch:EGRESS_STARTING:1"))
    for status in ("recording", "recording", "failed", "failed"):
        await reconcile_recordings()
        async with db.sessionmaker() as session:
            rec = await session.scalar(select(ProctorRecording))
            assert rec.status == status
    assert lk.stopped == ["EG_T1"] * 3 and len(lk.egress) == 1


def test_upload_backoff_survives_restart():
    from app.spool import retry_marker

    marker = None
    now = 1798025000
    for attempt, delay in enumerate((10, 30, 120, 600, 1800), 1):
        marker = retry_marker(marker, now)
        assert marker == f"upload:{now + delay:012d}:{attempt}"
        now += delay
    assert retry_marker(marker, now) == "upload_failed"
    assert retry_marker("upload:1", now).endswith(":2")
