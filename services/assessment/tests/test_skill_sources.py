import base64
import io
import json
import zipfile
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import httpx
import pytest
from PIL import Image

from app.config import settings
from app.deps import db, media
from app.models import Task
from app.skill_sources import prepare
from app.skill_suggestion import ENDPOINT
from scripts.check_attachments import ROOT
from .conftest import bearer
from .test_practice import setup


def test_previews():
    table = prepare(".csv", (";".join(map(str, range(14))) + "\n").encode() * 20)
    assert len(table["rows"]) == len(table["rows"][0]) == 10
    image = prepare(".png", (ROOT / "wall.png").read_bytes())
    with Image.open(io.BytesIO(base64.b64decode(image["image"]))) as decoded:
        assert decoded.format == "PNG" and decoded.width <= 1280 and not decoded.getexif()
    assert prepare(".xlsx", (ROOT / "sales.xlsx").read_bytes())["rows"][1][1] == "Тула"
    for ext, raw in [(".csv", b""), (".jpg", b"test"), (".xlsx", b"wrong"), (".pdf", b"1")]:
        with pytest.raises((ValueError, OSError, zipfile.BadZipFile)):
            prepare(ext, raw)


def book(sheet):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr("xl/workbook.xml", '<book xmlns:r="r"><sheets><sheet r:id="a"/></sheets></book>')
        archive.writestr("xl/_rels/workbook.xml.rels", '<rels><r Id="a" Target="worksheets/s.xml"/></rels>')
        archive.writestr("xl/worksheets/s.xml", sheet)
    return stream.getvalue()


def test_exclude_hidden_and_formula():
    data = book('<sheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData>'
                '<row hidden="1"><c r="A1"><v>123</v></c></row>'
                '<row><c r="A2"><v>7</v></c><c r="B2"><v>456</v></c>'
                '<c r="C2"><f>SUM(A2)</f><v>789</v></c></row></sheetData></sheet>')
    assert prepare(".xlsx", data)["rows"] == [["7"]]
    with pytest.raises(ValueError):
        prepare(".xlsx", book('<!DOCTYPE doc><sheet/>'))


async def test_attachment_request(client, fakes, monkeypatch):
    path, _, owner, _, tasks = await setup(client, fakes)
    monkeypatch.setattr(settings, "environment", "dev")
    async with db.sessionmaker() as s:
        item = (await s.get(Task, UUID(tasks[0]["id"]))).exam_item_ids[0]
    ids = [str(uuid4()), str(uuid4())]
    statement = ("Укажите путь. ![Схема](/api/media/files/" + ids[0] +
                 "/content) [Цены](/api/media/files/" + ids[1] + "/content)")
    get = AsyncMock(side_effect=[
        dict(extension=".png", data=base64.b64encode((ROOT / "roads.png").read_bytes()).decode()),
        dict(extension=".csv", data="MTsy")])
    monkeypatch.setattr(media, "get", get)

    async def fake(self, url, **kwargs):
        assert url == ENDPOINT
        user = kwargs["json"]["messages"][-1]
        assert len(user["images"]) == 1
        assert json.loads(user["content"])["tables"] == [[["1", "2"]]]
        assert ids[0] not in user["content"]
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "message": {"content": json.dumps({"skills": ["кратчайший путь"], "evidence": 1})}})
    monkeypatch.setattr(httpx.AsyncClient, "post", fake)

    async def call(keys):
        return await client.request("POST", path + "/skills", headers=bearer(owner),
                                    json=dict(item=str(item), statement=statement, sources=keys))
    for wrong in [[str(uuid4())], [ids[0]]*2, ids + [ids[1]]]:
        assert (await call(wrong)).status_code == 422
    get.assert_not_called()
    reply = await call(ids)
    assert reply.is_success, reply.text
    assert len(reply.json()["sources"]) == 2
    assert get.call_args.kwargs["params"] == {"owner_id": str(owner)}


def test_table_rules_and_exclusions():
    from app.skill_sources import table_signal

    def preview(file):
        return prepare((ROOT / file).suffix, (ROOT / file).read_bytes())
    assert table_signal(3, "", [preview("sales.xlsx")])[0] == "связи таблиц"
    assert table_signal(22, "Число исполнителей не ограничено.", [preview("process.csv")])[0] == "параллельное выполнение"
    assert table_signal(22, "Один исполнитель.", [preview("process.csv")]) is None
    assert table_signal(9, "", [preview("sales.xlsx")]) is None


async def test_wall_with_and_without_confirmation(monkeypatch):
    from app.skill_suggestion import suggest
    replies = iter(["Нет.", "Да, внутри поля."])

    async def fake(self, url, **kwargs):
        data = kwargs["json"]
        assert data["messages"][-1]["images"] == ["image"]
        result = json.dumps(dict(skills=["маршрут робота"], evidence=1)) if "format" in data else next(replies)
        return httpx.Response(200, request=httpx.Request("POST", url), json={"message": {"content": result}})
    monkeypatch.setattr(httpx.AsyncClient, "post", fake)
    args = ("ege", 18, "Робот не пересекает жирные линии.", [dict(image="image")])
    assert (await suggest(*args))["skills"] == ["маршрут робота"]
    assert "препятствия" in (await suggest(*args))["skills"]


def test_document_and_archive_are_bounded():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("word/document.xml", "<document><body><p><r><t>Вопрос</t></r>"
                         "<r><rPr><vanish/></rPr><t>скрыто</t></r></p></body></document>")
        archive.writestr("plain.txt", "приватный текст")
    assert prepare(".docx", data.getvalue())["rows"] == [["Вопрос"]]
    result = prepare(".zip", data.getvalue())
    assert result["rows"][-1][0] == "plain.txt" and "приватный" not in str(result)
    assert len(prepare(".txt", b"v" * 1000)["rows"][0][0]) == 100
    with pytest.raises(ValueError):
        prepare(".txt", b"v\x00")
