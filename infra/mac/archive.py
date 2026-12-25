"""Разовый импорт архива владельца. Ссылки на объекты и пиксели на диск не сохраняются."""
import html
import json
from pathlib import Path
import subprocess
import time
from uuid import UUID

from runner import STORE, WorkerUnavailable, exchange, ollama, read, require_worker, write

FILE = STORE / "archive.json"
REPORT = STORE / "10M.html"


def query(assignment, attempt=None, sources=False):
    code = Path(__file__).with_name("archive_read.py").read_text()
    args = (str(UUID(assignment)), str(UUID(attempt)) if attempt else None, bool(sources))
    code += f"\nprint(json.dumps(asyncio.run(query(*{args!r}))))\n"
    address = Path(__file__).with_name("server")
    host = address.read_text().strip() if address.is_file() else "testmatica.ru"
    command = ["/usr/bin/ssh", "-i", str(Path.home()/".ssh/testmatica"), "-o", "BatchMode=yes",
               "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=12", "-o", "HostKeyAlias=testmatica.ru", "deploy@"+host,
               "cd /opt/testmatica && docker compose -f compose.prod.yaml exec -T proctoring python -"]
    for delay in (0, 3, 10):
        time.sleep(delay)
        try:
            return json.loads(subprocess.check_output(command, input=code.encode(), timeout=55, stderr=subprocess.DEVNULL))
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            if delay == 10:
                raise


def archive_list():
    job = read(FILE)
    if not job:
        return []
    if time.time() >= job["expires"]:
        REPORT.unlink(missing_ok=True)
        FILE.unlink(missing_ok=True)
        return []
    attempts = job["attempts"]
    details = []
    for item in attempts:
        tasks = list(item.get("tasks", {}).values())
        details.append(dict(seconds=item["seconds"], parts=len(item["parts"]), tasks=len(tasks),
                            frames=max(len(item.get("cache", {})),sum(t["frames"] for t in tasks)),
                            total=item.get("total"), done=bool(item.get("done"))))
    return [dict(id="archive", title=job["title"], step=job.get("step",""), attempts=details,
                 hasReport=REPORT.is_file(), count=len(attempts),
                 state=job["state"], checked=sum(bool(i.get("done")) for i in attempts),
                 seconds=sum(i["seconds"] for i in attempts))]


def render(job):
    risks = {"high":"Высокий риск", "questions":"Есть вопросы", "clean":"Чисто", "insufficient":"Мало данных"}
    out = ['<!doctype html><meta charset="utf-8"><title>ТестМатика · 10М</title>',
           '<style>body{font:14px system-ui;max-width:980px;margin:32px auto;color:#14382b}article{padding:10px;border-bottom:1px solid #ccc}small{color:#496856}</style>',
           '<h1>10М · просмотр архива</h1><p>Промежуточный анализ Qwen2.5-VL 7B. Решение принимает учитель. Сверка цифр с сохранённым ответом отключена. Таймкоды от начала попытки.</p>']
    for n, item in enumerate(job["attempts"], 1):
        out.append(f'<h2>Попытка {n} · {item["id"][-8:]} · {item["seconds"]} с</h2>')
        for t in item.get("tasks", {}).values():
            out.append(f'<article><b>№{t["number"]} · {risks[t["risk"]]} · {t["readable"]}/{t["frames"]} кадров</b> · '+
                       html.escape(", ".join(t["apps"]))+"<p>"+html.escape(t["explanation"]+" "+" ".join(t["limits"]))+"</p>")
            for point in t["points"]:
                sec = point["ms"]//1000
                out.append(f'<small>{sec//60:02}:{sec%60:02} · '+html.escape(point["app"]+" "+point["text"])+"</small><br>")
            out.append("</article>")
    tmp = REPORT.with_suffix(".tmp")
    tmp.write_text("".join(out))
    tmp.replace(REPORT)


def archive_action(command):
    job = read(FILE)
    if command=="pause" and job["state"]=="ready":
        (STORE/"pause").touch()
        return
    if command == "reject" and job["state"] in ("waiting","error","paused"):
        FILE.unlink()
        REPORT.unlink(missing_ok=True)
        return
    if command == "approve" and job["state"] in ("waiting","error","paused"):
        (STORE/"pause").unlink(missing_ok=True)
        job.update(state="ready", step="В очереди")
        write(FILE, job)
        return
    if command != "run" or job["state"] != "ready" or time.time()>=job["expires"]:
        raise ValueError
    last = 0
    count = 0
    try:
        for n, item in enumerate(job["attempts"], 1):
            if item.get("done"):
                continue
            tasks = item.setdefault("tasks", {})
            def handle(msg):
                nonlocal last, count
                if (STORE/"pause").exists():
                    raise InterruptedError
                if "error" in msg:
                    raise RuntimeError(msg["error"])
                if "load" in msg:
                    package = query(job["assignment"],item["id"],True)
                    if not package or sorted(package["sources"])!=sorted(item["parts"]):
                        raise PermissionError
                    last = time.time()
                    return dict(**package, done=list(tasks), cache=item.get("cache",{}), expires=job["expires"])
                if "task" in msg or time.time()-last>90:
                    if time.time()>=job["expires"] or query(job["assignment"],item["id"])!=item["parts"]:
                        raise PermissionError
                    last = time.time()
                if "checkpoint" in msg:
                    item.setdefault("cache", {})[msg["checkpoint"]] = msg["value"]
                if "prepared" in msg:
                    count = msg["prepared"]
                    item["total"] = count + sum(t["frames"] for t in tasks.values())
                if "task" in msg:
                    tasks[msg["task"]] = msg["result"]
                    render(job)
                job["step"] = f'{n}/{len(job["attempts"])} · заданий {len(tasks)} · кадров {len(item.get("cache",{}))}/{count}'
                write(FILE,job)
                return {}
            # Повторный контроль права во время длительной серии кадров.
            def check():
                if (STORE/"pause").exists():
                    raise InterruptedError
                if time.time()-last>90:
                    handle({})
            check_pause = STORE / "pause"
            if check_pause.exists():
                raise InterruptedError
            require_worker()
            job["step"]=f"{n}/{len(job['attempts'])} · подготовка"
            write(FILE,job)
            with ollama() as url:
                exchange(["app.mac_archive"],url,handle,check)
            item.pop("cache",None)
            item["done"]=True
            write(FILE,job)
        job.update(state="done",step="Готово")
    except WorkerUnavailable as exc:
        job.update(state="paused", step=str(exc))
    except InterruptedError:
        job.update(state="paused",step="Пауза")
    except PermissionError:
        job.update(state="blocked",step="Нет доступа",attempts=[])
        REPORT.unlink(missing_ok=True)
    except Exception as exc:
        job.update(state="error",step="Остановлено · "+(str(exc)[:65] if isinstance(exc,RuntimeError) else type(exc).__name__))
        raise
    finally:
        write(FILE,job)


if __name__=="__main__":
    import sys
    assignment = str(UUID(sys.argv[1]))
    if FILE.exists():
        raise ValueError("Заявка уже существует")
    rows = sorted(query(assignment),key=lambda r:r["seconds"])
    if not rows:
        raise ValueError("Нет попыток")
    print(len(rows), sum(i["seconds"] for i in rows))
    write(FILE,dict(title="10М · архив",assignment=assignment,attempts=rows,state="waiting",expires=time.time()+86400*2))
