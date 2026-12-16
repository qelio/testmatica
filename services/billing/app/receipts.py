"""Адрес фиксируется при покупке. В события аудита чек и адрес не попадают."""

import base64
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.errors import ApiError
from testmatica_common.internal import InternalClient
from testmatica_common.messaging import Envelope

from .config import settings
from .models import Payment

identity = InternalClient("http://identity:8000", settings.internal_token)


async def address(user_id: UUID, email: str | None = None) -> str | None:
    result = await identity.post(f"/internal/users/{user_id}/receipt-email", json={"email": email})
    return result["email"]


def attachment(encoded: str) -> str:
    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError:
        data = b""
    if len(data) <= 2 * 1024 * 1024:
        if data.startswith(b"%PDF-") and b"%%EOF" in data[-1024:]:
            return "pdf"
        if data.startswith(b"\x89PNG\r\n\x1a\n") and data.endswith(b"IEND\xaeB\x60\x82"):
            return "png"
        if data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"):
            return "jpeg"
    raise ApiError(422, "invalid_receipt", "Выберите чек PDF, PNG или JPEG до 2 МБ")


async def on_result(envelope: Envelope, session: AsyncSession) -> None:
    data = envelope.data
    payment = await session.get(Payment, UUID(data["payment_id"]), with_for_update=True)
    if payment and payment.receipt_state == "queued" and str(payment.receipt_command) == data["command_id"]:
        payment.receipt_state = "sent" if data["sent"] else "failed"
        if data["sent"]:
            payment.receipt_sent_at = datetime.now(UTC)
