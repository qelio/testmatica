"""Проверка допустимости непосредственно перед передачей публичного условия."""

from fastapi import APIRouter, Depends, Response
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard

from .. import profiles
from ..config import settings
from ..deps import db

router = APIRouter(prefix="/internal", dependencies=[Depends(internal_guard(settings.internal_token))])


@router.post("/profiles/prompt")
async def prompt(body: profiles.Reference, response: Response, session=Depends(db.session)):
    response.headers["Cache-Control"] = "no-store"
    resolved = await profiles.resolve(session, body)
    if not resolved:
        raise ApiError(404, "profile_unavailable", "Задание недоступно")
    return resolved[1]
