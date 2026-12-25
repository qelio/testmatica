"""Чтение архивной попытки без копирования в локальные базы и хранилище."""
import asyncio
import base64
import json
import sys
import tempfile
from hashlib import sha256
from uuid import UUID, uuid5

from .recognition import normalize

import httpx

from . import catalog, inference, verdicts, worker
from .config import settings
from .mac import bridge, emit
from .sampling import Timeline, sample


def request(message):
    emit(message)
    return json.loads(sys.stdin.readline())


def selection(frames, events, cached):
    """Плотно вокруг событий, до восьми секунд между обзорными снимками."""
    anchors = [e["at"] for e in events]
    keep = {0, len(frames)-1}
    for at in anchors:
        for shift in (-6000, -3000, -1000, 0, 1000):
            if not frames:
                break
            target = at + shift
            i = min(range(len(frames)), key=lambda j: abs(frames[j]["at_ms"] - target))
            if abs(frames[i]["at_ms"] - target) <= 1500:
                keep.add(i)
    for i, f in enumerate(frames):
        if f["media_id"] in cached:
            keep.add(i)
        if i and (f["recording_id"] != frames[i-1]["recording_id"] or
                  f["at_ms"] - frames[i-1]["at_ms"] >= 4000):
            keep.update((i-1, i))
    chosen = []
    for i, f in enumerate(frames):
        if i in keep or frames[min(i+1, len(frames)-1)]["at_ms"] - chosen[-1]["at_ms"] > 8000:
            chosen.append(f)
    return chosen


async def main():
    settings.proctoring_vllm_url = "http://local.invalid/v1"
    package = request({"load": True})
    data = package["data"]
    timeline = Timeline(data)
    parts, images, groups = [], {}, {}
    total = 0
    for rid, source in package["sources"].items():
        if not source["url"].startswith("https://"):
            raise ValueError("Требуется HTTPS")
        stats = {}
        with tempfile.TemporaryFile() as tmp:
            await worker.download(source, tmp)
            for tid, meta, jpeg in sample(tmp, source, timeline, stats):
                if tid in package["done"]:
                    continue
                total += len(jpeg)
                if total > 256 * 1024**2 or len(images) >= 1500:
                    raise ValueError("Лимит кадров")
                key = str(uuid5(UUID(rid), str(meta["offset_ms"])))
                images[key] = jpeg
                groups.setdefault(tid, []).append(dict(**meta, media_id=key, recording_id=rid))
        parts.append(stats)
    manifest = dict(parts=parts, expires_at=package["expires"])
    raw_counts = {k: len(v) for k, v in groups.items()}
    for tid, frames in groups.items():
        events = [dict(at=timeline.ms(e["at"])) for e in data["events"]
                  if e["kind"] in ("paste","tab_hidden","tab_visible","focus_lost","focus_back",
                                   "answer_saved","screen_gap","screen_start")
                  and (e.get("task_id") or timeline.task(timeline.ms(e["at"]))) == tid]
        groups[tid] = selection(sorted(frames, key=lambda f:f["at_ms"]), events,
                                {key[:36] for key in package["cache"]})
    request(dict(prepared=sum(map(len,groups.values()))))

    async def frame(path):
        return {"jpeg": base64.b64encode(images[path.split("/")[-1]]).decode()}

    async with httpx.AsyncClient(transport=httpx.MockTransport(bridge)) as client:
        # Первые результаты доступны ещё до разбора длинных заданий.
        for tid, task in sorted(data["tasks"].items(), key=lambda pair: len(groups.get(pair[0], [])) or 10000):
            if tid in package["done"]:
                continue
            frames = sorted(groups.get(tid, []), key=lambda f: f["at_ms"])
            number = task["number"]
            group = dict(frames=frames, number=number, duration_ms=data["duration_ms"][tid])
            ctx = verdicts.context(data, tid, group, catalog.instruction(number))
            results = []
            for f in frames:
                fid = f["media_id"]
                f["digest"] = sha256(images[fid]).hexdigest()
                cache_key = fid + f["digest"]
                saved = package["cache"].get(cache_key)
                if saved:
                    result = inference.Verdict.model_validate(saved)
                else:
                    try:
                        result = await inference.infer(client, None, ctx, [f], False, get_frame=frame)
                    except (ValueError, KeyError, TypeError, IndexError):
                        result = inference.Verdict(risk="insufficient", explanation="Нечитаемый кадр",
                            observations=[inference.Observation(frame_id=fid, at_ms=f["at_ms"],
                                application="", category="unreadable", action="none", activity="other",
                                description="Ошибка распознавания")])
                    # В контрольной точке только категории и разрешённые названия, без свободного текста модели.
                    safe = result.model_copy(update=dict(explanation="Кадр",
                        observations=[normalize(o).model_copy(update=dict(external_digits=""))
                                      for o in result.observations]))
                    request(dict(checkpoint=cache_key, value=safe.model_dump()))
                results.append(result)
            risk, d = verdicts.summarize(ctx, group, manifest, results, False)
            if raw_counts.get(tid, 0)>len(frames):
                d["limitations"].append(f"Выборка · показано модели {len(frames)} из {raw_counts[tid]} кадров. Короткие эпизоды могли быть пропущены.")
            # У архивного сервера нет сверки числа. Не выдаём предположение за совпадение.
            request(dict(task=tid, result=dict(number=number, risk=risk, frames=len(frames),
                readable=d["readable"], duration=d["duration_ms"], apps=d["applications"],
                explanation=d["explanation"], limits=d["limitations"],
                points=[dict(ms=f["at_ms"], app=f["observation"]["application"],
                             text=f["observation"]["description"]) for f in d["evidence"]])))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:
        import traceback
        location = traceback.extract_tb(exc.__traceback__)[-1]
        emit({"error": f"{type(exc).__name__} · {location.name}:{location.lineno}"})
        sys.exit(1)
