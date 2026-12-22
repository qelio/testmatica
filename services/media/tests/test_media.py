from urllib.parse import unquote, urlparse
from uuid import uuid4

import httpx

from app.config import settings
from app.policy import MB

from .conftest import INTERNAL, bearer, upload


def internal_s3(url: str) -> str:
    """Ссылка подписана публичным адресом; из контейнера ходим во внутренний, путь и подпись те же."""
    parsed = urlparse(url)
    return f"{settings.s3_endpoint}{parsed.path}?{parsed.query}"


async def test_upload_and_download(client):
    user = uuid4()
    resp = await upload(client, user, "Решение задачи.pdf", b"%PDF-1.4 hello")
    assert resp.status_code == 201, resp.text
    f = resp.json()
    # Тип определяется по расширению, а не по заголовку клиента.
    assert (f["filename"], f["mime"], f["size"], f["purpose"]) == ("Решение задачи.pdf", "application/pdf", 14, "answer")

    own = (await client.get(f"/files/{f['id']}", headers=bearer(user))).json()
    assert own["url"].startswith(settings.s3_public_endpoint)
    assert "inline" in unquote(own["url"])  # PDF открывается в браузере
    async with httpx.AsyncClient() as s3:
        body = await s3.get(internal_s3(own["url"]))
    assert body.content == b"%PDF-1.4 hello"

    # Чужой файл напрямую не отдаётся.
    assert (await client.get(f"/files/{f['id']}", headers=bearer(uuid4()))).status_code == 404


async def test_non_inline_types_are_downloaded(client):
    user = uuid4()
    f = (await upload(client, user, "работа.docx", b"PK..docx")).json()
    url = (await client.get(f"/files/{f['id']}", headers=bearer(user))).json()["url"]
    assert "attachment" in unquote(url)


async def test_policy(client):
    user = uuid4()
    bad_type = await upload(client, user, "virus.exe", b"MZ")
    assert bad_type.status_code == 422 and bad_type.json()["error"]["code"] == "file_type_not_allowed"
    too_big = await upload(client, user, "photo.png", b"x" * (5 * MB + 1), purpose="avatar")
    assert too_big.status_code == 413
    empty = await upload(client, user, "empty.txt", b"")
    assert empty.json()["error"]["code"] == "empty_file"
    unknown = await upload(client, user, "a.pdf", b"x", purpose="whatever")
    assert unknown.json()["error"]["code"] == "invalid_purpose"
    # Программы школьной информатики — в ответах (КуМир, Паскаль); отдаются скачиванием.
    for name in ("Робот.kum", "задача.pas"):
        ok = await upload(client, user, name, b"alg\nnach\nkon")
        assert ok.status_code == 201, ok.json()
    # Путь в имени файла отрезается.
    safe = await upload(client, user, "../../etc/passwd.txt", b"root")
    assert safe.json()["filename"] == "passwd.txt"


async def test_claim_checks_owner_and_purpose(client):
    owner, other = uuid4(), uuid4()
    f = (await upload(client, owner)).json()
    body = {"owner_id": str(owner), "purpose": "answer", "file_ids": [f["id"]], "claimed_by": "assessment"}

    assert (await client.post("/internal/files/claim", json=body)).status_code == 403  # без токена
    stolen = await client.post("/internal/files/claim", json={**body, "owner_id": str(other)}, headers=INTERNAL)
    assert stolen.status_code == 422
    wrong_purpose = await client.post("/internal/files/claim", json={**body, "purpose": "chat_attachment"}, headers=INTERNAL)
    assert wrong_purpose.status_code == 422

    ok = await client.post("/internal/files/claim", json=body, headers=INTERNAL)
    assert ok.status_code == 200 and ok.json()[0]["filename"] == "решение.pdf"
    # Повторно тем же сервисом — можно, другим — нет.
    assert (await client.post("/internal/files/claim", json=body, headers=INTERNAL)).status_code == 200
    other_service = await client.post("/internal/files/claim", json={**body, "claimed_by": "chat"}, headers=INTERNAL)
    assert other_service.status_code == 409

    # Прикреплённый файл удалить нельзя.
    assert (await client.delete(f"/files/{f['id']}", headers=bearer(owner))).status_code == 409


async def test_urls_and_delete_unclaimed(client):
    user = uuid4()
    a = (await upload(client, user, "a.png", b"\x89PNG")).json()
    b = (await upload(client, user, "b.txt", b"hello")).json()
    urls = (await client.post("/internal/files/urls", json={"file_ids": [a["id"], b["id"]]}, headers=INTERNAL)).json()
    assert set(urls) == {a["id"], b["id"]} and urls[a["id"]]["url"]

    assert (await client.delete(f"/files/{b['id']}", headers=bearer(user))).status_code == 204
    urls = (await client.post("/internal/files/urls", json={"file_ids": [a["id"], b["id"]]}, headers=INTERNAL)).json()
    assert set(urls) == {a["id"]}


async def test_content_files_by_permanent_link(client):
    """Картинки открываются в хранилище, документы скачиваются с домена сайта."""
    user = uuid4()
    img = (await upload(client, user, "график.png", b"\x89PNG fake", purpose="content")).json()
    doc = (await upload(client, user, "условие.docx", b"PK..docx", purpose="content")).json()
    heic = await upload(client, user, "фото.heic", b"heic", purpose="content")
    assert heic.status_code == 422  # браузеры не показывают

    resp = await client.get(f"/files/{img['id']}/content", follow_redirects=False)
    assert resp.status_code == 302 and resp.headers["location"].startswith(settings.s3_public_endpoint)
    assert "inline" in unquote(resp.headers["location"])
    async with httpx.AsyncClient() as s3:
        assert (await s3.get(internal_s3(resp.headers["location"]))).content == b"\x89PNG fake"
    text = b"ABC" * 30000  # Больше одной порции потока.
    txt = (await upload(client, user, "24_01.txt", text, purpose="content")).json()
    for file, data in [(doc, b"PK..docx"), (txt, text)]:
        resp = await client.get(f"/files/{file['id']}/content", follow_redirects=False)
        assert resp.status_code == 200 and resp.content == data
        assert "location" not in resp.headers and "content-encoding" not in resp.headers
        assert resp.headers["content-type"] == "application/octet-stream"
        assert unquote(resp.headers["content-disposition"]) == f"attachment; filename*=UTF-8''{file['filename']}"
        assert int(resp.headers["content-length"]) == len(data)

    # Файлы с другими назначениями (ответы, документы об образовании) так не отдаются.
    private = (await upload(client, user, "диплом.pdf", b"%PDF", purpose="document")).json()
    assert (await client.get(f"/files/{private['id']}/content", follow_redirects=False)).status_code == 404
    assert (await client.get(f"/files/{uuid4()}/content", follow_redirects=False)).status_code == 404


async def test_import_refuses_internal_addresses(client):
    """Картинку с другого сайта сервер скачивает сам — во внутреннюю сеть, к метаданным облака и по чужим схемам не ходит."""
    user = uuid4()
    for url in ("http://localhost/x.png", "http://127.0.0.1:8000/x.png", "http://169.254.169.254/latest/meta-data",
                "http://s3:8333/testmatica/x.png", "http://10.0.0.5/x.png", "ftp://example.com/x.png",
                "http://user:pw@example.com/x.png", "file:///etc/passwd"):
        resp = await client.post("/files/import", json={"url": url}, headers=bearer(user))
        assert resp.status_code == 422 and resp.json()["error"]["code"] == "image_unavailable", url
    assert (await client.post("/files/import", json={"url": "http://example.com/x.png"})).status_code == 401


async def test_import_stores_image_as_content(client, monkeypatch):
    from app import importer

    png = b"\x89PNG\r\n\x1a\n" + b"0" * 20

    async def fake_fetch(url):
        assert url == "https://ege.example.ru/get_file?id=5"
        return png, ".png", "image/png"

    monkeypatch.setattr(importer, "fetch_image", fake_fetch)
    user = uuid4()
    f = (await client.post("/files/import", json={"url": "https://ege.example.ru/get_file?id=5"}, headers=bearer(user))).json()
    assert (f["purpose"], f["mime"], f["filename"]) == ("content", "image/png", "get_file.png")
    loc = (await client.get(f"/files/{f['id']}/content", follow_redirects=False)).headers["location"]
    async with httpx.AsyncClient() as s3:
        assert (await s3.get(internal_s3(loc))).content == png


def test_image_sniffing():
    from app.importer import sniff

    assert sniff(b"\xff\xd8\xff\xe0rest") == (".jpg", "image/jpeg")
    assert sniff(b"RIFF\x00\x00\x00\x00WEBPVP8") == (".webp", "image/webp")
    assert sniff("<html>не картинка</html>".encode()) is None
    assert sniff(b"<svg xmlns='http://www.w3.org/2000/svg'/>") is None  # SVG может нести скрипты — не принимаем


async def test_animation_needs_plus_workflow(client):
    for filename, data in [("a.gif", b"GIF89a"), ("a.jpg", b"GIF89a"), ("a.png", b"\x89PNGacTL"),
                           ("a.webp", b"RIFF0000WEBPVP8X0000\x02")]:
        result = await upload(client, uuid4(), filename, data, purpose="avatar")
        assert result.status_code == 422


async def test_avatar_links(client, monkeypatch):
    from app.api import files

    user = uuid4()
    monkeypatch.setattr(files, "time", lambda: 1800000000)
    for purpose in ("avatar", "avatar_motion"):
        f = (await upload(client, user, "face.png", b"test-image", purpose)).json()
        result = await client.post("/internal/files/urls", json={"file_ids": [f["id"]]}, headers=INTERNAL)
        link = result.json()[f["id"]]["url"]
        assert link.startswith(f"{settings.root_path}/files/{f['id']}/avatar?")
        path = link.removeprefix(settings.root_path)
        photo = await client.get(path)
        assert photo.content == b"test-image" and photo.headers["content-type"] == "image/png"
        assert photo.headers["cache-control"].startswith("private, max-age=")
        monkeypatch.setattr(files, "time", lambda: 1800000005)
        own = await client.get(f"/files/{f['id']}", headers=bearer(user))
        assert own.json()["url"] == link
        assert (await client.get(path + "0")).status_code == 403
        assert (await client.get(path.replace(f["id"], str(uuid4())))).status_code == 403
    monkeypatch.setattr(files, "time", lambda: 10**10)
    assert (await client.get(path)).status_code == 403


async def test_material_pdf_preview_and_download(client):
    user = uuid4()
    data = b"%PDF-1.4 example"
    f = (await upload(client, user, "Слайды.pdf", data, purpose="material")).json()
    url = (await client.get(f"/files/{f['id']}", headers=bearer(user))).json()["url"].removeprefix(settings.root_path)
    preview = await client.get(url)
    assert preview.content == data and preview.headers["content-type"] == "application/pdf"
    assert preview.headers["content-disposition"].startswith("inline;")
    download = await client.get(url + "&download=true")
    assert download.content == data and download.headers["content-disposition"].startswith("attachment;")
    assert (await client.get(url + "x")).status_code == 403
    assert (await client.get(url.replace(f["id"], str(uuid4())))).status_code == 403
