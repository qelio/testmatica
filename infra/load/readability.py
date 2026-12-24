"""Ошибка яркости на коде 12 px и адресе 14 px относительно сцен scenes.py."""
import json
import statistics
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from urllib.request import HTTPRedirectHandler, Request, build_opener

from PIL import Image, ImageChops, ImageStat


def crops(source, raw=False):
    cmd = ["ffmpeg", "-v", "error", "-threads", "2"]
    if raw:
        cmd += ["-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", "1920x1080"]
    cmd += ["-i", "pipe:0", "-vf", "crop=448:256:0:32,format=gray,settb=1/25,setpts=N", "-fps_mode", "passthrough",
            "-enc_time_base", "1:25", "-f", "rawvideo", "pipe:1"]
    with tempfile.NamedTemporaryFile() as temp:
        while chunk := source.read(1024 * 1024):
            if temp.tell() + len(chunk) > 1024 ** 3:
                sys.exit("Файл превышает лимит процессора видео")
            temp.write(chunk)
        temp.flush()
        cmd[cmd.index("pipe:0")] = temp.name
        # Урок даёт больше гигабайта сырых областей. Сравниваем кадры по одному.
        size = 448 * 256
        with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
            while data := proc.stdout.read(size):
                image = Image.frombytes("L", (448, 256), data)
                yield image.crop((90, 88, 305, 249)), image.crop((118, 14, 418, 31))
            if proc.wait():
                sys.exit("Не удалось декодировать запись")


def rms(image, reference):
    return ImageStat.Stat(ImageChops.difference(image, reference)).rms[0]


class LocalOnly(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


http = build_opener(LocalOnly)
auth = json.load(sys.stdin) if sys.argv[1] == "-" else json.loads(Path(sys.argv[1]).read_text())
aid = str(uuid.UUID(auth["assignment"]))
req = Request(f"http://localhost:8080/api/video/proctoring/{aid}/recordings",
              headers={"Authorization": "Bearer " + auth["teacher"]})
with http.open(req, timeout=15) as response:
    rows = json.load(response)
with Path(sys.argv[2]).open("rb") as scenes:
    refs = list(crops(scenes, raw=True))[::8]
print("№, кадров, медиана ошибки кода, адреса, число смен адреса")
for i, row in enumerate(rows, 1):
    if not row["url"].startswith("http://localhost:8333/"):
        sys.exit("Ожидалось локальное хранилище")
    with http.open(row["url"], timeout=30) as response:
        code_errors, url_errors, urls = [], [], []
        for code, url in crops(response):
            error, scene = min((rms(url, ref[1]), j) for j, ref in enumerate(refs))
            urls.append(scene)
            code_errors.append(rms(code, refs[scene][0]))
            url_errors.append(error)
    print(i, len(urls), round(statistics.median(code_errors), 2), round(statistics.median(url_errors), 2),
          sum(a != b for a, b in zip(urls, urls[1:])), flush=True)
