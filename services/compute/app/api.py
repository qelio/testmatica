from datetime import timedelta
from hashlib import sha256
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from testmatica_common.auth import ROLE_ADMIN, ROLE_TEACHER
from testmatica_common.errors import ApiError

from . import profiles, queue
from .config import settings
from .deps import auth, db, outbox, proctoring
from .models import Batch, Choice, Device, Sample, Unit
from .queue import now

router = APIRouter()


def pilot_access(*roles):
    async def check(p=Depends(auth.require(*roles))):
        if settings.environment == "prod" and str(p.user_id) != settings.ai_pilot_teacher_id:
            raise ApiError(403, "closed", "Доступ к устройствам пилота закрыт")
        return p

    return check


admin = pilot_access(ROLE_ADMIN)
teacher = pilot_access(ROLE_TEACHER, ROLE_ADMIN)


class Registration(BaseModel):
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    name: str = Field(min_length=1, max_length=60, pattern=r"\S")


class Heartbeat(BaseModel):
    auto: bool = False
    chip: str = Field(max_length=60)
    ram: int = Field(ge=1, le=4096)
    version: str = Field(max_length=32)


class Change(BaseModel):
    action: Literal["pause", "resume", "grant", "remove", "revoke"]


class Lease(BaseModel):
    token: UUID


class Answer(Lease):
    position: int = Field(ge=0)
    observation: str = Field(max_length=2048)


def digest(secret):
    return sha256(secret.encode()).hexdigest()


async def device(x_device_key: str = Header(default=""), s=Depends(db.session)):
    d = await s.scalar(select(Device).where(Device.secret_hash == digest(x_device_key),
                                           Device.revoked.is_(False)).with_for_update())
    if not d or not settings.allows(d.owner):
        raise ApiError(403, "unknown_device", "Устройство не подключено")
    return d


@router.post("/devices")
async def register(data: Registration, response: Response, p=Depends(teacher), s=Depends(db.session)):
    if not settings.allows(p.user_id):
        raise ApiError(403, "closed", "Подключение в пилоте закрыто")
    d = Device(owner=p.user_id, name=data.name.strip(), secret_hash=data.fingerprint)
    s.add(d)
    try:
        await s.flush()
    except IntegrityError:
        raise ApiError(409, "paired", "Этот ключ уже привязан. Создайте новый ключ в приложении.") from None
    await outbox.event(s, "compute.device.registered", {"device_id": str(d.id)}, actor_id=p.user_id)
    await s.commit()
    response.headers["Cache-Control"] = "no-store"
    return dict(id=d.id)


@router.post("/heartbeat")
async def heartbeat(data: Heartbeat, d=Depends(device), s=Depends(db.session)):
    d.auto = data.auto
    d.seen, d.chip, d.ram, d.version = now(), data.chip, data.ram, data.version
    await s.commit()
    signal = dict(name=d.name, network=d.network, paused=d.paused)
    if profiles.trusted(d):
        signal["profiles"] = True
    return signal


async def change(s, d, action, actor):
    if not d or d.revoked:
        raise ApiError(404, "missing", "Устройство недоступно")
    if action == "grant" and settings.environment == "prod":
        raise ApiError(403, "closed", "Включены только личные вычисления")
    if action in ("grant", "remove"):
        d.network = action == "grant"
    if action in ("pause", "resume"):
        d.paused = action == "pause"
    if action == "revoke":
        d.revoked = True
        d.network = False
    if action in ("pause", "remove", "revoke"):
        await queue.release(s, d.id)
    await outbox.event(s, "compute.device.updated", {"device_id": str(d.id), "action": action}, actor_id=actor)
    await s.commit()
    return {"ok": True}


@router.post("/devices/{uid}")
async def control(uid: UUID, data: Change, p=Depends(teacher), s=Depends(db.session)):
    d = await s.get(Device, uid, with_for_update=True)
    if not p.has_any(ROLE_ADMIN) and (not d or d.owner != p.user_id or data.action in ("grant", "remove")):
        raise ApiError(403, "forbidden", "Недостаточно прав")
    return await change(s, d, data.action, p.user_id)


@router.get("/orders")
async def orders(d=Depends(device), s=Depends(db.session)):
    rows = await s.execute(select(Batch.id, Batch.scope, func.sum(Unit.frames-Unit.checked), Choice.joined)
        .select_from(Batch).join(Unit).outerjoin(Choice, (Choice.batch == Batch.id) & (Choice.device == d.id))
        .where(queue.visible(d), Unit.finished.is_(None), Choice.joined.is_not(False))
        .group_by(Batch.id, Choice.joined).order_by(Batch.created))
    return [dict(id=oid, scope=scope, remaining=n, joined=bool(j)) for oid, scope, n, j in rows]


@router.post("/orders/{oid}/{action}")
async def decide(oid: UUID, action: Literal["join", "leave"], d=Depends(device), s=Depends(db.session)):
    if not await s.scalar(select(Batch).where(Batch.id == oid, queue.visible(d))):
        raise ApiError(404, "missing", "Заявка недоступна")
    await s.merge(Choice(device=d.id, batch=oid, joined=action == "join"))
    if action == "leave":
        await queue.release(s, d.id, oid)
    await s.commit()
    return {"ok": True}


@router.post("/claim")
async def claim(automatic: Literal["off","personal","all"] = "off", d=Depends(device), s=Depends(db.session)):
    result = await queue.claim(s, d, automatic)
    await s.commit()
    return result


@router.post("/units/{uid}/release")
async def release(uid: UUID, data: Lease, d=Depends(device), s=Depends(db.session)):
    u = await queue.leased(s, d, uid, data.token)
    u.device, u.token, u.until = None, None, None
    await s.commit()
    return {"ok": True}


@router.post("/units/{uid}/renew")
async def renew(uid: UUID, data: Lease, d=Depends(device), s=Depends(db.session)):
    u = await queue.leased(s, d, uid, data.token)
    u.until = now() + timedelta(seconds=120)
    await s.commit()
    return dict(until=u.until)


async def upstream(s, d, uid, data, result=None):
    u = await queue.leased(s, d, uid, data.token, lock=False)
    position = u.checked
    if result is not None and position != data.position:
        raise ApiError(409, "stale", "Позиция уже изменилась")
    payload = dict(order_id=str(u.batch), attempt=str(u.attempt), task=str(u.task),
                   position=position, observation=result)
    await s.commit()
    value = await proctoring.post("/internal/compute/frame", json=payload)
    await s.refresh(d, with_for_update=True)
    await s.refresh(u, with_for_update=True)
    if d.revoked or u.checked != position:
        raise ApiError(409, "stale", "Выдача изменилась")
    await queue.leased(s, d, uid, data.token)
    return u, value


@router.post("/units/{uid}/frame")
async def frame(uid: UUID, data: Lease, response: Response, d=Depends(device), s=Depends(db.session)):
    response.headers["Cache-Control"] = "no-store"
    _, value = await upstream(s, d, uid, data)
    return value


@router.post("/units/{uid}/checkpoint")
async def checkpoint(uid: UUID, data: Answer, d=Depends(device), s=Depends(db.session)):
    u, result = await upstream(s, d, uid, data, data.observation)
    await queue.save(s, d, u, result)
    await s.commit()
    return dict(position=u.checked, done=u.finished is not None)


def public(d):
    return dict(id=d.id, name=d.name, seen=d.seen, chip=d.chip, ram=d.ram, version=d.version,
                network=d.network, paused=d.paused, auto=d.auto, revoked=d.revoked)


@router.get("/devices")
async def mine(p=Depends(teacher), s=Depends(db.session)):
    return [public(d) for d in await s.scalars(select(Device).where(Device.owner == p.user_id, ~Device.revoked))]


@router.get("/admin")
async def overview(p=Depends(admin), s=Depends(db.session)):
    end = now()
    since = end.replace(minute=0, second=0, microsecond=0)-timedelta(hours=23)
    hour = func.date_trunc("hour", Sample.recorded)
    rows = await s.execute(select(Sample.device, hour,
        func.count(), func.sum(Sample.elapsed_ms)).where(Sample.recorded >= since).group_by(Sample.device, hour))
    history = [dict(device=d, hour=h, count=c, ms=m) for d, h, c, m in rows]
    devices = [public(d) for d in await s.scalars(select(Device).order_by(Device.name))]
    batches = [dict(id=b.id, scope=b.scope, created=b.created, expires=b.expires, state=b.state)
               for b in await s.scalars(select(Batch).order_by(Batch.created.desc()))]
    units = [dict(id=u.id, order=u.batch, frames=u.frames, checked=u.checked, device=u.device,
                  until=u.until, tries=u.tries, finished=u.finished) for u in await s.scalars(select(Unit))]
    return dict(at=end, network_enabled=settings.environment != "prod", devices=devices, orders=batches, history=history, units=units)


@router.get("/activity")
async def activity(response: Response, p=Depends(teacher), s=Depends(db.session)):
    """Сводка владельца без содержимого кадров, ключей и идентификаторов учеников."""
    response.headers["Cache-Control"] = "private, no-store"
    at = now()
    own = select(Device).where(Device.owner == p.user_id, ~Device.revoked)
    devices = [public(d) for d in await s.scalars(own.order_by(Device.name))]
    ids = [d["id"] for d in devices]
    # После передачи задания другой машине вклад сохраняется за обработавшим кадр устройством.
    samples = await s.execute(select(Sample.device, Unit.batch, func.count(), func.sum(Sample.elapsed_ms),
        func.max(Sample.recorded)).join(Unit, Unit.id == Sample.unit)
        .where(Sample.device.in_(ids), Sample.recorded >= at - timedelta(hours=24))
        .group_by(Sample.device, Unit.batch).order_by(func.max(Sample.recorded).desc()))
    history = [dict(device=d, order=b, count=n, ms=ms, last=t) for d, b, n, ms, t in samples]
    active = await s.execute(select(Unit.device, Unit.batch, Unit.checked, Unit.frames, Unit.started, Unit.tries)
        .join(Batch).where(Unit.device.in_(ids), Unit.finished.is_(None), Unit.until > at,
                           Batch.state == "open", Batch.expires > at))
    work = [dict(device=d, order=b, checked=c, frames=f, started=t, tries=r) for d,b,c,f,t,r in active]
    choices = await s.execute(select(Choice.device, Choice.batch, Choice.joined).join(Batch)
        .where(Choice.device.in_(ids), Batch.state == "open", Batch.expires > at))
    decisions = [dict(device=d, order=b, joined=j) for d,b,j in choices]
    totals = await s.execute(select(Unit.batch, func.sum(Unit.frames), func.sum(Unit.checked))
        .join(Batch).where(Batch.owner == p.user_id, Batch.state == "open", Batch.expires > at)
        .group_by(Unit.batch))
    orders = [dict(order=b, frames=f, checked=c) for b,f,c in totals]
    return dict(at=at, devices=devices, history=history, work=work, decisions=decisions, orders=orders)


@router.post("/profiles/claim")
async def claim_profile(response: Response, d=Depends(device), s=Depends(db.session)):
    response.headers["Cache-Control"] = "no-store"
    return await profiles.claim(s, d)


@router.post("/profiles/release")
async def release_profile(data: profiles.Lease, d=Depends(device), s=Depends(db.session)):
    profiles.release(await profiles.leased(s, d, data.token))
    await s.commit()
    return {"ok": True}


@router.post("/profiles/submit")
async def submit_profile(data: profiles.Answer, d=Depends(device), s=Depends(db.session)):
    await profiles.submit(s, d, data)
    return {"ok": True}
