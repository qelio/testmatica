"""Подписки браузеров. Содержимое переписки не попадает на экран блокировки."""

import asyncio
import base64
import json
import re
from uuid import UUID

import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends
from py_vapid import Vapid
from pydantic import BaseModel, Field
from pywebpush import WebPushException, webpush
from sqlalchemy import delete, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import Principal
from testmatica_common.errors import ApiError
from testmatica_common.messaging import Envelope

from .deps import auth, db
from .models import ConversationMember, HiddenMessage, Message, PushDevice, PushKey

router = APIRouter(prefix="/push", tags=["push"])


class Device(BaseModel):
    endpoint: str = Field(max_length=2048)


class Subscription(Device):
    keys: dict[str, str]


async def signing_key(session):
    row = await session.get(PushKey, 1)
    if not row:
        key = Vapid()
        key.generate_keys()
        await session.execute(insert(PushKey).values(id=1, private_key=key.private_pem().decode()).on_conflict_do_nothing())
        row = await session.get(PushKey, 1)
    return Vapid.from_pem(row.private_key.encode())


@router.get("/key")
async def public_key(principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)):
    key = await signing_key(session)
    await session.commit()
    raw = key.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


@router.put("/subscription", status_code=204)
async def subscribe(body: Subscription, principal: Principal = Depends(auth.principal),
                    session: AsyncSession = Depends(db.session)):
    # Адрес передаёт клиент. Разрешены только HTTPS-службы браузеров без переадресаций.
    if not re.fullmatch(r"https://(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|"
                        r"(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)/[!-~]+", body.endpoint):
        raise ApiError(422, "push_host", "Служба уведомлений этого браузера пока не поддерживается")
    try:
        keys = {k: body.keys[k] for k in ("p256dh", "auth")}
        if len(keys["p256dh"]) > 90 or len(keys["auth"]) > 24 or len(base64.urlsafe_b64decode(keys["auth"] + "==")) != 16:
            raise ValueError
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), base64.urlsafe_b64decode(keys["p256dh"] + "=="))
    except (KeyError, ValueError):
        raise ApiError(422, "push_key", "Некорректная подписка браузера") from None
    values = dict(user_id=principal.user_id, keys=keys)
    await session.execute(insert(PushDevice).values(endpoint=body.endpoint, **values)
                          .on_conflict_do_update(index_elements=["endpoint"], set_=values))
    await session.commit()


@router.delete("/subscription", status_code=204)
async def unsubscribe(body: Device, principal: Principal = Depends(auth.principal),
                      session: AsyncSession = Depends(db.session)):
    await session.execute(delete(PushDevice).where(PushDevice.endpoint == body.endpoint,
                                                   PushDevice.user_id == principal.user_id))
    await session.commit()


class DirectSession(requests.Session):
    def post(self, *args, **kwargs):
        return super().post(*args, **kwargs, allow_redirects=False)


def _send(device, key, cid):
    try:
        with DirectSession() as http:
            response = webpush(subscription_info={"endpoint": device.endpoint, "keys": device.keys},
                               data=json.dumps({"chat": str(cid)}), vapid_private_key=key,
                               vapid_claims={"sub": "mailto:info@testmatica.ru"},
                               timeout=6, ttl=3600, requests_session=http)
            return response.status_code
    except WebPushException as exc:
        return exc.response.status_code if exc.response is not None else 400
    except requests.RequestException:
        return 503


async def dispatch(envelope: Envelope, session: AsyncSession):
    msg = await session.get(Message, UUID(envelope.data["message_id"]))
    if not msg or msg.deleted_at or await session.get(HiddenMessage, (UUID(envelope.data["owner"]), msg.id)):
        return
    member = ConversationMember
    device = await session.scalar(select(PushDevice).join(member, member.user_id == PushDevice.user_id).where(
        PushDevice.user_id == UUID(envelope.data["owner"]), PushDevice.fingerprint() == envelope.data["device"],
        member.conversation_id == msg.conversation_id, member.user_id != msg.author_id,
        member.left_at.is_(None), member.muted.is_(False), member.joined_at <= msg.created_at,
        or_(member.last_read_at.is_(None), member.last_read_at < msg.created_at),
    ))
    if not device:
        return
    key = await signing_key(session)
    code = await asyncio.to_thread(_send, device, key, msg.conversation_id)
    if code in (404, 410):
        await session.delete(device)
    elif code >= 500 or code == 429:
        raise RuntimeError("Служба уведомлений временно недоступна")
