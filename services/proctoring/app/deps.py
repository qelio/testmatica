from testmatica_common.auth import Auth, TokenVerifier
from testmatica_common.db import Database
from testmatica_common.internal import InternalClient
from testmatica_common.messaging import Outbox

from .config import settings

db = Database(settings.database_url)
auth = Auth(TokenVerifier(settings.jwt_issuer, settings.jwt_audience, jwks_url=settings.jwks_url))
outbox = Outbox(producer=settings.service_name)

assessment = InternalClient("http://assessment:8000", settings.internal_token)
video = InternalClient("http://video:8000", settings.internal_token)
identity = InternalClient("http://identity:8000", settings.internal_token)
billing = InternalClient("http://billing:8000", settings.internal_token)
media = InternalClient("http://media:8000", settings.internal_token, timeout=30)
