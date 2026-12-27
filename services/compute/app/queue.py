"""Диспетчер. Блокировки берём в порядке устройство, задание. Внешние вызовы вне блокировок."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from testmatica_common.errors import ApiError

from .config import settings
from .deps import db, outbox
from .models import Batch, Choice, Device, ProfileJob, Sample, Unit


def now():
    return datetime.now(UTC)


async def enqueue(event, session):
    if event.producer != "proctoring" or event.type != "compute.batch.enqueue":
        return
    data = event.data
    oid = UUID(data["order_id"])
    if data["scope"] not in ("personal", "network"):
        return
    if settings.environment == "prod" and data["scope"] != "personal":
        return
    created = await session.scalar(insert(Batch).values(
        id=oid, owner=UUID(data["owner"]), scope=data["scope"],
        expires=datetime.fromisoformat(data["expires"]),
    ).on_conflict_do_nothing().returning(Batch.id))
    if not created:
        return
    for part in data["units"]:
        if part["frames"] > 0:
            session.add(Unit(batch=oid, attempt=UUID(part["attempt"]), task=UUID(part["task"]),
                             frames=part["frames"]))


async def close(event, session):
    if event.producer != "proctoring":
        return
    oid = UUID(event.data["order_id"])
    state = event.type.split(".")[-1]
    await session.execute(update(Batch).where(Batch.id == oid).values(state=state))
    await session.execute(update(Unit).where(Unit.batch == oid).values(token=None, until=None))
    await session.execute(update(Sample).where(Sample.unit.in_(
        select(Unit.id).where(Unit.batch == oid))).values(result=None))


async def cleanup():
    async with db.sessionmaker() as s, s.begin():
        await s.execute(delete(ProfileJob).where(ProfileJob.expires <= now()))
        await s.execute(update(Batch).where(Batch.expires <= now(), Batch.state == "open").values(state="expired"))
        expired = select(Batch.id).where(Batch.expires <= now())
        await s.execute(delete(Choice).where(Choice.batch.in_(expired)))
        await s.execute(delete(Batch).where(Batch.expires <= now()))


def visible(d):
    return and_(Batch.state == "open", Batch.expires > now(),
                or_(and_(Batch.scope == "personal", Batch.owner == d.owner),
                    and_(Batch.scope == "network", d.network, settings.environment != "prod")))


def active():
    return and_(Unit.finished.is_(None), Unit.until > now())


async def release(s, device_id, batch=None):
    stmt = update(Unit).where(Unit.device == device_id, Unit.finished.is_(None))
    if batch:
        stmt = stmt.where(Unit.batch == batch)
    elif settings.task_profile_compute:
        await s.execute(update(ProfileJob).where(ProfileJob.device == device_id)
                        .values(device=None, token=None, until=None))
    await s.execute(stmt.values(device=None, token=None, until=None))


async def claim(s, d, automatic):
    if d.paused:
        return None
    # Повтор запроса после потери ответа возвращает прежнюю выдачу.
    stmt = select(Unit).join(Batch).where(visible(d)).with_for_update(of=Unit)
    u = await s.scalar(stmt.where(Unit.device == d.id, active()))
    if not u:
        # Автоприём запрашивает сам клиент. Последний сигнал служит только для индикации.
        auto = (Batch.scope == "personal") if automatic == "personal" else (automatic == "all")
        eligible = stmt.outerjoin(Choice, and_(Choice.batch == Batch.id, Choice.device == d.id)).where(
            Unit.finished.is_(None), or_(Unit.until.is_(None), Unit.until <= now()),
            or_(Choice.joined.is_(True), and_(Choice.joined.is_(None), auto)))
        u = await s.scalar(eligible.order_by((Batch.scope == "personal").desc(), Batch.created,
                           Unit.checked.desc(), Unit.id).limit(1).with_for_update(of=Unit, skip_locked=True))
        if not u:
            return None
        u.token, u.device, u.tries, u.started = uuid4(), d.id, u.tries + 1, now()
    u.until = now() + timedelta(seconds=120)
    return dict(unit=u.id, order=u.batch, token=u.token, position=u.checked, frames=u.frames, until=u.until)


async def leased(s, d, uid, token, lock=True):
    stmt = select(Unit).join(Batch).where(Unit.id == uid, Unit.device == d.id,
        Unit.token == token, active(), visible(d))
    u = await s.scalar(stmt.with_for_update(of=Unit) if lock else stmt)
    if not u or d.paused:
        raise ApiError(409, "lease_lost", "Задание уже недоступно")
    return u


async def save(s, d, u, result):
    moment = now()
    s.add(Sample(unit=u.id, position=u.checked, device=d.id, recorded=moment,
                 elapsed_ms=max(1, int((moment-u.started).total_seconds()*1000)), result=result))
    u.checked += 1
    u.started = moment
    u.until = moment + timedelta(seconds=120)
    if u.checked == u.frames:
        u.finished, u.until, u.token = moment, None, None
        await s.flush()
        values = list(await s.scalars(select(Sample.result).where(Sample.unit == u.id).order_by(Sample.position)))
        await outbox.command(s, "proctoring.observations", "proctoring.observations.submit", dict(
            order_id=str(u.batch), attempt=str(u.attempt), task=str(u.task), results=values))
        await s.execute(update(Sample).where(Sample.unit == u.id).values(result=None))
        await outbox.event(s, "compute.unit.completed", dict(order_id=str(u.batch), unit_id=str(u.id)))
