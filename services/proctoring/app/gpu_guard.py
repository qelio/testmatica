"""Аварийная архивация без доступа к БД, очередям и данным учеников."""

import asyncio
import logging
from datetime import UTC, datetime
from pathlib import Path

from .immers import PARKED, Cloud, Nova, client

STAMP = Path("/tmp/immers-watchdog-ready")
log = logging.getLogger(__name__)


async def inspect(nova, now):
    servers = await nova.servers()
    for server in servers:
        if server["status"] == PARKED:
            continue
        meta = server["metadata"]
        try:
            age = now - int(meta["tm_seen"])
            valid = 0 < int(meta["tm_deadline"]) - now <= 7200 and -30 <= age < 180
        except (KeyError, ValueError, TypeError):
            valid = False
        if not valid or len(servers) > 1 or server["status"] in ("SHUTOFF", "SHELVED", "ERROR"):
            log.warning("Аварийное освобождение GPU")
            await nova.park(server)


async def main():
    async with client() as http:
        nova = Nova(Cloud(), http)
        while True:
            try:
                now = int(datetime.now(UTC).timestamp())
                await inspect(nova, now)
                if STAMP.parent.is_dir():
                    STAMP.write_text(f"{nova.cfg.immers_owner} {now}")
            except Exception as exc:
                log.error("Не удалось проверить освобождение GPU: %s", type(exc).__name__)
            await asyncio.sleep(20)


if __name__ == "__main__":
    asyncio.run(main())
