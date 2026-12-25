"""Декодирование экранной дорожки FFmpeg через PyAV. Все смещения в миллисекундах."""

from bisect import bisect_right
from datetime import datetime
from io import BytesIO
from time import monotonic

import av
from PIL import Image, ImageChops, ImageStat

SIGNALS = {"paste", "focus_lost", "focus_back", "tab_hidden", "tab_visible",
           "answer_submitted", "screen_start", "screen_gap", "task_enter", "task_leave"}


class Timeline:
    def __init__(self, data):
        self.origin = datetime.fromisoformat(data["started_at"])
        self.end = self.ms(data["submitted_at"])
        self.spans = [(self.ms(s["start"]), self.ms(s["end"]), s["task_id"]) for s in data["intervals"]]
        self.starts = [s[0] for s in self.spans]
        self.events = {}
        first_edits = set()
        last_saves = {e.get("task_id"): e for e in data["events"]
                      if e["kind"] == "answer_saved" and e.get("task_id") and not e.get("teacher")}
        for e in data["events"]:
            kind = e["kind"]
            if e.get("teacher"):
                continue
            edit = kind == "answer_delta" and (e.get("size") or 0) > 0
            first = edit and e.get("task_id") not in first_edits
            if edit:
                first_edits.add(e.get("task_id"))
            final = last_saves.get(e.get("task_id")) is e
            if final or kind in SIGNALS or first or (edit and e["size"] >= 80):
                # Сохраняем источник перед возвратом даже при ручном наборе и замене цифр без роста.
                shifts = (-6000, -3000, -1000, 0, 1000) if final else (-1000, 0, 1000)
                for shift in shifts:
                    bucket = (self.ms(e["at"]) + shift) // 500
                    self.events.setdefault(bucket, set()).add(kind)

    def ms(self, at):
        return round((datetime.fromisoformat(at) - self.origin).total_seconds() * 1000)

    def task(self, at):
        pos = bisect_right(self.starts, at) - 1
        if pos >= 0 and at < self.spans[pos][1]:
            return self.spans[pos][2]
        return None


def changed(before, current, elapsed):
    # Локальная перемена в строке адреса может почти не менять среднее по экрану.
    diff = ImageChops.difference(before, current)
    mean = ImageStat.Stat(diff).mean[0]
    bar = diff.crop((0, 0, 240, 16))
    top = bar.resize((30, 2)).getextrema()[1]
    # После уменьшения тонкий текст адреса занимает всего две строки.
    # Не усредняем их с фоном и игнорируем одиночное мигание курсора.
    # Короткая смена вкладки может закончиться до следующего планового кадра.
    if elapsed >= 500 and (mean >= 40 or sum(bar.histogram()[64:]) >= 48):
        return True
    if elapsed >= 1000 and sum(bar.histogram()[24:]) >= 18:
        return True
    # При наборе кода достаточно промежуточного состояния раз в 15 секунд.
    # Для смены окна или адреса сохраняем более частые снимки.
    if (elapsed >= 1000 and mean >= 12) or (elapsed >= 3000 and top >= 35):
        return True
    return elapsed >= 15000 and (mean >= 3 or top >= 10 or diff.resize((16, 9)).getextrema()[1] >= 16)


def screen_jpeg(image):
    # Цветные буквы на тёмном фоне теряют контраст при прореживании цвета.
    # На шумных обоях понижаем качество, чтобы уложиться в лимит media.
    for quality in (90, 82, 72, 55, 40):
        buf = BytesIO()
        image.save(buf, "JPEG", quality=quality, subsampling=0)
        if buf.tell() <= 2_000_000:
            return buf.getvalue()
    raise ValueError("Слишком большой JPEG")


def decoded_frames(container, stream):
    """После повреждения опорного кадра последующие дельты ненадёжны до нового ключевого кадра."""
    decoder = stream.codec_context
    decoder.options = {**decoder.options, "err_detect": "explode"}
    recovering = False
    for packet in container.demux(stream):
        if recovering and not packet.is_keyframe:
            continue
        try:
            frames = packet.decode()
        except av.error.InvalidDataError:
            frames = None
        if frames is None or packet.is_corrupt or any(frame.is_corrupt for frame in frames):
            decoder.flush_buffers()
            recovering = True
            yield None
            continue
        recovering = False
        yield from frames


def sample(file, source, timeline, stats, *, checkpoints=False):
    """Потоковая выборка. В памяти только текущий кадр и миниатюра последнего сохранённого."""
    head = file.read(12)
    file.seek(0)
    if head.startswith(b"\x1aE\xdf\xa3"):
        fmt = "matroska"
    elif head[4:8] == b"ftyp":
        fmt = "mov"
    else:
        raise ValueError("Неизвестный контейнер")
    start = timeline.ms(source["started_at"])
    last_bucket = last_task = previous = first = None
    last_saved = -60000
    stats.update(start_ms=start, sampled=0, decoded=0, gaps=[], damaged=[], format=fmt)
    with av.open(file, format=fmt, options={"protocol_whitelist": "file"}) as container:
        stream = container.streams.video[0]
        if stream.width * stream.height > 9_000_000:
            raise ValueError("Слишком большое разрешение")
        stream.thread_count = 1
        small = av.video.reformatter.VideoReformatter()
        full = av.video.reformatter.VideoReformatter()
        next_check = monotonic() + 5
        damaged = False
        for frame in decoded_frames(container, stream):
            # При длинном статичном видео даём воркеру проверить отмену и таймаут.
            if checkpoints and monotonic() >= next_check:
                yield None
                next_check = monotonic() + 5
            if frame is None:
                damaged = True
                continue
            if frame.width * frame.height > 9_000_000:
                raise ValueError("Слишком большое разрешение")
            if frame.pts is None:
                continue
            if first is None:
                # При повреждении начала не сдвигаем оставшуюся дорожку к нулю.
                first = frame.pts
                if damaged and stream.start_time is not None:
                    first = min(first, stream.start_time)
            offset = round((frame.pts - first) * frame.time_base * 1000)
            at = start + offset
            if damaged:
                stats["damaged"].append([stats.get("end_ms", start), at])
                last_task = previous = None
                damaged = False
            resumed = stats["decoded"] > 0 and at - stats["end_ms"] > 2000
            if resumed:
                stats["gaps"].append([stats["end_ms"], at])
            stats["decoded"] += 1
            stats["end_ms"] = at
            if at >= timeline.end:
                break
            if at < 0:
                continue
            task = timeline.task(at)
            if task is None:
                last_task = None
                continue
            if at // 500 == last_bucket and task == last_task:
                continue
            last_bucket = at // 500
            stats["sampled"] += 1
            signals = sorted(timeline.events.get(last_bucket, ()))
            plane = small.reformat(frame, width=240, height=135, format="gray", threads=1).planes[0]
            thumb = Image.frombytes("L", (240, 135), bytes(plane), "raw", "L", plane.line_size)
            # После паузы не отбрасываем первый кадр даже при похожем экране.
            if (previous is not None and not resumed and task == last_task and not signals and at - last_saved < 45000
                    and not changed(previous, thumb, at - last_saved)):
                continue
            previous, last_saved, last_task = thumb, at, task
            # Сохраняем детализацию Full HD, в том числе у вертикального монитора.
            scale = min(1, 1920 / max(frame.width, frame.height), 1080 / min(frame.width, frame.height))
            image = full.reformat(frame, width=max(1, round(frame.width * scale)),
                                  height=max(1, round(frame.height * scale)), format="rgb24", threads=1).to_image()
            yield task, dict(at_ms=at, offset_ms=offset, signals=signals,
                             width=image.width, height=image.height), screen_jpeg(image)
    if not stats["decoded"]:
        raise ValueError("Нет декодируемого видео")
    expected = min(timeline.end, start + source["duration_s"] * 1000)
    if damaged:
        stats["damaged"].append([stats["end_ms"], max(stats["end_ms"] + 1, expected)])
    stats["duration_mismatch"] = abs(stats["end_ms"] - expected) > 2500
