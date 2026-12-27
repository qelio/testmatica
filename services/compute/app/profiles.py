"""Очередь паспортов. Разрешение на текстовые задания не открывает доступ к видеозаписям."""

import hashlib
import json
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    ValidationError,
)
from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import insert
from testmatica_common.errors import ApiError

from .config import settings
from .deps import assessment, outbox
from .models import ProfileJob
from .queue import now

QUEUE = "compute.profiles"
MAX_TRIES = 3


class Job(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task: UUID
    item: UUID
    revision: UUID
    digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    expires: AwareDatetime
    choices: StrictInt = Field(ge=2, le=33)
    fragments: StrictInt = Field(ge=1, le=128)


class Prompt(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    exam: Literal["ege", "oge"]
    number: int = Field(ge=1, le=27)
    instruction: str = Field(min_length=1, max_length=2500)
    choices: list[Annotated[str, Field(min_length=1, max_length=40)]] = Field(
        min_length=2, max_length=33
    )
    fragments: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        min_length=1, max_length=128
    )


class Lease(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: UUID


class Answer(Lease):
    indices: list[StrictInt] = Field(min_length=1, max_length=3)
    evidence: StrictInt = Field(ge=1, le=128)


def enabled():
    return (
        settings.environment == "prod"
        and settings.task_profile_compute
        and settings.proctoring_mode == "compute"
        and bool(settings.task_profile_device_ids.strip())
    )


def trusted(device):
    return (
        enabled()
        and settings.allows(device.owner)
        and not device.revoked
        and str(device.id)
        in {s.strip().lower() for s in settings.task_profile_device_ids.split(",")}
    )


def authorize(device):
    if not trusted(device) or device.paused:
        raise ApiError(403, "profile_denied", "Приём паспортов недоступен")


async def enqueue(event, session):
    if (
        not enabled()
        or event.producer != "assessment"
        or event.version != 1
        or event.type != "compute.profile.enqueue"
    ):
        return
    try:
        job = Job.model_validate(event.data)
    except ValidationError:
        return
    if now() < job.expires <= now() + timedelta(hours=2, minutes=1):
        await session.execute(
            insert(ProfileJob).values(**job.model_dump()).on_conflict_do_nothing()
        )


def reference(job):
    return {
        "task": str(job.task),
        "item": str(job.item),
        "revision": str(job.revision),
        "digest": job.digest,
    }


async def active(session, device, token=None):
    query = (
        select(ProfileJob)
        .where(
            ProfileJob.device == device.id,
            ProfileJob.until > now(),
            ProfileJob.expires > now(),
        )
        .with_for_update()
    )
    if token is not None:
        query = query.where(ProfileJob.token == token)
    return await session.scalar(query.execution_options(populate_existing=True))


async def leased(session, device, token):
    authorize(device)
    job = await active(session, device, token)
    if not job:
        raise ApiError(409, "profile_lost", "Паспорт уже недоступен")
    return job


def release(job):
    job.token, job.device, job.until = None, None, now() + timedelta(seconds=60)


async def claim(session, device):
    authorize(device)
    job = await active(session, device)
    if not job:
        # Устройство уже заблокировано зависимостью API. Остальные получают другие задания.
        job = await session.scalar(
            select(ProfileJob)
            .where(
                ProfileJob.expires > now() + timedelta(minutes=4),
                ProfileJob.tries < MAX_TRIES,
                or_(ProfileJob.until.is_(None), ProfileJob.until <= now()),
            )
            .order_by(ProfileJob.expires, ProfileJob.revision)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if not job:
            return None
        job.device, job.token = device.id, uuid4()
        job.tries += 1
        job.until = now() + timedelta(minutes=4)
    token, ref = job.token, reference(job)
    # Не держим транзакцию во время сетевого запроса. После вызова сверяем права и аренду заново.
    await session.commit()
    prompt, obsolete = None, False
    try:
        data = await assessment.post("/internal/profiles/prompt", json=ref)
        prompt = Prompt.model_validate(data).model_dump()
    except ApiError as exc:
        obsolete = exc.status == 404
    except (ValidationError, ValueError):
        obsolete = True
    await session.refresh(device, with_for_update=True)
    job = await leased(session, device, token)
    if not prompt:
        if obsolete:
            await session.delete(job)
        else:
            release(job)
        await session.commit()
        return None
    if (
        len(prompt["choices"]) != job.choices
        or len(prompt["fragments"]) != job.fragments
        or hashlib.sha256(json.dumps(prompt, sort_keys=True).encode()).hexdigest()
        != job.digest
    ):
        await session.delete(job)
        await session.commit()
        return None
    await session.commit()
    return {"kind": "task_profile", "token": token, "prompt": prompt}


async def submit(session, device, answer):
    job = await leased(session, device, answer.token)
    indices = answer.indices
    if (
        len(set(indices)) != len(indices)
        or any(i < 1 or i > job.choices for i in indices)
        or (job.choices in indices and len(indices) > 1)
        or answer.evidence > job.fragments
    ):
        raise ApiError(422, "profile_invalid", "Проверьте номера навыков и фрагмента")
    await outbox.command(
        session,
        "assessment.profile_results",
        "assessment.profile.submit",
        dict(**reference(job), indices=indices, evidence=answer.evidence),
    )
    await session.delete(job)
    await session.commit()
