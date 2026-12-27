import base64
from uuid import uuid4

from app.config import settings
from .conftest import INTERNAL, upload


async def test_skill_source_access(client, monkeypatch):
    owner = uuid4()
    monkeypatch.setattr(settings, "environment", "dev")

    async def put(name, purpose):
        response = await upload(client, owner, name, b"1;2;3", purpose)
        assert response.is_success, response.text
        return "/internal/files/" + response.json()["id"] + "/skill-source"

    url = await put("данные.csv", "content")
    params = {"owner_id": str(owner)}
    assert (await client.get(url, params=params)).status_code == 403
    assert (await client.get(url, params={"owner_id": str(uuid4())}, headers=INTERNAL)).status_code == 404
    assert (await client.get(await put("ответ.csv", "answer"), params=params, headers=INTERNAL)).status_code == 404
    for name in ("текст.txt", "пример.docx", "дерево.zip"):
        assert (await client.get(await put(name, "content"), params=params, headers=INTERNAL)).status_code == 200
    assert (await client.get(await put("текст.pdf", "content"), params=params, headers=INTERNAL)).status_code == 422
    response = await client.get(url, params=params, headers=INTERNAL)
    assert response.json() == {"extension": ".csv", "data": base64.b64encode(b"1;2;3").decode()}
    monkeypatch.setattr(settings, "environment", "prod")
    assert (await client.get(url, params=params, headers=INTERNAL)).status_code == 404
