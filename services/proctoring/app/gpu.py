"""Пилот immers.cloud. Разрешение на расходы всегда привязано к одному заказу."""

import asyncio
import logging
import sys
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx
from sqlalchemy import func, select, text

from . import orders
from .config import settings
from .deps import db, outbox
from .gpu_guard import STAMP
from .immers import PARKED, Cloud, Nova, client
from .models import GpuLease, Job, Order

log = logging.getLogger(__name__)


def guard_ready(cfg, now):
    try:
        owner, stamp = STAMP.read_text().split()
        return owner == str(cfg.immers_owner) and 0 <= now.timestamp() - int(stamp) < 60
    except (OSError, ValueError):
        return False


async def approve(cfg, oid):
    now = datetime.now(UTC)
    cost = cfg.reserve()
    if not guard_ready(cfg, now):
        raise ValueError("Нет подтверждения от watchdog")
    async with db.sessionmaker() as s, s.begin():
        await s.execute(text("SELECT pg_advisory_xact_lock(917502)"))
        order = await s.get(Order, oid, with_for_update=True)
        deadline = now + timedelta(minutes=cfg.immers_max_minutes)
        if not order or order.status != "queued" or order.expires_at <= deadline:
            raise ValueError("Заказ недоступен")
        jobs = list(await s.scalars(select(Job).where(Job.order_id == oid)))
        if not jobs or any(j.status != "prepared" or j.model_version for j in jobs):
            raise ValueError("Ожидается новый заказ с подготовленными материалами")
        if not any(j.manifest.get("frame_count", 0) > 0 for j in jobs):
            raise ValueError("Нет изображений для анализа")
        month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        reserved = await s.scalar(select(func.sum(GpuLease.reserved_kop)).where(GpuLease.created_at >= month))
        if (reserved or 0) + cost > 100000 or deadline.month != now.month:
            raise ValueError("Превышен общий бюджет месяца UTC")
        s.add(GpuLease(order_id=oid, state="approved", deadline=deadline, reserved_kop=cost))
        await outbox.event(s, "proctoring.gpu.approved", {"order_id": str(oid)})


async def model_ready(http):
    try:
        response = await http.get(settings.proctoring_vllm_url.rstrip("/") + "/models", headers={
            "Authorization": "Bearer " + settings.proctoring_vllm_key.get_secret_value()})
        response.raise_for_status()
        return any(m["id"] == settings.proctoring_vllm_model for m in response.json()["data"])
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return False


def metadata(cfg, lease, now):
    return dict(tm_owner=str(cfg.immers_owner), tm_lease=str(lease.id),
                tm_deadline=str(int(lease.deadline.timestamp())), tm_seen=str(int(now.timestamp())))


async def dispatch(s, nova, lease, server, now):
    cfg = nova.cfg
    if cfg.reserve() > lease.reserved_kop or not guard_ready(cfg, now):
        raise ValueError("Нет действующего допуска")
    if server:
        if (server["status"] != PARKED or UUID(server["flavor"]["id"]) != cfg.immers_flavor_id):
            raise ValueError("Проверьте конфигурацию и состояние ВМ")
        lease.server_id = UUID(server["id"])
    lease.state = "starting"
    meta = metadata(cfg, lease, now)
    # Записываем намерение до HTTP. Не повторяем создание даже при потере ответа Nova.
    await s.commit()
    if server:
        await nova.mark(server, meta)
        await nova.action(server, "unshelve")
    else:
        await nova.create(meta)


async def release(s, nova, lease, server, order, now):
    lease.ready_until = None
    lease.state = "stopping"
    if server["status"] == PARKED and not server.get("OS-EXT-STS:task_state"):
        lease.active = False
        lease.state = "parked"
        lease.stopped_at = now
        if order.status == "queued":
            await orders.cancel(s, order, "failed")
        await outbox.event(s, "proctoring.gpu.parked", {"order_id": str(order.id)})
        return
    await s.commit()
    await nova.park(server)


async def tick(nova, http):
    async with db.sessionmaker() as s:
        lease = await s.scalar(select(GpuLease).where(GpuLease.active).with_for_update(skip_locked=True))
        if not lease:
            return
        servers = await nova.servers()
        if len(servers) > 1:
            raise ValueError("Несколько ВМ с одинаковой меткой")
        server = servers[0] if servers else None
        now = datetime.now(UTC)
        order = await s.get(Order, lease.order_id, with_for_update=True)
        if lease.state == "approved":
            if order.status != "queued" or (now - lease.created_at).total_seconds() > 120:
                lease.active, lease.state = False, "aborted"
                await s.commit()
                return
            if not lease.heartbeat or now - lease.heartbeat > timedelta(seconds=60):
                return
            await dispatch(s, nova, lease, server, now)
            return
        if not server or server["metadata"].get("tm_lease") != str(lease.id):
            raise ValueError("Требуется сверка запуска с Nova")
        if lease.server_id and str(lease.server_id) != server["id"]:
            raise ValueError("Изменился идентификатор ВМ")
        lease.server_id = UUID(server["id"])
        started = lease.state == "starting"
        if order.status == "completed" and not lease.idle_since:
            lease.idle_since = now
        stale = now - (lease.heartbeat or lease.created_at) >= timedelta(seconds=180)
        stop = (now >= lease.deadline or lease.state == "stopping" or not guard_ready(nova.cfg, now)
                or order.status not in ("queued", "completed") or stale
                or (started and now - lease.created_at >= timedelta(minutes=15))
                or (lease.idle_since and now - lease.idle_since >= timedelta(minutes=3))
                or (not started and server["status"] != "ACTIVE")
                or (not started and lease.ready_until and now > lease.ready_until + timedelta(seconds=135)))
        if stop:
            await release(s, nova, lease, server, order, now)
        else:
            await nova.mark(server, metadata(nova.cfg, lease, now))
            if server["status"] == "ACTIVE" and await model_ready(http):
                lease.state = "ready"
                lease.ready_until = min(lease.deadline, now + timedelta(seconds=45))

        await s.commit()


async def main():
    cfg = Cloud()
    async with client() as http:
        nova = Nova(cfg, http)
        if sys.argv[1:] == ["status"]:
            print([(s["id"], s["status"]) for s in await nova.servers()])
            return
        if (settings.proctoring_mode != "immers" or not settings.proctoring_vllm_url.startswith("https://")
                or not settings.proctoring_vllm_key.get_secret_value()):
            raise ValueError("Нужен режим immers, HTTPS и ключ vLLM")
        if len(sys.argv) == 3 and sys.argv[1] == "approve":
            await approve(cfg, UUID(sys.argv[2]))
            return
        if len(sys.argv) != 1:
            raise ValueError("Поддерживаются status и approve UUID")
        while True:
            try:
                await tick(nova, http)
            except Exception as exc:
                log.error("Ошибка управления GPU, требуется сверка: %s", type(exc).__name__)
            await asyncio.sleep(10)


if __name__ == "__main__":
    asyncio.run(main())
