import io

import pytest

from app import storage


class RequestCaptured(Exception):
    pass


async def test_https_upload_has_no_aws_chunked(monkeypatch):
    """Timeweb сохраняет транспортную кодировку как метаданные скачиваемого файла."""
    monkeypatch.setattr(storage.settings, "s3_endpoint", "https://s3.invalid")
    headers = {}

    def capture(request, **kwargs):
        headers.update(request.headers)
        raise RequestCaptured

    events = storage._session.events
    events.register("before-send.s3.PutObject", capture)
    try:
        with pytest.raises(RequestCaptured):
            await storage.put("content/test.txt", io.BytesIO(b"ABC"), "text/plain")
    finally:
        events.unregister("before-send.s3.PutObject", capture)
    assert headers
    assert b"aws-chunked" not in headers.get("Content-Encoding", b"")
