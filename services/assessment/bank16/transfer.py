"""Проверка и перенос пакета на машине с Docker Compose. По умолчанию только сверка."""

from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from getpass import getpass
import json
from pathlib import Path
import subprocess
from threading import local, Lock
import time
from uuid import UUID
from zipfile import ZipFile

import requests

from .package import VERSION, digest, encode, validate


def read(z):
    manifest = json.loads(z.read("manifest.json"))
    if manifest["version"] != VERSION:
        raise ValueError("Неподдерживаемая версия")
    rows = manifest["rows"]
    validate(rows)
    names = {}
    for r in rows:
        for f in r["files"]:
            sha = f["sha256"]
            names.setdefault(sha, f["name"])
            if names[sha].split(".")[-1] != f["name"].split(".")[-1]:
                raise ValueError(f["name"])
    for sha in names:
        if not 0 < z.getinfo("data/" + sha).file_size <= 20 * 1024**2 or digest(z.read("data/" + sha)) != sha:
            raise ValueError("Повреждено вложение " + sha)
    return rows, names


def run():
    p = ArgumentParser(description=__doc__)
    p.add_argument("archive", type=Path)
    p.add_argument("--target", choices=["dev", "prod"], default="dev")
    p.add_argument(
        "--apply", metavar="SHA256", help="Для записи укажите проверенную контрольную сумму архива"
    )
    p.add_argument("--token-file", type=Path)
    args = p.parse_args()
    prod = args.target == "prod"
    host = "https://testmatica.ru" if prod else "http://localhost:8080"
    sha = digest(args.archive.read_bytes())
    print(host, sha, flush=True)
    if args.apply and args.apply != sha:
        raise SystemExit("Контрольная сумма пакета не совпадает")
    with ZipFile(args.archive) as z:
        rows, names = read(z)
        token = (
            args.token_file.read_text().strip()
            if args.token_file
            else getpass("Access-токен администратора: ")
        )
        cmd = ["docker", "compose"] + (["-f", "compose.prod.yaml"] if prod else [])

        def check(apply=False, files=None):
            data = dict(
                token=token,
                rows=rows,
                files=files or {},
                apply=apply,
                environment=args.target,
                version=VERSION,
            )
            result = subprocess.run(
                cmd + ["exec", "-T", "assessment", "python", "-m", "bank16.install"],
                input=encode(data),
                stdout=subprocess.PIPE,
                check=True,
            )
            out = json.loads(result.stdout.splitlines()[-1])
            print(
                f"Новых задач {out['new']}, уже в банке {out['existing']}, файлов для сверки {len(out['assets'])}",
                flush=True,
            )
            return out

        info = check()
        if not args.apply or not info["new"]:
            return
        cache = args.archive.parent / (sha + "." + args.target + ".jsonl")
        known = {}
        if cache.exists():
            for line in cache.read_text().splitlines():
                if line.strip():
                    key, file_id = json.loads(line)
                    known[key] = str(UUID(file_id))
        thread = local()
        endpoint = host + "/api/media/files"

        gate = Lock()
        journal = Lock()
        next_slot = time.monotonic()

        def request(send, *args, **kwargs):
            nonlocal next_slot
            # 15 запросов в секунду на все потоки, оставляем запас остальным клиентам.
            for attempt in range(6):
                with gate:
                    time.sleep(max(0, next_slot - time.monotonic()))
                    next_slot = time.monotonic() + 1 / 15
                response = send(*args, **kwargs)
                if response.status_code != 429:
                    return response
                delay = response.headers.get("Retry-After", "")
                with gate:
                    next_slot = max(
                        next_slot, time.monotonic() + max(int(delay) if delay.isdigit() else 0, 2**attempt)
                    )
            response.raise_for_status()

        def upload(key):
            if not hasattr(thread, "session"):
                thread.session = requests.Session()
            s = thread.session

            def verified(file_id):
                # Изображения media перенаправляет по временной ссылке в S3.
                # Токен передаём только при POST в media.
                r = request(s.get, endpoint + "/" + str(UUID(file_id)) + "/content", timeout=60)
                if r.status_code == 404:
                    return False
                r.raise_for_status()
                if digest(r.content) != key:
                    raise ValueError("Не совпадает содержимое файла " + file_id)
                return True

            if key in known and verified(known[key]):
                return key, known[key]
            raw = z.read("data/" + key)
            r = request(
                s.post,
                endpoint,
                headers={"Authorization": "Bearer " + token},
                files={"file": (names[key], raw)},
                data={"purpose": "content"},
                timeout=60,
                allow_redirects=False,
            )
            r.raise_for_status()
            file_id = r.json()["id"]
            # Сохраняем идентификатор до чтения из S3, чтобы при сбое повторить только сверку.
            with journal:
                print(json.dumps([key, file_id]), file=log, flush=True)
            if not verified(file_id):
                raise ValueError(file_id)
            return key, file_id

        files = {}
        with cache.open("a", encoding="utf-8") as log, ThreadPoolExecutor(max_workers=4) as pool:
            for key, uid in pool.map(upload, info["assets"]):
                files[key] = uid
                if len(files) % 100 == 0:
                    print("Сверено файлов", len(files), flush=True)
        check(True, files)
        if check()["new"]:
            raise ValueError("Не все карточки созданы")


if __name__ == "__main__":
    run()
