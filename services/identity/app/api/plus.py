"""Публичное оформление Plus. Обычные фото профиля и персональные данные здесь не выдаём."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError

from ..deps import auth, billing, db, media
from ..models import STATUS_ACTIVE, User, UserRole
from .me import _load

router = APIRouter(prefix="/plus", tags=["plus"])
Frame = Literal["aurora", "fire", "bolt", "neon", "space", "ice", "pixel"]


class Style(BaseModel):
    frame: Frame = "aurora"
    motion: str | None = None


class Selection(BaseModel):
    frame: Frame
    motion_id: UUID | None = None


class Batch(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=50)


async def active(ids: list[UUID]) -> list[UUID]:
    plans = await billing.post("/internal/plus", json={"user_ids": [str(i) for i in ids]})
    return [i for i in ids if plans.get(str(i)) in ("basic", "student")]


@router.post("/public")
async def public_styles(body: Batch, session: AsyncSession = Depends(db.session)) -> dict[UUID, Style]:
    return await lookup(session, body, public=True)


@router.post("/styles", dependencies=[Depends(auth.principal)])
async def styles(body: Batch, session: AsyncSession = Depends(db.session)) -> dict[UUID, Style]:
    return await lookup(session, body, public=False)


async def lookup(session: AsyncSession, body: Batch, *, public: bool) -> dict[UUID, Style]:
    ids = await active(list(dict.fromkeys(body.ids)))
    if not ids:
        return {}
    query = select(User.id, User.plus_frame, User.plus_motion_id).where(
        User.id.in_(ids), User.status == STATUS_ACTIVE)
    if public:
        query = query.where(User.roles.any(UserRole.role == ROLE_TEACHER))
    rows = (await session.execute(query)).all()
    files = [str(row.plus_motion_id) for row in rows if row.plus_motion_id]
    urls = {}
    if files:
        try:
            urls = await media.post("/internal/files/urls", json={"file_ids": files})
        except ApiError:
            pass  # При недоступности хранилища остаются рамка и значок.
    return {uid: Style(frame=frame or "aurora", motion=urls.get(str(fid), {}).get("url")) for uid, frame, fid in rows}


@router.put("/style", status_code=204)
async def save(body: Selection, principal: Principal = Depends(auth.principal),
               session: AsyncSession = Depends(db.session)) -> None:
    if not await active([principal.user_id]):
        raise ApiError(403, "plus_required", "Для сохранения нужна подписка ТестМатика Plus")
    user = await _load(session, principal, lock=True)
    if "motion_id" in body.model_fields_set:
        if body.motion_id:
            await media.post("/internal/files/claim", json={
                "owner_id": str(user.id), "purpose": "avatar_motion",
                "file_ids": [str(body.motion_id)], "claimed_by": "identity"})
        user.plus_motion_id = body.motion_id
    user.plus_frame = body.frame
    await session.commit()
