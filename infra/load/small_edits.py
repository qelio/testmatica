"""Из стрессового ролика I420 делаем ввод в трёх строках без смены всей таблицы."""
import sys

size = 1920 * 1080 * 3 // 2
with open(sys.argv[1], "rb") as stream:
    frames = [stream.read(size) for _ in range(32)]
if any(len(frame) != size for frame in frames):
    sys.exit("Требуются 32 кадра Full HD I420")
with open(sys.argv[2], "xb") as target:
    for i, frame in enumerate(frames):
        result = bytearray(frames[i // 16 * 16])
        for offset, width, scale in [(0, 1920, 1), (2073600, 960, 2), (2592000, 960, 2)]:
            for y in range(100 // scale, 172 // scale):
                start = offset + y * width + 700 // scale
                end = start + 320 // scale
                result[start:end] = frame[start:end]
        target.write(result)
