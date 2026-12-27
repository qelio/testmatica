"""Импорт через служебную команду assessment, без открытого массового API."""

import asyncio
from datetime import UTC, datetime
import json
import sys
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func, select

from app.api.tasks import _apply
from app.config import settings
from app.deps import auth, db, outbox
from app.models import BankEntry, Exam, PUBLISHED, Task, TaskProfile, Topic
from app.schemas import TaskIn
from .package import LIMITS, VERSION, digest, encode, validate


def identifier(key):
    return uuid5(NAMESPACE_URL, f"https://testmatica.ru/bank/{VERSION}/{key}")


def signature(row):
    return digest(encode(row))


def body_for(row, exam, item, topic_id, files):
    text = row["task"]["statement"]
    links = []
    for f in row["files"]:
        file_id = UUID(files[f["sha256"]])
        prefix = "!" if f["name"].lower().endswith((".png", ".jpg")) else ""
        links.append(f"{prefix}[{f['name']}](/api/media/files/{file_id}/content)")
    if links:
        text += "\n\n" + "\n\n".join(links)
    return TaskIn.model_validate(
        {
            **row["task"],
            "statement": text,
            "topic_id": topic_id,
            "subject_name": exam.subject_name,
            "subject_id": exam.subject_id,
            "exam_item_ids": [item.id],
            "tags": ["шаблон:" + row["family"]],
        }
    )


async def install(session, principal, rows, files, apply):
    if not principal.has_any("admin"):
        raise ValueError("Требуется роль администратора")
    validate(rows)
    await session.execute(select(func.pg_advisory_xact_lock(identifier("install").int % 2**63)))
    catalog = {}
    for exam in await session.scalars(
        select(Exam).where(Exam.subject_name.in_(["Информатика", "Информатика и ИКТ"]))
    ):
        if exam.kind in catalog:
            raise ValueError("Неоднозначный каталог экзаменов")
        catalog[exam.kind] = exam
    targets = {}
    for kind, last in LIMITS.items():
        exam = catalog[kind]
        if sorted(t.number for t in exam.items) != list(range(1, last + 1)):
            raise ValueError("Проверьте нумерацию " + kind)
        for t in exam.items:
            targets[f"{kind}-{t.number:02}"] = exam, t
    keys = [identifier(r["key"]) for r in rows]
    stored = {
        t.id: t
        for t in await session.execute(
            select(
                Task.id,
                Task.status,
                Task.updated_at,
                Task.exam_item_ids,
                BankEntry.digest,
                BankEntry.original_update,
            )
            .outerjoin(BankEntry, BankEntry.task_id == Task.id)
            .where(Task.id.in_(keys))
            .with_for_update(of=Task)
        )
    }
    pending = []
    for row, tid in zip(rows, keys):
        exam, item = targets[row["key"][:6]]
        if tid in stored:
            t = stored[tid]
            if (
                signature(row) != t.digest
                or t.exam_item_ids != [item.id]
                or t.status != PUBLISHED
                or t.updated_at != t.original_update
            ):
                raise ValueError("Существующая карточка отличается, не перезаписываем " + row["key"])
            continue
        placeholder = {f["sha256"]: str(UUID(int=0)) for f in row["files"]}
        body_for(row, exam, item, None, files if apply else placeholder)
        pending.append((row, tid, exam, item))
    report = dict(
        existing=len(stored),
        new=len(pending),
        assets=sorted({f["sha256"] for r, *_ in pending for f in r["files"]}),
    )
    if not apply or not pending:
        return report
    topics = {}
    for kind, exam in catalog.items():
        name = ("ЕГЭ" if kind == "ege" else "ОГЭ") + " · Информатика"
        section = await session.scalar(
            select(Topic).where(
                Topic.subject_id == exam.subject_id, Topic.parent_id.is_(None), Topic.title == name
            )
        )
        if not section:
            section = Topic(
                subject_id=exam.subject_id, subject_name=exam.subject_name, title=name, position=100
            )
            session.add(section)
            await session.flush()
        for item in exam.items:
            label = f"№{item.number}. {item.title}"
            topic = await session.scalar(
                select(Topic).where(Topic.parent_id == section.id, Topic.title == label)
            )
            if not topic:
                topic = Topic(
                    parent_id=section.id,
                    subject_id=exam.subject_id,
                    subject_name=exam.subject_name,
                    title=label,
                    position=item.number,
                )
                session.add(topic)
                await session.flush()
            topics[item.id] = topic.id
    now = datetime.now(UTC)
    for row, tid, exam, item in pending:
        body = body_for(row, exam, item, topics[item.id], files)
        task = Task(id=tid, owner_id=principal.user_id, status=PUBLISHED, published_at=now)
        await _apply(session, task, body)
        session.add(task)
        await session.flush()
        # Разметка задана алгоритмом построения условия. Не ставим тысячи запросов к модели.
        session.add(
            BankEntry(
                task_id=tid,
                edition=VERSION,
                key=row["key"],
                digest=signature(row),
                original_update=task.updated_at,
            )
        )
        session.add(
            TaskProfile(
                task_id=tid, item_id=item.id, skills=row["skills"], source="author", files=len(row["files"])
            )
        )
        data = {"task_id": str(tid), "type": task.type}
        await outbox.event(session, "assessment.task.created", data, actor_id=principal.user_id)
        await outbox.event(
            session,
            "assessment.task.published",
            data | {"author_id": str(principal.user_id), "title": task.title},
            actor_id=principal.user_id,
        )
    return report


async def run():
    data = json.load(sys.stdin)
    if data["environment"] != settings.environment or data["version"] != VERSION:
        raise ValueError("Проверьте окружение и версию")
    principal = await auth.principal(HTTPAuthorizationCredentials(scheme="Bearer", credentials=data["token"]))
    async with db.sessionmaker() as s, s.begin():
        report = await install(s, principal, data["rows"], data["files"], data["apply"])
    print(json.dumps(report))


if __name__ == "__main__":
    asyncio.run(run())
