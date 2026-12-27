"""Сборка переносимого набора. В архиве нет идентификаторов локальной БД и адресов хранилища."""

import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import unicodedata
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

VERSION = "tm-inf-2027-v1"
LIMITS = {"ege": 27, "oge": 16}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def put(z, key, data):
    z.writestr(ZipInfo(key), data, compress_type=ZIP_DEFLATED, compresslevel=5)


def stable(name, raw):
    if not name.lower().endswith((".docx", ".xlsx", ".zip")):
        return raw
    buf = BytesIO()
    with ZipFile(BytesIO(raw)) as src, ZipFile(buf, "w") as dst:
        for path in sorted(src.namelist()):
            if path.startswith("/") or ".." in path.split("/") or path.endswith(".bin"):
                raise ValueError(path)
            data = src.read(path)
            if path == "docProps/core.xml":
                data = re.sub(rb"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z", b"2026-12-27T00:00:00Z", data)
            put(dst, path, data)
    return buf.getvalue()


def validate(rows):
    expected = {
        f"{kind}-{n:02}-{i:03}"
        for kind, last in LIMITS.items()
        for n in range(1, last + 1)
        for i in range(1, 101)
    }
    if len(rows) != len(expected) or {r["key"] for r in rows} != expected:
        raise ValueError("Неполный комплект, ожидается 100 задач каждого номера")
    texts = {}
    for r in rows:
        key = r["key"]
        t = r["task"]
        text = " ".join(unicodedata.normalize("NFC", t["statement"]).split())
        if text in texts:
            raise ValueError(f"Повтор условия {key} и {texts[text]}")
        texts[text] = key
        if not (
            len(text) >= 50
            and len(t["explanation"].strip()) >= 40
            and 1 <= len(r["family"]) <= 30
            and 1 <= len(r["skills"]) <= 4
            and all(0 < len(s) <= 40 for s in r["skills"])
        ):
            raise ValueError((key, r["family"], r["skills"], len(text), len(t["explanation"])))
        if any(s in text for s in ["localhost", "/api/media/", "http://", "https://"]):
            raise ValueError(f"Внешняя ссылка {key}")
        for f in r["files"]:
            if not re.fullmatch(r"[\w .()-]+\.(?:png|xlsx|docx|txt|csv|zip|jpg)", f["name"], re.I):
                raise ValueError((key, f["name"]))
            if not re.fullmatch("[a-f0-9]{64}", f["sha256"]):
                raise ValueError(key)
        if (
            key[:6]
            in {
                "ege-03",
                "ege-09",
                "ege-10",
                "ege-17",
                "ege-18",
                "ege-22",
                "ege-24",
                "ege-26",
                "ege-27",
                "oge-11",
                "oge-12",
                "oge-13",
                "oge-14",
            }
            and not r["files"]
        ):
            raise ValueError(f"Нет файла {key}")


def build(target):
    from . import early, late, oge

    rows, stored = [], set()
    tmp = target.with_suffix(".part")
    with ZipFile(tmp, "w") as z:
        for kind, last in LIMITS.items():
            for n in range(1, last + 1):
                generator = oge if kind == "oge" else early if n <= 14 else late
                counts = Counter()
                for i in range(1, 101):
                    task = generator.generate(n, i)
                    key = f"{kind}-{n:02}-{i:03}"
                    files = []
                    for name, data in sorted((task.pop("files", None) or {}).items()):
                        raw = stable(name, data)
                        sha = digest(raw)
                        if not 0 < len(raw) <= 20 * 1024**2:
                            raise ValueError(key)
                        if sha not in stored:
                            put(z, "data/" + sha, raw)
                            stored.add(sha)
                        files.append(dict(name=name, sha256=sha))
                    family = task.pop("family")
                    counts[family] += 1
                    rows.append(
                        dict(key=key, task=task, skills=task.pop("skills"), family=family, files=files)
                    )
                print(kind, n, len(counts), len(stored), flush=True)
        validate(rows)
        put(z, "manifest.json", encode(dict(version=VERSION, rows=rows)))
    tmp.replace(target)
    print(len(rows), len(stored), digest(target.read_bytes()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    build(parser.parse_args().target)
