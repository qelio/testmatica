"""Управление одной ВМ проекта через Keystone v3 и Nova v2.1."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings

AUTH = "https://api.immers.cloud:5000/v3/auth/tokens"
NOVA = "https://api.immers.cloud:8774/v2.1"
PARKED = "SHELVED_OFFLOADED"


class Cloud(BaseSettings):
    model_config = {"hide_input_in_errors": True}
    immers_project_id: UUID
    immers_owner: UUID
    immers_user: str = ""
    immers_password: SecretStr = SecretStr("")
    immers_app_id: str = ""
    immers_app_secret: SecretStr = SecretStr("")
    immers_flavor_id: UUID
    immers_image_id: UUID
    immers_network_id: UUID
    immers_key_name: str = Field(min_length=1)
    immers_hour_kop: int = Field(default=0, ge=0)
    immers_extras_kop: int = Field(default=0, ge=0)
    immers_limit_kop: int = Field(default=0, ge=0, le=30000)
    immers_max_minutes: int = Field(default=60, ge=20, le=120)
    immers_budget_confirmed: bool = False

    @property
    def name(self):
        return "testmatica-gpu-" + str(self.immers_owner)

    def reserve(self):
        # Резервируем также пять минут на освобождение и весь подтверждённый запас на хранение.
        cost = (self.immers_hour_kop * (self.immers_max_minutes + 5) + 59) // 60 + self.immers_extras_kop
        if not (self.immers_budget_confirmed and self.immers_hour_kop and self.immers_extras_kop
                and cost <= self.immers_limit_kop):
            raise ValueError("Нет подтверждённого тарифа, лимита или запаса на хранение")
        return cost


class Nova:
    def __init__(self, config, client):
        self.cfg = config
        self.client = client
        self.token = ""
        self.expires = datetime.min.replace(tzinfo=UTC)

    async def login(self):
        c = self.cfg
        if c.immers_app_id and c.immers_app_secret.get_secret_value():
            auth = dict(identity=dict(methods=["application_credential"], application_credential=dict(
                id=c.immers_app_id, secret=c.immers_app_secret.get_secret_value())))
        elif c.immers_user and c.immers_password.get_secret_value():
            user = dict(name=c.immers_user, password=c.immers_password.get_secret_value(), domain={"id": "default"})
            auth = dict(identity=dict(methods=["password"], password=dict(user=user)),
                        scope=dict(project=dict(id=str(c.immers_project_id))))
        else:
            raise ValueError("Нет реквизитов API")
        response = await self.client.post(AUTH, json={"auth": auth})
        response.raise_for_status()
        token = response.json()["token"]
        if UUID(token["project"]["id"]) != c.immers_project_id:
            raise ValueError("Неверный проект")
        self.expires = datetime.fromisoformat(token["expires_at"])
        self.token = response.headers["X-Subject-Token"]

    async def request(self, method, path, **kwargs):
        if self.expires <= datetime.now(UTC) + timedelta(minutes=2):
            await self.login()
        response = await self.client.request(method, NOVA + path, headers={"X-Auth-Token": self.token}, **kwargs)
        if response.status_code == 401:
            self.expires = datetime.min.replace(tzinfo=UTC)
        response.raise_for_status()
        return response

    def owned(self, row):
        return (row["name"] == self.cfg.name and UUID(row["tenant_id"]) == self.cfg.immers_project_id
                and row["metadata"].get("tm_owner") == str(self.cfg.immers_owner))

    async def servers(self):
        response = await self.request("GET", "/servers/detail", params={"name": "^" + self.cfg.name + "$"})
        data = response.json()
        if data.get("servers_links") or any(not self.owned(r) for r in data["servers"]):
            raise ValueError("Состав проекта не подтверждён")
        return data["servers"]

    async def create(self, metadata):
        c = self.cfg
        server = dict(name=c.name, imageRef=str(c.immers_image_id), flavorRef=str(c.immers_flavor_id),
                      key_name=c.immers_key_name, networks=[{"uuid": str(c.immers_network_id)}],
                      min_count=1, max_count=1, metadata=metadata)
        response = await self.request("POST", "/servers", json={"server": server})
        return UUID(response.json()["server"]["id"])

    async def mark(self, server, metadata):
        if not self.owned(server):
            raise ValueError("Чужая ВМ")
        await self.request("POST", f"/servers/{UUID(server['id'])}/metadata", json={"metadata": metadata})

    async def action(self, server, action):
        if not self.owned(server) or action not in ("shelve", "unshelve", "shelveOffload"):
            raise ValueError("Операция запрещена")
        await self.request("POST", f"/servers/{UUID(server['id'])}/action", json={action: None})

    async def park(self, server):
        if server["status"] != PARKED and not server.get("OS-EXT-STS:task_state"):
            await self.action(server, "shelveOffload" if server["status"] == "SHELVED" else "shelve")


def client():
    return httpx.AsyncClient(timeout=10, trust_env=False, follow_redirects=False)
