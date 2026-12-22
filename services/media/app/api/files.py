import hmac
import io
import mimetypes
from datetime import UTC, datetime
from pathlib import PurePosixPath
from time import time
from urllib.parse import quote, urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import RedirectResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import ROLE_MODERATOR, ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError
from testmatica_common.ids import uuid7

from .. import importer, storage
from ..config import settings
from ..deps import auth, db, outbox
from ..models import StoredFile
from ..policy import DOCUMENTS, MB, PURPOSES, extension, is_inline, safe_filename
from ..schemas import FileOut

router = APIRouter(prefix="/files", tags=["files"])


def file_out(f: StoredFile, url: str | None = None) -> FileOut:
    return FileOut(
        id=f.id, filename=f.filename, mime=f.mime, size=f.size, purpose=f.purpose, created_at=f.created_at, url=url
    )


def _avatar_signature(file_id: UUID, expires: int) -> str:
    payload = f"media:avatar:{file_id}:{expires}".encode()
    return hmac.digest(settings.internal_token.encode(), payload, "sha256").hex()


def _document_signature(file_id: UUID, expires: int) -> str:
    payload = f"media:document:{file_id}:{expires}".encode()
    return hmac.digest(settings.internal_token.encode(), payload, "sha256").hex()


async def download_url(f: StoredFile) -> str:
    if f.purpose == "material" and extension(f.filename) in DOCUMENTS:
        expires = int(time()) + settings.url_ttl_seconds
        signature = _document_signature(f.id, expires)
        return f"{settings.root_path}/files/{f.id}/document?expires={expires}&signature={signature}"
    if f.purpose not in ("avatar", "avatar_motion"):
        return await storage.presigned_url(f.key, f.filename, f.mime)
    # При повторных запросах профиля сохраняем URL в пределах пятиминутного окна.
    # Округление вниз не продлевает срок действия выданных ссылок.
    ttl = settings.url_ttl_seconds
    window = min(300, max(1, ttl // 10))
    expires = int(time()) // window * window + ttl
    signature = _avatar_signature(f.id, expires)
    return f"{settings.root_path}/files/{f.id}/avatar?expires={expires}&signature={signature}"


@router.get("/{file_id}/document", response_class=Response)
async def document(
    file_id: UUID, expires: int, signature: str, download: bool = False, session: AsyncSession = Depends(db.session)
) -> Response:
    """Презентации и документы через домен сайта, включая школьные сети без доступа к S3."""
    if expires <= int(time()) or not hmac.compare_digest(signature.encode(), _document_signature(file_id, expires).encode()):
        raise ApiError(403, "invalid_document_url", "Обновите страницу для получения новой ссылки")
    f = await session.get(StoredFile, file_id)
    if not f or f.status != "ready" or f.purpose != "material" or extension(f.filename) not in DOCUMENTS:
        raise ApiError(404, "file_not_found", "Документ не найден")
    inline = not download and f.mime == "application/pdf"
    disposition = "inline" if inline else "attachment"
    return StreamingResponse(
        storage.stream_content(f.key),
        media_type="application/pdf" if inline else "application/octet-stream",
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(safe_filename(f.filename))}",
            "Content-Length": str(f.size),
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "frame-ancestors 'self'",
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/{file_id}/avatar", response_class=Response)
async def avatar(file_id: UUID, expires: int, signature: str, session: AsyncSession = Depends(db.session)) -> Response:
    """Только временная ссылка, выданная после проверки прав сервисом-владельцем."""
    remaining = expires - int(time())
    if remaining <= 0 or not hmac.compare_digest(signature.encode(), _avatar_signature(file_id, expires).encode()):
        raise ApiError(403, "invalid_avatar_url", "Ссылка на фото недействительна")
    f = await session.get(StoredFile, file_id)
    if (not f or f.status != "ready" or f.purpose not in ("avatar", "avatar_motion")
            or f.mime not in ("image/jpeg", "image/png", "image/webp", "image/heic")):
        raise ApiError(404, "file_not_found", "Фото не найдено")
    return Response(await storage.read_avatar(f.key), media_type=f.mime, headers={
        "Cache-Control": f"private, max-age={remaining}",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
    })


@router.post("", response_model=FileOut, status_code=201)
async def upload(
    file: UploadFile = File(...),
    purpose: str = Form(...),
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> FileOut:
    """Загрузить файл. Возвращает id — его передают в сообщение, ответ на задание и т. п."""
    rule = PURPOSES.get(purpose)
    if rule is None:
        raise ApiError(422, "invalid_purpose", "Неизвестное назначение файла")
    filename = safe_filename(file.filename or "file")
    ext = extension(filename)
    if ext not in rule.extensions:
        raise ApiError(
            422, "file_type_not_allowed", f"Такой тип файла нельзя загрузить как {rule.label}", {"extension": ext}
        )
    size = file.size or 0
    if size == 0:
        raise ApiError(422, "empty_file", "Файл пустой")
    if size > rule.max_size:
        raise ApiError(
            413, "file_too_large", f"Файл больше {rule.max_size // MB} МБ", {"max_size": rule.max_size}
        )

    if purpose in ("avatar", "avatar_motion"):
        # Анимация Plus приходит как статичная лента кадров. Не даём обойти её обычным фото.
        data = await file.read()
        await file.seek(0)
        if (data.startswith(b"GIF") or (data.startswith(b"RIFF") and data[12:16] == b"VP8X" and data[20:21] and data[20] & 2)
                or (data.startswith(b"\x89PNG") and b"acTL" in data.split(b"IDAT", 1)[0])):
            raise ApiError(422, "animated_avatar", "Для анимации откройте «Персонализация» в личном кабинете")

    # Тип определяем по расширению, а не по заголовку от клиента.
    mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    if purpose == "chat_attachment":
        mime = {".weba": "audio/webm", ".m4a": "audio/mp4", ".ogg": "audio/ogg"}.get(ext, mime)
    stored = await _store(session, principal, purpose, filename, ext, mime, size, file.file)
    return file_out(stored)


class ImportIn(BaseModel):
    url: str = Field(min_length=8, max_length=2000)


@router.post("/import", response_model=FileOut, status_code=201)
async def import_image(body: ImportIn, principal: Principal = Depends(auth.principal),
                       session: AsyncSession = Depends(db.session)) -> FileOut:
    """Перенести картинку с другого сайта (вставили текст вместе с картинкой): скачиваем сами и храним как «content».
    Иначе картинка ссылалась бы на чужой сайт — а он часто не отдаёт картинки другим сайтам или удаляет их."""
    data, ext, mime = await importer.fetch_image(body.url)
    name = safe_filename(PurePosixPath(urlsplit(body.url).path).stem or "картинка") + ext
    return file_out(await _store(session, principal, "content", name, ext, mime, len(data), io.BytesIO(data)))


@router.post("/import-ege", response_model=FileOut, status_code=201)
async def import_ege_file(
    body: ImportIn,
    principal: Principal = Depends(auth.require(ROLE_TEACHER, ROLE_MODERATOR)),
    session: AsyncSession = Depends(db.session),
) -> FileOut:
    """Скопировать исходные данные задачи в хранилище платформы."""
    data, source_name = await importer.fetch_ege_file(body.url)
    name = safe_filename(source_name)
    ext = extension(name)
    if ext not in DOCUMENTS:
        raise ApiError(422, "file_type_not_allowed", "Формат файла из «РЕШУ ОГЭ/ЕГЭ» не поддерживается")
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return file_out(await _store(session, principal, "content", name, ext, mime, len(data), io.BytesIO(data)))


async def _store(session: AsyncSession, principal: Principal, purpose: str, filename: str, ext: str, mime: str,
                 size: int, body) -> StoredFile:
    file_id = uuid7()
    now = datetime.now(UTC)
    key = f"{purpose}/{now:%Y/%m}/{file_id}{ext}"
    await storage.put(key, body, mime)

    stored = StoredFile(
        id=file_id, owner_id=principal.user_id, purpose=purpose, filename=filename, mime=mime, size=size, key=key
    )
    session.add(stored)
    await session.flush()
    await outbox.event(
        session,
        "media.file.uploaded",
        {"file_id": str(file_id), "purpose": purpose, "size": size, "mime": mime},
        actor_id=principal.user_id,
    )
    await session.commit()
    return stored


async def _own(session: AsyncSession, file_id: UUID, principal: Principal) -> StoredFile:
    stored = await session.get(StoredFile, file_id)
    if stored is None or stored.owner_id != principal.user_id or stored.status != "ready":
        raise ApiError(404, "file_not_found", "Файл не найден")
    return stored


@router.get("/{file_id}/content", response_class=Response)
async def content(file_id: UUID, session: AsyncSession = Depends(db.session)) -> Response:
    """Публичные вложения из текста. Скачивание — через сайт, просмотр — на отдельном домене."""
    stored = await session.get(StoredFile, file_id)
    if stored is None or stored.purpose != "content" or stored.status != "ready":
        raise ApiError(404, "file_not_found", "Файл не найден")
    name = safe_filename(stored.filename)
    if not is_inline(name):
        return StreamingResponse(
            storage.stream_content(stored.key),
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
                "Content-Length": str(stored.size),
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'none'; sandbox",
                "Cache-Control": "private, no-store",
            },
        )
    url = await storage.presigned_url(stored.key, stored.filename, stored.mime)
    # Браузер может переиспользовать переадресацию несколько минут — временная ссылка живёт дольше.
    return RedirectResponse(url, status_code=302, headers={"Cache-Control": "private, max-age=300"})


@router.get("/{file_id}", response_model=FileOut)
async def get_own(
    file_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> FileOut:
    """Свой файл (например, только что загруженный). Чужие файлы выдаёт сервис, к которому они прикреплены."""
    stored = await _own(session, file_id, principal)
    return file_out(stored, await download_url(stored))


@router.delete("/{file_id}", status_code=204)
async def delete_own(
    file_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> None:
    """Удалить свой ещё не использованный файл (например, передумал прикреплять)."""
    stored = await _own(session, file_id, principal)
    if stored.claimed_by is not None:
        raise ApiError(409, "file_in_use", "Файл уже прикреплён и не может быть удалён")
    stored.status = "deleted"
    await session.commit()
    await storage.delete(stored.key)
