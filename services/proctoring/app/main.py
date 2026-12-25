from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from testmatica_common.auth import Principal
from testmatica_common.errors import ApiError, install_error_handlers
from testmatica_common.logging import configure_logging
from testmatica_common.messaging import COMMANDS_EXCHANGE, EVENTS_EXCHANGE
from testmatica_common.service import ServiceRuntime, health_router

from . import api, catalog, orders, reports, distributed
from .config import settings
from .deps import auth, db

configure_logging(settings.service_name, settings.log_level)
runtime = ServiceRuntime(settings, db)
runtime.consumer("proctoring.payments", [
    (EVENTS_EXCHANGE, "billing.payment.succeeded"), (EVENTS_EXCHANGE, "billing.payment.failed")
], orders.payment)
runtime.consumer("proctoring.invalidate", [
    (EVENTS_EXCHANGE, "identity.consent.revoked"), (EVENTS_EXCHANGE, "assessment.assignment.deleted"),
    (EVENTS_EXCHANGE, "assessment.assignment.students_removed"),
], orders.invalidate)
runtime.consumer("proctoring.prepare", [(COMMANDS_EXCHANGE, "proctoring.prepare")], orders.prepare)
runtime.consumer("proctoring.observations", [(COMMANDS_EXCHANGE, "proctoring.observations")], distributed.receive)
runtime.every("expire_orders", 60, orders.expire)


@asynccontextmanager
async def lifespan(_: FastAPI):
    async with db.sessionmaker() as session, session.begin():
        await catalog.seed(session)
    await runtime.start()
    yield
    await runtime.stop()


app = FastAPI(title="ТестМатика · ИИ-прокторинг", lifespan=lifespan,
              root_path=settings.root_path, openapi_url=settings.openapi_url)
install_error_handlers(app)
app.include_router(health_router(db))
app.include_router(distributed.router)


async def require_pilot(p: Principal = Depends(auth.principal)):
    if str(p.user_id) != settings.ai_pilot_teacher_id:
        raise ApiError(403, "pilot_closed", "ИИ-прокторинг недоступен")


app.include_router(api.router, dependencies=[Depends(require_pilot)])
app.include_router(reports.router, dependencies=[Depends(require_pilot)])
