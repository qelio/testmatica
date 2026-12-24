"""Проверка локальных файлов Egress и принятых пакетов после screens.py."""
import argparse
import csv
from collections import Counter, defaultdict
from datetime import datetime
import json
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from urllib.request import HTTPRedirectHandler, Request, build_opener


class LocalOnly(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("session")
parser.add_argument("--seconds", type=int, default=90)
parser.add_argument("--reconnect", action="store_true", help="Проверить два фрагмента на каждую попытку")
parser.add_argument("--trace", type=Path, help="Сопоставить паузы со счётчиками отправителя")
args = parser.parse_args()
trace = defaultdict(list)
if args.trace:
    with args.trace.open() as stream:
        for tid, at, captures, encoded, sent in csv.reader(stream):
            trace[tid].append((float(at), int(captures), int(encoded), int(sent)))
if not 90 <= args.seconds <= 2700:
    parser.error("Допустимая длительность от 90 до 2700 секунд")
auth = json.load(sys.stdin) if args.session == "-" else json.loads(Path(args.session).read_text())
aid = str(uuid.UUID(auth["assignment"]))
http = build_opener(LocalOnly)
req = Request(f"http://localhost:8080/api/video/proctoring/{aid}/recordings",
              headers={"Authorization": "Bearer " + auth["teacher"]})
with http.open(req, timeout=15) as response:
    rows = json.load(response)
ids = {r["attempt_id"] for r in rows if r["status"] == "ready"}
fragments = 2 if args.reconnect else 1
passed = (len(ids) == 16 and None not in ids
          and Counter(row["attempt_id"] for row in rows) == Counter({tid: fragments for tid in ids})
          and all(row["status"] == "ready" for row in rows))
intervals = defaultdict(list)
if not passed:
    print("Неполный комплект, готовых попыток", len(ids), "всего фрагментов", len(rows))

query = f"""
SELECT a.id, count(e.id), count(distinct e.sequence), min(e.sequence), max(e.sequence), count(distinct e.task_id), a.status
FROM attempts a LEFT JOIN attempt_activity_events e ON a.id=e.attempt_id AND e.session_id IS NOT NULL
WHERE a.assignment_id='{aid}' GROUP BY a.id
"""
data = subprocess.check_output(["docker", "compose", "exec", "-T", "postgres", "psql",
                                "-U", "assessment", "-d", "assessment", "-Atc", query], text=True)
received = dict(line.split("|", 1) for line in data.splitlines())
print("События", len(received), set(received.values()))
passed &= set(received) == ids
total = 0
for summary in received.values():
    count, distinct, first, last, tasks, status = summary.split("|")
    total += int(count)
    passed &= (status == "submitted" and count == distinct == last and first == "1"
               and int(count) >= (args.seconds - (55 if args.reconnect else 0)) // 5 and int(tasks) > 0)
print("Всего событий", total)
limit = 1024 ** 3
print("№, байты, ширина, высота, кадров, интервал в секундах, максимальная пауза")
for i, row in enumerate(rows, 1):
    if row["status"] != "ready":
        continue
    if not row["url"].startswith("http://localhost:8333/"):
        sys.exit("Ожидалось локальное хранилище")
    cmd = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
           "frame=width,height,best_effort_timestamp_time", "-of", "json", "pipe:0"]
    # MP4 с индексом в конце требует перемотки входного файла.
    with tempfile.NamedTemporaryFile() as temp:
        with http.open(row["url"], timeout=45) as response:
            while chunk := response.read(1024 * 1024):
                if temp.tell() + len(chunk) > limit:
                    sys.exit("Файл превышает лимит процессора видео")
                temp.write(chunk)
            size = temp.tell()
            if size != int(response.headers.get("Content-Length", size)):
                sys.exit("Неполная загрузка записи")
        temp.flush()
        cmd[-1] = temp.name
        result = subprocess.run(cmd, capture_output=True, check=True, timeout=300)
    if result.stderr:
        print("Ошибка декодирования фрагмента", i, result.stderr.decode(errors="replace").splitlines()[0][:200])
    frames = json.loads(result.stdout)["frames"]
    times = [float(f["best_effort_timestamp_time"]) for f in frames]
    if len(times) < 2:
        print(i, "Недостаточно кадров")
        passed = False
        continue
    pauses = [(a, b-a) for a, b in zip(times, times[1:]) if b-a > 2]
    origin = datetime.fromisoformat(row["started_at"]).timestamp()
    tid = row["attempt_id"]
    intervals[tid].append((origin, origin + times[-1] - times[0]))
    if args.trace and not trace[tid]:
        passed = False
    if pauses:
        print("Паузы свыше 2 с", i, len(pauses), "начало и длина, с",
              [(round(a, 3), round(delta, 3)) for a, delta in pauses[:10]])
        for a, length in pauses[:10]:
            points = [p for p in trace[tid] if origin + a <= p[0] <= origin + a + length]
            if len(points) > 1:
                print("Внутри интервала, с, захвачено, закодировано, отправлено",
                      round(points[-1][0] - points[0][0], 2),
                      *(points[-1][k] - points[0][k] for k in (1, 2, 3)))
    gap = max(b-a for a, b in zip(times, times[1:]))
    duration = times[-1] - times[0]
    print(i, size, frames[0]["width"], frames[0]["height"], len(times), round(duration, 2), round(gap, 2))
    if (result.stderr or duration < (35 if args.reconnect else args.seconds - 10) or gap > 2
            or any((f["width"], f["height"]) != (1920, 1080) for f in frames)):
        passed = False
if args.reconnect:
    breaks = []
    for tid in ids:
        parts = sorted(intervals[tid])
        if len(parts) != 2:
            passed = False
            continue
        pause = parts[1][0] - parts[0][1]
        breaks.append(pause)
        passed &= 5 <= pause <= 60 and sum(b-a for a, b in parts) >= args.seconds - 55
    print("Перерыв между фрагментами, с", sorted(round(b, 2) for b in breaks))
sys.exit(0 if passed else 1)
