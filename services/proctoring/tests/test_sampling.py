from datetime import UTC, datetime, timedelta
from io import BytesIO

import av
import pytest
from PIL import Image, ImageDraw

from app.sampling import Timeline, changed, sample, screen_jpeg


def stamp(seconds):
    return (datetime(2026, 1, 1, tzinfo=UTC) + timedelta(seconds=seconds)).isoformat()


def video(fmt, codec, seconds=12, size=(320, 180), skip=()):
    file = BytesIO()
    with av.open(file, "w", format=fmt) as container:
        stream = container.add_stream(codec, rate=2)
        stream.width, stream.height = size
        stream.pix_fmt = "yuv420p"
        stream.thread_count = 1
        for i in range(2 * seconds):
            if i in skip:
                continue
            frame = av.VideoFrame.from_image(Image.new("RGB", size, "white"))
            frame.pts = i
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    file.seek(0)
    return file


@pytest.mark.parametrize("fmt,codec", [("webm", "libvpx"), ("mp4", "libx264")])
async def test_events_gaps_and_offsets(fmt, codec):
    t = Timeline(dict(started_at=stamp(0), submitted_at=stamp(10), intervals=[
        dict(start=stamp(0), end=stamp(5), task_id="a"),
        dict(start=stamp(6), end=stamp(8), task_id="b"),
        dict(start=stamp(8), end=stamp(10), task_id="a")],
        events=[dict(kind="paste", at=stamp(2)), dict(kind="tab_hidden", at=stamp(5))]))
    stats = {}
    frames = list(sample(video(fmt, codec), dict(started_at=stamp(-1), duration_s=12), t, stats))
    assert [(task, f["at_ms"]) for task, f, _ in frames] == [
        ("a", 0), ("a", 1000), ("a", 2000), ("a", 3000), ("a", 4000), ("b", 6000), ("a", 8000)]
    for _, f, jpeg in frames:
        assert f["offset_ms"] == f["at_ms"] + 1000
        assert Image.open(BytesIO(jpeg)).format == "JPEG"
    assert stats["sampled"] == 18
    assert not stats["duration_mismatch"]


async def test_address_bar_and_static_control():
    white = Image.new("L", (240, 135), "white")
    tab = white.copy()
    ImageDraw.Draw(tab).rectangle((10, 4, 35, 7), fill=0)
    assert changed(white, tab, 500)
    assert changed(white, tab, 3100)
    thin = white.copy()
    ImageDraw.Draw(thin).line((14, 6, 40, 6), fill=218)
    assert changed(white, thin, 3100)
    assert not changed(white, thin, 900)
    assert changed(white, thin, 1000)
    cursor = white.copy()
    ImageDraw.Draw(cursor).rectangle((20, 6, 22, 8), fill=0)
    assert not changed(white, cursor, 3100)
    assert changed(white, Image.new("L", white.size), 1100)
    assert not changed(white, white, 12000)
    t = Timeline(dict(started_at=stamp(0), submitted_at=stamp(90), intervals=[
        dict(start=stamp(0), end=stamp(90), task_id="a")], events=[]))
    stats = {}
    frames = list(sample(video("webm", "libvpx", 48), dict(started_at=stamp(0), duration_s=65), t, stats))
    assert [f["at_ms"] for _, f, _ in frames] == [0, 45000]
    assert stats["duration_mismatch"]
    with pytest.raises(ValueError):
        list(sample(BytesIO(b"invalid"), {}, t, {}))


async def test_fragments_and_missing_object(monkeypatch):
    from uuid import uuid4

    import httpx

    from app import worker

    data = dict(started_at=stamp(0), submitted_at=stamp(14), tasks={"a": {"number": 17}},
                intervals=[dict(start=stamp(0), end=stamp(14), task_id="a")], events=[], duration_ms={"a": 14000})
    item = dict(recordings=["late", "missing", "early"], expires_at=stamp(70), student_id=str(uuid4()))

    async def verify(context):
        pass

    async def timeline(*args, **kwargs):
        return data

    async def source(path, **kwargs):
        return dict(started_at=stamp(10 if "late" in path else 0), size=1, duration_s=4, missing="missing" in path)

    async def download(src, f):
        if src["missing"]:
            httpx.Response(404, request=httpx.Request("GET", "http://test")).raise_for_status()
        f.write(video("webm", "libvpx", 4).read())
        f.seek(0)

    async def upload(path, **kwargs):
        return {"media_id": str(uuid4())}

    monkeypatch.setattr(worker, "verify", verify)
    monkeypatch.setattr(worker.assessment, "get", timeline)
    monkeypatch.setattr(worker.video, "post", source)
    monkeypatch.setattr(worker, "download", download)
    monkeypatch.setattr(worker.media, "post", upload)
    result = await worker.process(uuid4(), uuid4(), dict(item=item, teacher=uuid4(), assignment=uuid4(), rules={"17": 3}))
    assert result["missing_recordings"] == ["missing"]
    assert result["gaps"] == [[3500, 10000], [13500, 14000]]
    assert result["tasks"]["a"]["rule_version"] == 3
    assert [f["recording_id"] for f in result["tasks"]["a"]["frames"]] == ["early", "late"]


async def test_first_short_answer_and_large_growth_without_embedded_editor():
    t = Timeline(dict(started_at=stamp(0), submitted_at=stamp(40), intervals=[], events=[
        dict(at=stamp(s), task_id="a", kind=k, size=n) for s, k, n in [
            (2, "code_delta", 250), (6, "answer_delta", 2), (10, "answer_delta", 1),
            (15, "answer_delta", 90), (20, "answer_delta", -90)]]))
    assert set(t.events) == {10, 12, 14, 28, 30, 32}


@pytest.mark.parametrize("source_size, expected", [
    ((1920, 1080), (1920, 1080)), ((1366, 768), (1366, 768)), ((1024, 768), (1024, 768)),
    ((2560, 1440), (1920, 1080)), ((1440, 2560), (1080, 1920)), ((640, 360), (640, 360)),
])
async def test_screen_detail(source_size, expected):
    timeline = Timeline(dict(started_at=stamp(0), submitted_at=stamp(1), intervals=[
        dict(start=stamp(0), end=stamp(1), task_id="a")], events=[]))
    clip = video("webm", "libvpx", seconds=1, size=source_size)
    [(_, meta, jpeg)] = list(sample(clip, dict(started_at=stamp(0), duration_s=1), timeline, {}))
    assert (meta["width"], meta["height"]) == Image.open(BytesIO(jpeg)).size == expected
    assert len(jpeg) <= 2_000_000


def test_jpeg_media_limit_for_noisy_desktop():
    from random import Random

    size = (1920, 1080)
    image = Image.frombytes("RGB", size, Random(42).randbytes(3 * size[0] * size[1]))
    jpeg = screen_jpeg(image)
    assert len(jpeg) <= 2_000_000
    assert Image.open(BytesIO(jpeg)).size == size

async def test_resume_preserves_first_frame_after_pause():
    timeline = Timeline(dict(started_at=stamp(0), submitted_at=stamp(8), intervals=[
        dict(start=stamp(0), end=stamp(8), task_id="a")], events=[]))
    stats = {}
    clip = video("webm", "libvpx", 8, skip=range(3, 7))
    frames = list(sample(clip, dict(started_at=stamp(0), duration_s=8), timeline, stats))
    assert stats["gaps"] == [[1000, 3500]]
    assert [f["at_ms"] for _, f, _ in frames] == [0, 3500]


def test_corrupt_packets_skipped_until_keyframe():
    from types import SimpleNamespace
    from app.sampling import decoded_frames

    decoded, flushed = [], []

    def packet(number, key=False):
        def decode():
            decoded.append(number)
            if number == 2:
                raise av.error.InvalidDataError(1, "Повреждение")
            return [SimpleNamespace(is_corrupt=number == 5, number=number)]
        return SimpleNamespace(decode=decode, is_keyframe=key, is_corrupt=False)

    packets = [packet(i, i in (1, 4, 7)) for i in range(1, 8)]
    decoder = SimpleNamespace(options={}, flush_buffers=lambda: flushed.append(1))
    container = SimpleNamespace(demux=lambda _: iter(packets))
    stream = SimpleNamespace(codec_context=decoder)
    result = [frame.number if frame else None for frame in decoded_frames(container, stream)]
    assert result == [1, None, 4, None, 7]
    assert decoded == [1, 2, 4, 5, 7] and len(flushed) == 2
    assert decoder.options["err_detect"] == "explode"


@pytest.mark.parametrize("broken_range,expected,damage", [
    ((2, 3), [0, 2000], [[500, 2000]]),
    ((0, 1), [1000], [[0, 1000]]),
    ((6, 7), [0], [[2500, 4000]]),
])
def test_recovery_keeps_first_readable_frame(monkeypatch, broken_range, expected, damage):
    from app import sampling

    original = sampling.decoded_frames

    def broken(container, stream):
        for i, frame in enumerate(original(container, stream)):
            yield None if i in broken_range else frame

    monkeypatch.setattr(sampling, "decoded_frames", broken)
    timeline = Timeline(dict(started_at=stamp(0), submitted_at=stamp(4), events=[],
                             intervals=[dict(start=stamp(0), end=stamp(4), task_id="a")]))
    stats = {}
    frames = list(sample(video("mp4", "libx264", seconds=4), dict(started_at=stamp(0), duration_s=4), timeline, stats))
    assert stats["damaged"] == damage
    assert [meta["at_ms"] for _, meta, _ in frames] == expected
