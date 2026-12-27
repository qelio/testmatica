"""Локальная очередь. Канал модели — стандартные потоки процесса, без открытых портов Docker."""

import asyncio
import json
import sys
from datetime import UTC, datetime
from uuid import UUID

import httpx
from sqlalchemy import select

from . import analyzer, orders
from .config import MAC_MODEL, settings
from .deps import db, outbox
from .inference import INSTRUCTIONS
from .models import Estimate, Job, Order


async def decide(oid, approve):
    async with db.sessionmaker() as s, s.begin():
        row = await s.get(Order, oid, with_for_update=True)
        if (not row or str(row.teacher_id) != settings.ai_pilot_teacher_id or row.status != "queued"
                or row.expires_at <= datetime.now(UTC)):
            return False
        jobs = (await s.scalars(select(Job).where(Job.order_id == oid))).all()
        if not jobs or any(j.status != "waiting_mac" or j.model_version != MAC_MODEL for j in jobs):
            return False
        if not approve:
            await orders.cancel(s, row, "canceled")
        else:
            for job in jobs:
                job.status = "queued"
        await outbox.event(s, "proctoring.order." + ("approved" if approve else "rejected"),
                           {"order_id": str(oid)}, actor_id=row.teacher_id)
        return True


async def queue():
    async with db.sessionmaker() as s:
        rows = await s.execute(select(Order, Estimate.totals, Job.status, Job.available_at).join(
            Estimate, Estimate.id == Order.estimate_id).join(Job, Job.order_id == Order.id).where(
            Order.teacher_id == UUID(settings.ai_pilot_teacher_id), Order.status == "queued",
            Order.expires_at > datetime.now(UTC), Job.model_version == MAC_MODEL).order_by(Order.created_at))
        items = {}
        for order, totals, status, available in rows:
            item = items.setdefault(str(order.id), dict(id=str(order.id), title="Назначение " + str(order.assignment_id)[-8:],
                count=totals["attempts_count"], seconds=totals["recording_seconds"], checked=0, state="preparing"))
            if status == "waiting_mac":
                item["state"] = "waiting"
            if status == "completed":
                item["checked"] += 1
            if status == "prepared" or (status == "analyzing" and available <= datetime.now(UTC)):
                item["state"] = "ready"
        return list(items.values())


def emit(data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def compact(payload):
    """Идентификатор и время единственного кадра уже известны серверу."""
    form = payload["response_format"]["json_schema"]
    if form["name"] != "verdict":
        return
    schema = form["schema"]
    if schema["properties"]["observations"]["maxItems"] != 1:
        raise ValueError("Ожидался один кадр")
    fields = schema["$defs"]["Observation"]["properties"]
    ref = {k: fields[k]["enum"][0] for k in ("frame_id", "at_ms")}
    keep = ("application", "category", "action", "activity", "alongside", "external_digits", "method", "snippet")
    props = {"risk": schema["properties"]["risk"], **{k: fields[k] for k in keep}}
    props["risk"]["enum"] = ["clean", "questions", "insufficient"]
    form["schema"] = dict(type="object", properties=props, required=list(props), additionalProperties=False)
    prompt = payload["messages"][0]
    prompt["content"] = INSTRUCTIONS.replace(
        "Для каждого изображения верни одно наблюдение с точными frame_id и at_ms.",
        "Для одного кадра верни один объект. Таймкод и идентификатор добавит сервер.")
    prompt["content"] += """
Таблица, редактор кода, собственное поле ответа и само условие — normal.
Категория solutions только для видимого сайта готовых решений. Само задание в ТестМатике — other.
Видимое решение требует внешнего источника. Не додумывай его по одному открытому окну.
risk — clean при обычной работе, questions при признаках посторонней помощи, insufficient при нехватке данных.
Схема ответа ниже.
""" + json.dumps(form["schema"], ensure_ascii=False)
    payload["max_tokens"] = 384
    return ref


async def bridge(request):
    payload = json.loads(request.content)
    ref = compact(payload)
    emit({"inference": payload})
    response = await asyncio.to_thread(sys.stdin.readline)
    if not response:
        raise EOFError
    body = json.loads(response)
    if ref:
        message = body["choices"][0]["message"]
        item = json.loads(message["content"])
        risk = item.pop("risk")
        message["content"] = json.dumps(dict(risk=risk, explanation="Кадр",
            observations=[dict(**ref, description="Кадр", **item)]))
    return httpx.Response(200, json=body)


async def main(action, key=None):
    if settings.proctoring_mode != "mac" or not settings.ai_pilot_teacher_id:
        raise RuntimeError("Режим Mac выключен")
    if action == "list":
        emit(await queue())
    elif action in ("approve", "reject"):
        if not await decide(UUID(key), action == "approve"):
            raise ValueError("Заказ уже изменился")
    elif action == "run":
        settings.proctoring_vllm_url = "http://local.invalid/v1"
        settings.proctoring_vllm_model = MAC_MODEL
        await analyzer.once(UUID(key), httpx.MockTransport(bridge))
    else:
        raise ValueError("Неизвестная команда")


if __name__ == "__main__":
    asyncio.run(main(*sys.argv[1:]))
