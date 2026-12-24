"""Локальный прогон 16 синтетических учеников. См. docs/ai-proctoring/load-test.md."""
import argparse
import asyncio
import json
import logging
import math
import sys
import time
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import aiohttp
from livekit import rtc

logging.disable(logging.CRITICAL)
clock = time.monotonic
samples = defaultdict(list)
attempts = set()
errors = Counter()
captured = Counter()
sessions = {}


async def access_token(key, rejected=None):
    # У каждого клиента своя сессия. Общая банка cookie смешала бы аккаунты класса.
    session = sessions[key]
    async with session["lock"]:
        # Срок токена продолжает идти и во время сна компьютера.
        if session.get("refresh") and (time.time() >= session["renew"] or session["access"] == rejected):
            start = clock()
            async with client.post("http://localhost:8080/api/identity/auth/refresh",
                                   cookies={"tm_refresh": session["refresh"]}, allow_redirects=False) as response:
                if response.status != 200 or "tm_refresh" not in response.cookies:
                    raise RuntimeError("refresh", response.status)
                session["access"] = (await response.json())["access_token"]
                session["refresh"] = response.cookies["tm_refresh"].value
                session["renew"] = time.time() + 600
                samples["refresh"].append(round(1000 * (clock() - start)))
        return session["access"]


async def request(token, method, path, body=None):
    # Ошибку учитываем даже после удачного повтора. Сдачу повторять нельзя.
    for retry in range(3):
        try:
            return await send(token, method, path, body)
        except (aiohttp.ClientError, TimeoutError) as exc:
            if retry == 2 or not (method in ("GET", "PUT") or path.endswith("/activity")):
                raise
            errors[type(exc).__name__] += 1
            await asyncio.sleep(retry + 1)


async def send(token, method, path, body=None, *, renewed=False):
    key = token
    token = await access_token(key)
    begin = clock()
    name = path.split("/")[-1] if method != "PUT" else "answer"
    if path == assignment:
        name = "monitor"
    async with client.request(method, "http://localhost:8080/api/" + path,
                              headers={"Authorization": "Bearer " + token},
                              json=body, allow_redirects=False) as response:
        samples[name].append(round(1000 * (clock() - begin)))
        if response.status == 401 and method == "GET" and not renewed and sessions[key].get("refresh"):
            response.release()
            await access_token(key, rejected=token)
            return await send(key, method, path, body, renewed=True)
        if not 200 <= response.status < 300:
            if method == "PUT" and response.status == 409:
                data = await response.json(content_type=None)
                if data.get("error", {}).get("code") == "screen_required":
                    errors["screen_required"] += 1
                    return None
            raise RuntimeError(name, response.status)
        return await response.json(content_type=None)


async def background(i, user):
    # Отдельные потоки чтения, те же тестовые аккаунты. Смещаем запросы во времени.
    await asyncio.sleep(i / 8)
    while clock() < finish:
        await request(user["token"], "GET", "identity/me")
        await request(user["token"], "GET", "assessment/assignments?role=student&limit=20")
        await asyncio.sleep(2)


async def broadcast(source, index, track, tid):
    start = clock()
    tick = 0
    while True:
        source.capture_frame(frames[(index + tick // 2) % len(frames)])
        captured[index] += 1
        if args.trace:
            for stat in await track.get_stats():
                if stat.HasField("outbound_rtp"):
                    out = stat.outbound_rtp.outbound
                    trace.write(f"{tid},{time.time():.3f},{captured[index]},{out.frames_encoded},{out.frames_sent}\n")
        tick = max(tick + 1, math.ceil((clock() - start) * 4))
        await asyncio.sleep(max(0, start + tick / 4 - clock()))


async def student(i, user):
    if not args.simultaneous:
        await asyncio.sleep(i + i / 16 + (i // 4) * args.wave_pause)
    token = user["token"]
    result = await request(token, "POST", assignment + "/start",
                           dict(consent=True, ai_consent_id=user["consent_id"]))
    tid = result["id"]
    tasks = [row["task"]["id"] for row in result["tasks"]]
    base = "assessment/attempts/" + tid
    async def publish():
        join = await request(token, "POST", video + "/join")
        room = rtc.Room()
        try:
            await room.connect("ws://localhost:7880", join["token"], rtc.RoomOptions(auto_subscribe=False))
            source = rtc.VideoSource(1920, 1080)
            track = rtc.LocalVideoTrack.create_video_track("screen", source)
            await room.local_participant.publish_track(track, rtc.TrackPublishOptions(
                source=rtc.TrackSource.SOURCE_SCREENSHARE, simulcast=False, degradation_preference=2,
                video_encoding=rtc.VideoEncoding(max_framerate=4, max_bitrate=1200000),
                video_codec=codec))
            return room, track, asyncio.create_task(broadcast(source, i, track, tid))
        except BaseException:
            await room.disconnect()
            raise

    room, track, feed = await publish()
    resumed = False
    try:
        sid = str(uuid.uuid4())
        start = clock()
        seq = 0
        task = None
        # Как и ProctorGuard, дожидаемся подтверждения перед первым ответом.
        while not (await request(token, "GET", base + "/status"))["screen_ok"]:
            if clock() - start > 90:
                raise RuntimeError("screen_timeout")
            await asyncio.sleep(1)
        if duration > 90 or args.simultaneous:
            print("Подтверждён показ", i + 1, round(clock() - start, 2), flush=True)
        start = clock()
        seconds = max(duration, math.ceil(finish - start)) if duration > 90 or args.simultaneous else duration
        pending = {}
        confirmed = True
        for tick in range(seconds):
            await asyncio.sleep(max(0, start + tick - clock()))
            if args.reconnect and not resumed and clock() >= begin + 90:
                feed.cancel()
                await asyncio.gather(feed, return_exceptions=True)
                await room.disconnect()
                await asyncio.sleep(max(0, begin + 98 - clock()))
                if (await request(token, "GET", base + "/status"))["screen_ok"]:
                    errors["stale_screen"] += 1
                room, track, feed = await publish()
                while not (await request(token, "GET", base + "/status"))["screen_ok"]:
                    if clock() - begin > 155:
                        raise RuntimeError("reconnect_timeout")
                    await asyncio.sleep(1)
                resumed = True
                print("Возврат", i + 1, round(clock() - begin - 98, 2), flush=True)
                # Не воспроизводим задним числом активность за время обрыва.
            if args.reconnect and start + tick < clock() - 1:
                continue
            if tick % 4 == 0:
                state = await request(token, "GET", base + "/status")
                confirmed = state["screen_ok"]
                if tick >= 8 and not confirmed:
                    errors["screen"] += 1
            if not confirmed:
                continue
            if tick % 5 == 3:
                seq += 1
                current = tasks[min(len(tasks) - 1, tick * len(tasks) // duration)] if duration > 90 else tasks[0]
                kind = "task_enter" if current != task else "heartbeat"
                task = current
                event = dict(task_id=task, kind=kind,
                             elapsed_ms=int((clock() - start) * 1000), sequence=seq,
                             client_at=datetime.now(timezone.utc).isoformat())
                ack = await request(token, "POST", base + "/activity", dict(session_id=sid, events=[event]))
                if not ack["enabled"]:
                    errors["disabled"] += 1
            if tick % 90 in (14, 42, 70):
                pending[task] = str(tick)
            for tid_to_save, answer in list(pending.items()):
                result = await request(token, "PUT", base + "/answers/" + tid_to_save,
                                       dict(answer={"text": answer}, file_ids=[], teacher_version=0))
                if result is None:
                    confirmed = False
                    break
                del pending[tid_to_save]
        if pending:
            errors["unsaved"] += len(pending)
        # Длинный прогон заканчивается общей сдачей при продолжающейся трансляции.
        if duration > 90 or args.simultaneous:
            await asyncio.sleep(max(0, finish - clock()))
        print("Отправлено событий", i + 1, seq, flush=True)
        for report in await track.get_stats():
            if report.HasField("outbound_rtp"):
                out = report.outbound_rtp.outbound
                print("Источник", i + 1, captured[i], out.frames_encoded, out.frames_sent,
                      dict(out.quality_limitation_durations), flush=True)
        await request(token, "POST", base + "/submit")
        attempts.add(tid)
    finally:
        if feed:
            feed.cancel()
            await asyncio.gather(feed, return_exceptions=True)
        await room.disconnect()


async def teacher():
    tick = 0
    while clock() < finish:
        await request(auth["teacher"], "GET", assignment)
        if tick % 3 == 0:
            rows = (await request(auth["teacher"], "GET", video + "/quality"))["rows"]
            counts = Counter(r["recording"] + "/" + r["telemetry"] for r in rows)
            print(round(clock() - begin), dict(counts), flush=True)
            reconnecting = args.reconnect and 89 <= clock() - begin < 155
            steady = begin + ramp + 15 <= clock() < finish - (3 if duration > 90 else 23)
            if steady and not reconnecting and counts["active/ok"] != 16:
                errors["quality"] += 1
        tick += 1
        await asyncio.sleep(2)


async def main():
    global client, begin, finish, ramp
    begin = clock()
    ramp = 45 if args.simultaneous else 20 + args.wave_pause * 3
    finish = begin + duration + ramp
    async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar(), timeout=aiohttp.ClientTimeout(total=12)) as client:
        jobs = [student(i, u) for i, u in enumerate(auth["users"])]
        if args.background:
            jobs.extend(background(i, u) for i, u in enumerate(auth["users"]))
        results = await asyncio.gather(*jobs, teacher(), return_exceptions=True)
        for e in results:
            if isinstance(e, Exception):
                errors[str(e.args if isinstance(e, (RuntimeError, KeyError)) else type(e).__name__)] += 1
        expected = 32 if args.reconnect else 16
        rows = []
        print("Сдано до проверки загрузок", len(attempts), flush=True)
        for _ in range(180):
            try:
                rows = await request(auth["teacher"], "GET", video + "/recordings")
            except (RuntimeError, aiohttp.ClientError, TimeoutError) as exc:
                errors[f"recordings:{type(exc).__name__}"] += 1
                break
            if len(rows) >= expected and all(r["status"] != "recording" for r in rows):
                break
            await asyncio.sleep(5)
        print("Сдано", len(attempts), "Записи", Counter(r["status"] for r in rows))
        print("Запросы, p50/p95/max, мс")
        for key, values in samples.items():
            values.sort()
            print(key, len(values), values[(len(values)-1)//2], values[math.ceil(.95*len(values))-1], values[-1])
        print("Ошибки", dict(errors))
        if (errors or len(attempts) != 16 or len(rows) != expected
                or any(r["status"] != "ready" for r in rows)
                or Counter(r["attempt_id"] for r in rows) != Counter({a: expected // 16 for a in attempts})):
            sys.exit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("session", help="Файл сеанса или - для чтения из стандартного ввода")
    parser.add_argument("scenes", type=Path)
    parser.add_argument("codec", choices=["h264", "vp8"], nargs="?", default="h264")
    parser.add_argument("--wave-pause", type=int, choices=range(31), default=0, help="Дополнительная пауза после каждой четвёрки, с")
    parser.add_argument("--simultaneous", action="store_true", help="Одновременный вход всех 16 учеников")
    parser.add_argument("--reconnect", action="store_true", help="Отключить и заново подключить 16 экранов")
    parser.add_argument("--background", action="store_true", help="Добавить 16 потоков чтения профиля и назначений")
    parser.add_argument("--trace", type=Path, help="Счётчики отправителя на каждом такте захвата")
    parser.add_argument("--seconds", type=int, default=90)
    args = parser.parse_args()
    duration = args.seconds
    if args.reconnect and (duration < 180 or not args.simultaneous):
        parser.error("Для переподключения нужны --simultaneous и минимум 180 секунд")
    if args.trace:
        trace = args.trace.open("x", buffering=1)
    if not 90 <= duration <= 2700:
        parser.error("Допустимая длительность от 90 до 2700 секунд")
    codec = rtc.VideoCodec.VP8 if args.codec == "vp8" else rtc.VideoCodec.H264
    auth = json.load(sys.stdin) if args.session == "-" else json.loads(Path(args.session).read_text())
    for user in [*auth["users"], {"token": auth["teacher"], "refresh": auth.get("teacher_refresh")}]:
        if duration >= 600 and not user.get("refresh"):
            parser.error("Длинный прогон требует отдельных сессий с обновлением")
        sessions[user["token"]] = dict(lock=asyncio.Lock(), access=user["token"], refresh=user.get("refresh"), renew=time.time() + 600)
    if len({u["token"] for u in auth["users"]}) != 16 or len(auth["users"]) != 16:
        sys.exit("Нужны 16 разных тестовых аккаунтов")
    aid = str(uuid.UUID(auth["assignment"]))
    assignment = "assessment/assignments/" + aid
    video = "video/proctoring/" + aid
    with args.scenes.open("rb") as stream:
        frames = [rtc.VideoFrame(1920, 1080, rtc.VideoBufferType.I420,
                                 stream.read(1920 * 1080 * 3 // 2)) for _ in range(32)]
    asyncio.run(main())
