"""Ограниченные фрагменты таблиц и изображения для локального анализа навыков."""
import asyncio
import base64
import csv
import io
import re
import zipfile
import zlib
from xml.etree import ElementTree as ET

from PIL import Image, ImageOps
from testmatica_common.errors import ApiError

from .deps import media

PREVIEW_SLOT = asyncio.Semaphore(1)

LINK = re.compile(r"!?\[[^\]\n]*\]\(/api/media/files/([0-9a-fA-F-]{36})/content\)")
LIMIT = 3 * 1024 * 1024
ROWS, COLS = 10, 10


def _xlsx(data):
    """Читаем только видимую сетку первого видимого листа, без вычисления формул."""
    with zipfile.ZipFile(io.BytesIO(data)) as book:
        if len(book.infolist()) > 256 or len(book.namelist()) != len(set(book.namelist())):
            raise ValueError

        def xml(path):
            if book.getinfo(path).file_size > 6 * 1024 * 1024:
                raise ValueError
            raw = book.read(path).decode("utf-8-sig")
            if "<!DOCTYPE" in raw or "<!ENTITY" in raw or "\0" in raw or raw.count("<") > 300000:
                raise ValueError
            return ET.fromstring(raw)

        sheet = next((s for s in xml("xl/workbook.xml").findall("./{*}sheets/{*}sheet")
                      if s.get("state", "visible") == "visible"), None)
        if sheet is None:
            raise ValueError
        rid = next(v for k, v in sheet.attrib.items() if k.endswith("}id"))
        rel = next(r for r in xml("xl/_rels/workbook.xml.rels")
                   if r.get("Id") == rid and r.get("TargetMode", "Internal") == "Internal")
        path = rel.attrib["Target"].removeprefix("/xl/")
        if not re.fullmatch(r"worksheets/[\w.-]+\.xml", path):
            raise ValueError
        strings = []
        if "xl/sharedStrings.xml" in book.namelist():
            strings = ["".join(t.text or "" for t in s.iterfind(".//{*}t")) for s in xml("xl/sharedStrings.xml")]
        root = xml("xl/" + path)
        hidden = set()
        for col in root.findall("./{*}cols/{*}col"):
            if col.get("hidden") in ("true", "1"):
                hidden.update(range(max(1, int(col.attrib["min"])), min(COLS, int(col.attrib["max"]))+1))
        rows = []
        for row in root.iterfind("./{*}sheetData/{*}row"):
            if row.get("hidden") in ("true", "1"):
                continue
            values = [""] * COLS
            for cell in row.iterfind("{*}c"):
                pos = re.fullmatch(r"([A-J])\d+", cell.get("r", ""))
                if not pos or cell.find("{*}f") is not None:
                    continue
                i = ord(pos[1])-65
                if i+1 in hidden:
                    continue
                value = cell.findtext("{*}v") or ""
                if cell.get("t") == "s":
                    if not value.isdecimal():
                        raise ValueError
                    value = strings[int(value)]
                elif cell.get("t") == "inlineStr":
                    value = "".join(t.text or "" for t in cell.iterfind("./{*}is//{*}t"))
                values[i] = value
            rows.append(values)
            if len(rows) == ROWS:
                break
        return rows


def _document(ext, data):
    """Фрагмент открытого текста или перечень файлов без распаковки архива."""
    with zipfile.ZipFile(io.BytesIO(data)) as book:
        if len(book.infolist()) > 1500 or len(book.namelist()) != len(set(book.namelist())):
            raise ValueError
        if ext == ".zip":
            rows = [["Файл", "Размер в байтах"]]
            for item in book.infolist():
                if not item.is_dir():
                    rows.append([item.filename[-60:], str(item.file_size)])
                if len(rows) == ROWS:
                    break
            if len(rows) == 1:
                raise ValueError
            return rows
        if book.getinfo("word/document.xml").file_size > 3 * 1024 * 1024:
            raise ValueError
        xml = book.read("word/document.xml").decode("utf-8-sig")
        if "<!DOCTYPE" in xml or "<!ENTITY" in xml or "\0" in xml or xml.count("<") > 100000:
            raise ValueError
        rows = []
        for paragraph in ET.fromstring(xml).iterfind("./{*}body/{*}p"):
            # Не извлекаем историю правок, метаданные и скрытые фрагменты.
            text = "".join(node.text or "" for run in paragraph.findall("./{*}r")
                           if run.find("./{*}rPr/{*}vanish") is None
                           for node in run.findall("./{*}t")).strip()
            if text:
                rows.append([text[:100]])
            if len(rows) == ROWS:
                break
        return rows


def prepare(ext, data):
    if not 0 < len(data) <= LIMIT:
        raise ValueError
    if ext in (".png", ".jpeg", ".jpg", ".webp"):
        with Image.open(io.BytesIO(data), formats=["PNG", "JPEG", "WEBP"]) as img:
            if img.width * img.height > 10000000 or getattr(img, "is_animated", False):
                raise ValueError
            img = ImageOps.exif_transpose(img).convert("RGBA")
            img.thumbnail((1280, 960), Image.Resampling.LANCZOS)
            clean = Image.new("RGB", img.size, "white")
            clean.paste(img, mask=img.getchannel("A"))
            buf = io.BytesIO()
            clean.save(buf, "PNG")
            return dict(label=f"Рисунок · {clean.width} × {clean.height}", image=base64.b64encode(buf.getvalue()).decode())
    if ext in (".docx", ".zip"):
        rows = _document(ext, data)
    elif ext == ".txt":
        text = data.decode("utf-8-sig")
        if "\0" in text:
            raise ValueError
        rows = [[line[:100]] for line in text.split("\n", ROWS)[:ROWS]]
    elif ext == ".csv":
        text = data.decode("utf-8-sig")
        if "\0" in text or any(len(line) > 32768 for line in text.split("\n", ROWS)[:ROWS]):
            raise ValueError
        delimiter = max(";\t,", key=text.split("\n", 1)[0].count)
        reader = csv.reader(io.StringIO(text), delimiter=delimiter, strict=True)
        rows = [row[:COLS] for _, row in zip(range(ROWS), reader)]
    elif ext == ".xlsx":
        rows = _xlsx(data)
    else:
        raise ValueError
    width = max((i+1 for row in rows for i, v in enumerate(row) if v.strip()), default=0)
    if not width:
        raise ValueError
    length = 100 if ext in (".docx", ".txt", ".zip") else 32
    sample = [[s.strip()[:length] for s in row[:width]] for row in rows]
    return dict(label=f"{ext[1:].upper()} · фрагмент {len(sample)} × {width}", rows=sample)


async def load_sources(statement, ids, owner):
    if len(set(ids)) != len(ids) or not set(map(str, ids)) <= {v.lower() for v in LINK.findall(statement)}:
        raise ApiError(422, "wrong_source", "Вложение должно быть в тексте условия")
    result = []
    for key in ids:
        source = await media.get(f"/internal/files/{key}/skill-source", params={"owner_id": str(owner)})
        try:
            data = base64.b64decode(source["data"], validate=True)
            result.append(await asyncio.to_thread(prepare, source["extension"], data))
        except (ValueError, KeyError, IndexError, OSError, RuntimeError, SyntaxError, csv.Error,
                zlib.error, Image.DecompressionBombError, zipfile.BadZipFile, NotImplementedError, OverflowError) as error:
            raise ApiError(422, "bad_source", "Не удалось прочитать вложение. Проверьте формат и размер") from error
    return result


def table_signal(number, statement, sources):
    """Проверяем связи по заголовкам и общим ключам в доступном фрагменте."""
    rows = [row for src in sources for row in src.get("rows", []) if row and row[0]]
    if number == 3:
        for i, row in enumerate(rows):
            key = re.fullmatch(r"(?:код|id)\s+(.{3,})", row[0].lower())
            if not key:
                continue
            for j in range(i+2, len(rows)-1):
                name = rows[j][0].lower()
                if len(name) < 3 or not key[1].startswith(name):
                    continue
                if {r[0] for r in rows[i+1:j]} & {r[0] for r in rows[j+1:]}:
                    return "связи таблиц", "В двух блоках таблицы есть общий код. Проверьте связь записей."
    if number == 22 and re.search(r"не ограничено|неограниченн|одновременно", statement, re.I):
        for i, row in enumerate(rows):
            for col, header in enumerate(row):
                if re.search(r"предшественник|зависит от", header, re.I):
                    free = {r[0] for r in rows[i+1:] if len(r) > col and r[col] in ("—", "-", "0")}
                    if len(free) >= 2:
                        return "параллельное выполнение", "В таблице несколько процессов без предшественников."
    return None
