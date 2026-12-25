"""Фоновый агент владельца. Секреты, кадры и ответы модели в журнал не выводятся."""
import contextlib
import fcntl
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import urllib.request
from uuid import UUID

STORE = Path.home() / "Library/Application Support/Testmatica Review"
os.umask(0o077)
STORE.mkdir(mode=0o700, parents=True, exist_ok=True)
os.chdir(STORE)
os.environ["PATH"] = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
ENGINE = ["/usr/local/bin/docker", "--context", "desktop-linux"]
CONTAINER = "testmatica-proctoring-1"
DOCKER = ENGINE + ["exec", "-i", CONTAINER, "python", "-m"]
MODEL = "qwen2.5vl:7b"
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class WorkerUnavailable(RuntimeError):
    """Архив остаётся на паузе до явного продолжения."""


def require_worker():
    try:
        state = subprocess.check_output(
            ENGINE + ["inspect", "--type", "container", "--format",
                      "{{.State.Status}}", CONTAINER], timeout=5, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        try:
            subprocess.run(ENGINE + ["info"], check=True, timeout=5,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            raise WorkerUnavailable("Docker Desktop недоступен. Запустите его и нажмите «Продолжить».") from None
        state = None
    if not state or state.strip() != b"running":
        raise WorkerUnavailable("Контейнер proctoring недоступен. Запустите его и нажмите «Продолжить».")


def write(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False))
    tmp.replace(path)


def read(path, default=None):
    return json.loads(path.read_text()) if path.exists() else default


@contextlib.contextmanager
def ollama():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        host = "127.0.0.1:" + str(sock.getsockname()[1])
    env = dict(os.environ, OLLAMA_HOST=host, OLLAMA_NO_CLOUD="1", OLLAMA_NUM_PARALLEL="1",
               OLLAMA_CONTEXT_LENGTH="8192", OLLAMA_MAX_LOADED_MODELS="1")
    with subprocess.Popen(["/usr/local/bin/ollama", "serve"], env=env, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL) as proc:
        try:
            for _ in range(80):
                if proc.poll() is not None:
                    raise RuntimeError("Ollama")
                try:
                    with HTTP.open("http://" + host + "/api/tags", timeout=2) as res:
                        if not any(m["name"] == MODEL for m in json.load(res)["models"]):
                            raise RuntimeError("Нет модели")
                    break
                except OSError:
                    time.sleep(.25)
            else:
                raise TimeoutError
            yield "http://" + host + "/api/chat"
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()


def generate(url, payload):
    messages = []
    for msg in payload["messages"]:
        if isinstance(msg["content"], str):
            messages.append(msg)
            continue
        parts = msg["content"]
        images = [p["image_url"]["url"].split(",", 1)[1] for p in parts if p["type"] == "image_url"]
        messages.append(dict(role=msg["role"], images=images,
                             content="\n".join(p["text"] for p in parts if p["type"] == "text")))
    data = dict(model=MODEL, stream=False, messages=messages,
                format=payload["response_format"]["json_schema"]["schema"],
                options=dict(temperature=0, num_predict=payload["max_tokens"]))
    req = urllib.request.Request(url, json.dumps(data).encode(), {"Content-Type": "application/json"})
    with HTTP.open(req, timeout=180) as res:
        result = json.load(res)
    return dict(choices=[dict(message=dict(content=result["message"]["content"]),
                              finish_reason=result.get("done_reason", "stop"))])


def exchange(cmd, url, handle=None, check=None):
    with subprocess.Popen(DOCKER + cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, stderr=subprocess.DEVNULL) as child:
        try:
            for line in child.stdout:
                message = json.loads(line)
                if "inference" in message:
                    if check:
                        check()
                    answer = generate(url, message["inference"])
                elif handle:
                    answer = handle(message)
                else:
                    raise ValueError
                child.stdin.write(json.dumps(answer) + "\n")
                child.stdin.flush()
            code = child.wait()
            if code:
                require_worker()
                raise RuntimeError(f"Процесс проверки завершился с кодом {code}")
        except (BrokenPipeError, json.JSONDecodeError, ConnectionResetError):
            require_worker()
            raise
        finally:
            with contextlib.suppress(BrokenPipeError):
                child.stdin.close()


def action(command, key):
    from archive import archive_list, archive_action
    if command == "list":
        items = archive_list()
        try:
            items.extend(json.loads(subprocess.check_output(DOCKER + ["app.mac", "list"], timeout=14)))
        except Exception:
            if not items:
                raise
            items.append(dict(id="offline", title="Локальная очередь недоступна", state="offline",
                              checked=0, seconds=0, count=0))
        print(json.dumps(items))
        return
    if key == "archive":
        return archive_action(command)
    if command == "smoke":
        with ollama() as url:
            exchange(["app.mac_sample"], url)
        return
    key = str(UUID(key))
    if command in ("approve", "reject"):
        subprocess.run(DOCKER + ["app.mac", command, key], check=True, timeout=20)
    elif command == "run":
        items = json.loads(subprocess.check_output(DOCKER + ["app.mac", "list"], timeout=14))
        if any(i["id"] == key and i["state"] == "ready" for i in items):
            with ollama() as url:
                exchange(["app.mac", "run", key], url)
    else:
        raise ValueError


if __name__ == "__main__":
    sys.modules["runner"] = sys.modules[__name__]
    if sys.argv[1] in ("run", "smoke"):
        lock = (STORE / "worker.lock").open("a")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    action(sys.argv[1], sys.argv[2] if len(sys.argv)>2 else "")
