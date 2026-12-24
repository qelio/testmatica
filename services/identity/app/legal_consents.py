"""Запись и проверка согласий (соглашение и обработка ПД) — текущих редакций из legal.CURRENT."""

from uuid import UUID

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from . import sessions
from .deps import outbox
from .legal import CURRENT
from .models import Consent


async def record(session: AsyncSession, user_id: UUID, request: Request, source: str, by_representative: bool = False) -> None:
    ip = sessions.client_ip(request)
    agent = (request.headers.get("user-agent") or "")[:400] or None
    for kind, version in CURRENT.items():
        session.add(Consent(user_id=user_id, type=kind, version=version, ip=ip, user_agent=agent, source=source,
                            by_representative=by_representative))
    # В аудит — факт и версии, без IP и браузера (они хранятся здесь).
    await outbox.event(session, "identity.user.consented",
                       {"user_id": str(user_id), "versions": CURRENT, "source": source, "by_representative": by_representative},
                       actor_id=user_id)


async def required(session: AsyncSession, user_id: UUID) -> bool:
    """True, если нет согласия хотя бы с одной текущей редакцией."""
    rows = set((await session.execute(
        select(Consent.type, Consent.version).where(Consent.user_id == user_id)
    )).all())
    return any((kind, version) not in rows for kind, version in CURRENT.items())


async def previous_signer(session: AsyncSession, user_id: UUID) -> bool | None:
    """Нет прежнего согласия — при первом входе ученику нужно выбрать, кто его даёт."""
    return await session.scalar(
        select(Consent.by_representative)
        .where(Consent.user_id == user_id, Consent.type.in_(CURRENT))
        .order_by(Consent.accepted_at.desc(), Consent.id.desc()).limit(1)
    )


# Добровольный документ не входит в CURRENT и не блокирует вход.
AI_KIND = "ai_proctoring"
AI_VERSION = "1"


async def ai_status(session: AsyncSession, user_id: UUID) -> dict:
    row = await session.scalar(select(Consent).where(
        Consent.user_id == user_id, Consent.type == AI_KIND, Consent.version == AI_VERSION,
        Consent.revoked_at.is_(None),
    ).order_by(Consent.accepted_at.desc()).limit(1))
    return {"version": AI_VERSION, "consent_id": row.id if row else None,
            "accepted_at": row.accepted_at if row else None, "by_representative": row.by_representative if row else None}
