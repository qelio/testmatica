from contextlib import asynccontextmanager

from fastapi import FastAPI
from testmatica_common.errors import install_error_handlers
from testmatica_common.messaging import COMMANDS_EXCHANGE, EVENTS_EXCHANGE
from testmatica_common.service import ServiceRuntime, health_router

from . import api, profiles, queue
from .config import settings
from .deps import db

runtime = ServiceRuntime(settings, db)
runtime.consumer("compute.enqueue", [(COMMANDS_EXCHANGE, "compute.enqueue")], queue.enqueue)
runtime.consumer("compute.close", [(EVENTS_EXCHANGE, "proctoring.order." + status)
    for status in ("expired", "failed", "canceled", "completed")], queue.close)
runtime.consumer(profiles.QUEUE, [(COMMANDS_EXCHANGE, profiles.QUEUE)], profiles.enqueue)
runtime.every("cleanup", 60, queue.cleanup)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await runtime.start()
    yield
    await runtime.stop()


app = FastAPI(title="ТестМатика · Вычислительная сеть", lifespan=lifespan,
              root_path=settings.root_path, openapi_url=settings.openapi_url)
install_error_handlers(app)
app.include_router(health_router(db))
app.include_router(api.router, prefix="/v1")
