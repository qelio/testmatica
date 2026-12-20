from collections import Counter, defaultdict
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.auth import Principal
from testmatica_common.errors import ApiError

from .. import realtime, relations, tickets
from ..deps import auth, billing, db, identity, media, outbox, redis
from ..models import (
    KIND_DEAL,
    KIND_SUPPORT,
    KIND_DIRECT,
    KIND_GROUP,
    Conversation,
    ConversationMember,
    Message,
    HiddenMessage,
    Person,
    PushDevice,
    RelGroup,
)
from ..schemas import ReactionChoice, Reactions
from ..schemas import Attachment, Contact, ConversationOut, DirectCreate, MessageCreate, MessageOut, ReadMark, Quote, MessageEdit

router = APIRouter(tags=["chat"])

DELETED_TEXT = "Сообщение удалено"
PREVIEW = 120


def _now() -> datetime:
    return datetime.now(UTC)


async def _names(session: AsyncSession, ids) -> dict[UUID, str]:
    ids = set(ids)
    if not ids:
        return {}
    return dict((await session.execute(select(Person.user_id, func.coalesce(Person.chat_name, Person.full_name)).where(Person.user_id.in_(ids)))).all())


def _visible(user_id: UUID):
    return ~select(HiddenMessage.message_id).where(
        HiddenMessage.user_id == user_id, HiddenMessage.message_id == Message.id
    ).exists()


async def _require_plus(uid: UUID):
    plans = await billing.post("/internal/plus", json={"user_ids": [str(uid)]})
    if plans.get(str(uid)) not in ("student", "basic"):
        raise ApiError(403, "plus_required", "Нужна подписка ТестМатика Plus")


def _reactions(msg: Message, uid: UUID) -> Reactions:
    return Reactions(counts=Counter(msg.reactions.values()), mine=msg.reactions.get(str(uid)),
                     version=msg.reaction_version)


def _message_out(m: Message, names: dict[UUID, str], urls: dict[str, str] | None = None,
                 viewer: UUID | None = None) -> MessageOut:
    deleted = m.deleted_at is not None
    urls = urls or {}
    return MessageOut(
        id=m.id,
        conversation_id=m.conversation_id,
        author_id=m.author_id,
        author_name=names.get(m.author_id, "Пользователь"),
        text=DELETED_TEXT if deleted else m.text,
        effect=None if deleted else m.effect,
        reactions=_reactions(m, viewer) if viewer and not deleted else Reactions(),
        attachments=[] if deleted else [Attachment(**a, url=urls.get(a["id"])) for a in m.attachments],
        is_announcement=m.is_announcement,
        is_system=m.is_system,
        deleted=deleted,
        created_at=m.created_at,
        edited_at=m.edited_at,
    )


async def _attachment_urls(messages) -> dict[str, str]:
    """Временные ссылки на вложения. Если media недоступен — чат работает, просто без ссылок."""
    ids = [a["id"] for m in messages if m.deleted_at is None for a in m.attachments]
    if not ids:
        return {}
    try:
        found = await media.post("/internal/files/urls", json={"file_ids": ids})
    except ApiError:
        return {}
    return {fid: f["url"] for fid, f in found.items()}


async def _membership(session: AsyncSession, conversation_id: UUID, user_id: UUID) -> tuple[Conversation, ConversationMember]:
    row = (
        await session.execute(
            select(Conversation, ConversationMember)
            .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
            .where(
                Conversation.id == conversation_id,
                ConversationMember.user_id == user_id,
                ConversationMember.left_at.is_(None),
            )
        )
    ).first()
    if row is None:
        raise ApiError(404, "conversation_not_found", "Чат не найден")
    return row[0], row[1]


async def _can_write(session: AsyncSession, conv: Conversation, user_id: UUID, other: UUID | None, peers: set[UUID] | None = None) -> bool:
    if conv.kind in (KIND_DEAL, KIND_SUPPORT):
        return True  # переговоры по заявке и поддержка — без привязки (решение №12)
    if conv.kind == KIND_DIRECT:
        # Переписка остаётся, но писать можно, только пока есть связь.
        return other is not None and await relations.can_message(session, user_id, other, peers)
    group = await session.get(RelGroup, conv.group_id)
    return group is not None and not group.archived


async def _other_members(session: AsyncSession, conversation_ids: list[UUID], user_id: UUID) -> dict[UUID, UUID]:
    """Собеседник в личных диалогах."""
    if not conversation_ids:
        return {}
    rows = await session.execute(
        select(ConversationMember.conversation_id, ConversationMember.user_id).where(
            ConversationMember.conversation_id.in_(conversation_ids), ConversationMember.user_id != user_id
        )
    )
    return dict(rows.all())


async def _serialize(session: AsyncSession, rows: list[tuple[Conversation, ConversationMember]], user_id: UUID) -> list[ConversationOut]:
    ids = [c.id for c, _ in rows]
    direct_ids = [c.id for c, _ in rows if c.kind in (KIND_DIRECT, KIND_DEAL)]
    others = await _other_members(session, direct_ids, user_id)
    peers = await relations.colleagues(session, user_id) if any(c.kind == KIND_DIRECT for c, _ in rows) else set()
    groups = {
        g.id: g
        for g in (
            await session.execute(select(RelGroup).where(RelGroup.id.in_([c.group_id for c, _ in rows if c.group_id])))
        ).scalars()
    }

    # Последнее сообщение каждого чата и закреплённые.
    last = {}
    if ids:
        ranked = (
            select(Message, func.row_number().over(partition_by=Message.conversation_id, order_by=Message.created_at.desc()).label("rn"))
            .where(Message.conversation_id.in_(ids), _visible(user_id))
            .subquery()
        )
        for m in (await session.execute(select(Message).join(ranked, ranked.c.id == Message.id).where(ranked.c.rn == 1))).scalars():
            last[m.conversation_id] = m
    pinned_ids = [c.pinned_message_id for c, _ in rows if c.pinned_message_id]
    pinned = {m.id: m for m in (await session.execute(select(Message).where(Message.id.in_(pinned_ids), _visible(user_id)))).scalars()} if pinned_ids else {}

    # Непрочитанные: чужие сообщения после last_read_at (или после вступления в чат).
    unread = {}
    if ids:
        since = func.coalesce(ConversationMember.last_read_at, ConversationMember.joined_at)
        q = (
            select(Message.conversation_id, func.count())
            .join(
                ConversationMember,
                and_(ConversationMember.conversation_id == Message.conversation_id, ConversationMember.user_id == user_id),
            )
            .where(
                Message.conversation_id.in_(ids),
                Message.author_id != user_id,
                _visible(user_id),
                Message.deleted_at.is_(None),
                Message.created_at > since,
            )
            .group_by(Message.conversation_id)
        )
        unread = dict((await session.execute(q)).all())

    names = await _names(
        session,
        set(others.values()) | {m.author_id for m in last.values()} | {m.author_id for m in pinned.values()},
    )
    result = []
    for conv, member in rows:
        other = others.get(conv.id)
        if conv.kind == KIND_GROUP and conv.group_id in groups:
            title = groups[conv.group_id].title
        elif conv.kind == KIND_DEAL:
            title = f"{names.get(other, 'Пользователь')} · {conv.title}"
        elif conv.kind == KIND_SUPPORT:
            title = conv.title or "Поддержка"
        else:
            title = names.get(other, "Пользователь")
        pin = pinned.get(conv.pinned_message_id) if conv.pinned_message_id else None
        result.append(
            ConversationOut(
                id=conv.id,
                kind=conv.kind,
                title=title,
                group_id=conv.group_id,
                other_user_id=other,
                my_role=member.role,
                muted=member.muted,
                can_write=await _can_write(session, conv, user_id, other, peers),
                unread=unread.get(conv.id, 0),
                last_message=_message_out(last[conv.id], names) if conv.id in last else None,
                pinned=_message_out(pin, names) if pin and pin.deleted_at is None else None,
                last_message_at=last[conv.id].created_at if conv.id in last else None,
            )
        )
    return result


@router.get("/conversations", response_model=list[ConversationOut])
async def list_conversations(
    principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> list[ConversationOut]:
    rows = (
        await session.execute(
            select(Conversation, ConversationMember)
            .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
            .where(ConversationMember.user_id == principal.user_id, ConversationMember.left_at.is_(None))
            # Групповые чаты видны сразу; личные — когда в них появилось первое сообщение.
            .where(or_(Conversation.kind == KIND_GROUP, Conversation.last_message_at.is_not(None)))
            .order_by(Conversation.last_message_at.desc().nulls_last(), Conversation.created_at.desc())
        )
    ).all()
    return await _serialize(session, [(c, m) for c, m in rows], principal.user_id)


@router.get("/conversations/{conversation_id}", response_model=ConversationOut)
async def get_conversation(
    conversation_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> ConversationOut:
    conv, member = await _membership(session, conversation_id, principal.user_id)
    return (await _serialize(session, [(conv, member)], principal.user_id))[0]


@router.get("/contacts", response_model=list[Contact])
async def list_contacts(
    principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> list[Contact]:
    return [Contact(id=i, full_name=n, relation=r) for i, n, r in await relations.contacts(session, principal.user_id)]


@router.post("/conversations/direct", response_model=ConversationOut)
async def open_direct(
    body: DirectCreate, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> ConversationOut:
    """Открыть (или создать) личный диалог с пользователем, с которым есть связь."""
    me, other = principal.user_id, body.user_id
    if not await relations.can_message(session, me, other):
        raise ApiError(403, "not_allowed", "Написать можно только своим коллегам, педагогам, ученикам и одногруппникам")
    pair_key = ":".join(sorted((str(me), str(other))))
    await session.execute(
        insert(Conversation).values(kind=KIND_DIRECT, pair_key=pair_key).on_conflict_do_nothing(index_elements=["pair_key"])
    )
    conv = (await session.execute(select(Conversation).where(Conversation.pair_key == pair_key))).scalar_one()
    for uid in (me, other):
        await session.execute(
            insert(ConversationMember)
            .values(conversation_id=conv.id, user_id=uid, role="member", joined_at=conv.created_at or _now())
            .on_conflict_do_nothing()
        )
    await session.commit()
    conv, member = await _membership(session, conv.id, me)
    return (await _serialize(session, [(conv, member)], me))[0]


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageOut])
async def list_messages(
    conversation_id: UUID,
    before: datetime | None = None,
    q: str = Query("", max_length=200),
    limit: int = Query(50, ge=1, le=100),
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> list[MessageOut]:
    """Сообщения от новых к старым; для подгрузки истории передайте before = время самого старого."""
    await _membership(session, conversation_id, principal.user_id)
    query = select(Message).where(Message.conversation_id == conversation_id, _visible(principal.user_id))
    if q.strip():
        query = query.where(Message.deleted_at.is_(None), Message.text.icontains(q.strip(), autoescape=True))
    if before is not None:
        query = query.where(Message.created_at < before)
    rows = (await session.execute(query.order_by(Message.created_at.desc()).limit(limit))).scalars().all()
    reply_ids = {m.reply_to for m in rows if m.reply_to and not m.deleted_at}
    originals = {m.id: m for m in await session.scalars(select(Message).where(
        Message.conversation_id == conversation_id, Message.id.in_(reply_ids), _visible(principal.user_id)
    ))} if reply_ids else {}
    names = await _names(session, {m.author_id for m in [*rows, *originals.values()]})
    urls = await _attachment_urls(rows)
    result = []
    for m in rows:
        item = _message_out(m, names, urls, principal.user_id)
        if not item.deleted and m.reply_to in originals:
            item.reply = _quote(originals[m.reply_to], names)
        result.append(item)
    return result


def _quote(m: Message, names: dict) -> Quote:
    return Quote(id=m.id, author_name=names.get(m.author_id, "Пользователь"),
                 text=DELETED_TEXT if m.deleted_at else (m.text or "Вложение")[:180])


@router.post("/conversations/{conversation_id}/messages", response_model=MessageOut, status_code=201)
async def send_message(
    conversation_id: UUID,
    body: MessageCreate,
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> MessageOut:
    conv, member = await _membership(session, conversation_id, principal.user_id)
    others = await _other_members(session, [conv.id], principal.user_id) if conv.kind in (KIND_DIRECT, KIND_DEAL) else {}
    if not await _can_write(session, conv, principal.user_id, others.get(conv.id)):
        raise ApiError(403, "read_only", "В этот чат больше нельзя писать")
    if body.effect:
        await _require_plus(principal.user_id)
    if body.announcement and (conv.kind != KIND_GROUP or member.role != "teacher"):
        raise ApiError(403, "forbidden", "Объявления публикует педагог в групповом чате")

    original = await session.scalar(select(Message).where(Message.id == body.reply_to, _visible(principal.user_id))) if body.reply_to else None
    if body.reply_to and (not original or original.conversation_id != conv.id or original.deleted_at):
        raise ApiError(404, "message_not_found", "Исходное сообщение недоступно")
    attachments = []
    if body.attachment_ids:
        # media проверит, что файлы загрузил сам автор и именно как вложения в чат.
        claimed = await media.post(
            "/internal/files/claim",
            json={
                "owner_id": str(principal.user_id),
                "purpose": "chat_attachment",
                "file_ids": [str(i) for i in body.attachment_ids],
                "claimed_by": "chat",
            },
        )
        attachments = [{k: f[k] for k in ("id", "filename", "mime", "size")} for f in claimed]
        for item in attachments:
            kind = body.attachment_kinds.get(UUID(item["id"]))
            if kind in ("photo", "voice") and not item["mime"].startswith("image/" if kind == "photo" else "audio/"):
                raise ApiError(422, "attachment_kind", "Формат вложения не соответствует способу отправки")
            if kind:
                item["kind"] = kind
    msg = Message(
        conversation_id=conv.id,
        author_id=principal.user_id,
        text=body.text,
        reply_to=body.reply_to,
        attachments=attachments,
        is_announcement=body.announcement,
        effect=body.effect,
        created_at=_now(),
    )
    session.add(msg)
    await session.flush()
    conv.last_message_at = msg.created_at
    if body.announcement:
        conv.pinned_message_id = msg.id
    if conv.kind == KIND_SUPPORT:
        await tickets.on_message(session, conv.id, principal)

    recipients = list(
        (
            await session.execute(
                select(ConversationMember.user_id).where(
                    ConversationMember.conversation_id == conv.id,
                    ConversationMember.user_id != principal.user_id,
                    ConversationMember.left_at.is_(None),
                )
            )
        ).scalars()
    )
    names = await _names(session, [principal.user_id, original.author_id] if original else [principal.user_id])
    out = _message_out(msg, names, await _attachment_urls([msg]))
    if original:
        out.reply = _quote(original, names)
    if conv.kind == KIND_GROUP:
        title = (await session.get(RelGroup, conv.group_id)).title
    elif conv.kind == KIND_SUPPORT and conv.title:
        title = conv.title  # «Обращение: …» / «Спор по отзыву · …» — видно, о чём переписка
    else:
        title = out.author_name

    # В аудит — только факт, без текста. Текст — в команде уведомлений (она не попадает в аудит).
    await outbox.event(
        session,
        "chat.message.created",
        {"message_id": str(msg.id), "conversation_id": str(conv.id), "kind": conv.kind, "announcement": body.announcement},
        actor_id=principal.user_id,
    )
    notify = list(await session.scalars(select(ConversationMember.user_id).where(
        ConversationMember.conversation_id == conv.id, ConversationMember.user_id.in_(recipients),
        ConversationMember.muted.is_(False),
    )))
    if notify:
        # Повторная попытка отправки касается только одного устройства.
        devices = await session.execute(select(PushDevice.user_id, PushDevice.fingerprint()).where(
            PushDevice.user_id.in_(notify),
        ))
        for owner, fingerprint in devices:
            await outbox.command(session, queue="chat.push", type="chat.push.send",
                                 data={"message_id": str(msg.id), "owner": str(owner), "device": fingerprint})
        text = body.text or "📎 " + ", ".join(a["filename"] for a in attachments)
        preview = text if len(text) <= PREVIEW else text[: PREVIEW - 1] + "…"
        await outbox.command(
            session,
            queue="notification.inapp",
            type="notification.inapp.send",
            data={
                "user_ids": [str(u) for u in notify],
                "kind": "announcement" if body.announcement else "message",
                "title": f"Объявление: {title}" if body.announcement else f"Новое сообщение: {title}",
                "body": preview if conv.kind in (KIND_DIRECT, KIND_DEAL) or body.announcement else f"{out.author_name}: {preview}",
                "payload": {"conversation_id": str(conv.id)},
                # Одно непрочитанное уведомление на чат, а не на каждое сообщение.
                "coalesce_key": None if body.announcement else f"chat:{conv.id}",
            },
            actor_id=principal.user_id,
        )
    await session.commit()
    hidden = set(await session.scalars(select(HiddenMessage.user_id).where(
        HiddenMessage.message_id == original.id, HiddenMessage.user_id.in_(recipients)
    ))) if original else set()
    payload = {"type": "message", "conversation_id": str(conv.id), "message": out.model_dump(mode="json")}
    await realtime.publish([uid for uid in [*recipients, principal.user_id] if uid not in hidden], payload)
    if hidden:
        await realtime.publish(list(hidden), {**payload, "message": {**payload["message"], "reply": None}})
    return out


@router.post("/conversations/{conversation_id}/read", status_code=204)
async def mark_read(
    conversation_id: UUID,
    body: ReadMark,
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> None:
    await _receipt(session, conversation_id, principal.user_id, body, True)


@router.delete("/conversations/{conversation_id}/pin", status_code=204)
async def unpin(
    conversation_id: UUID, principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> None:
    conv, member = await _membership(session, conversation_id, principal.user_id)
    if member.role != "teacher":
        raise ApiError(403, "forbidden", "Открепить объявление может педагог")
    conv.pinned_message_id = None
    await session.commit()
    await realtime.publish(await _members(session, conv.id), {"type": "pinned", "conversation_id": str(conv.id), "message": None})


@router.delete("/messages/{message_id}", status_code=204)
async def delete_message(
    message_id: UUID, scope: Literal["me", "all"] = "all", principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)
) -> None:
    msg = await session.get(Message, message_id, with_for_update=True)
    if msg is None or msg.is_system or (scope == "all" and (msg.author_id != principal.user_id or msg.deleted_at is not None)):
        raise ApiError(404, "message_not_found", "Сообщение не найдено")
    conv, _ = await _membership(session, msg.conversation_id, principal.user_id)
    if scope == "me":
        await session.execute(insert(HiddenMessage).values(
            user_id=principal.user_id, message_id=msg.id
        ).on_conflict_do_nothing())
        await session.commit()
        await realtime.publish([principal.user_id], {"type": "refresh", "conversation_id": str(conv.id)})
        return
    msg.deleted_at = _now()
    msg.reactions = {}
    msg.effect = None
    if conv.pinned_message_id == msg.id:
        conv.pinned_message_id = None
    await outbox.event(
        session,
        "chat.message.deleted",
        {"message_id": str(msg.id), "conversation_id": str(conv.id)},
        actor_id=principal.user_id,
    )
    await session.commit()
    members = (
        await session.execute(
            select(ConversationMember.user_id).where(
                ConversationMember.conversation_id == conv.id, ConversationMember.left_at.is_(None)
            )
        )
    ).scalars()
    await realtime.publish(
        list(members),
        {"type": "deleted", "conversation_id": str(conv.id), "message_id": str(msg.id)},
    )


@router.get("/conversations/{conversation_id}/attachments/{file_id}", response_model=Attachment)
async def attachment(
    conversation_id: UUID,
    file_id: UUID,
    principal: Principal = Depends(auth.principal),
    session: AsyncSession = Depends(db.session),
) -> Attachment:
    """Свежая ссылка на вложение (если старая истекла). Только участникам чата."""
    await _membership(session, conversation_id, principal.user_id)
    msg = (
        await session.execute(
            select(Message).where(
                Message.conversation_id == conversation_id,
                Message.deleted_at.is_(None),
                _visible(principal.user_id),
                Message.attachments.contains([{"id": str(file_id)}]),
            )
        )
    ).scalars().first()
    if msg is None:
        raise ApiError(404, "attachment_not_found", "Вложение не найдено")
    meta = next(a for a in msg.attachments if a["id"] == str(file_id))
    urls = await _attachment_urls([msg])
    return Attachment(**meta, url=urls.get(str(file_id)))


async def _members(session, cid):
    return list(await session.scalars(select(ConversationMember.user_id).where(
        ConversationMember.conversation_id == cid, ConversationMember.left_at.is_(None))))


async def _receipt(session, cid, uid, body, read):
    await _membership(session, cid, uid)
    if body.at and not body.at.tzinfo:
        raise ApiError(422, "timezone_required", "Укажите часовой пояс")
    at = min(body.at, _now()) if body.at else _now()
    field = ConversationMember.last_read_at if read else ConversationMember.delivered_at
    # Параллельные вкладки не должны сдвигать отметку назад.
    changed = await session.scalar(update(ConversationMember).where(
        ConversationMember.conversation_id == cid, ConversationMember.user_id == uid,
        or_(field.is_(None), field < at),
    ).values({field: at}).returning(ConversationMember.user_id))
    if changed:
        ids = await _members(session, cid)
        await session.commit()
        await realtime.publish(ids, {"type": "receipt", "conversation_id": cid, "user_id": uid,
                                     "read": read, "at": at.isoformat()})


@router.post("/conversations/{conversation_id}/delivered", status_code=204)
async def delivered(conversation_id: UUID, body: ReadMark, principal: Principal = Depends(auth.principal),
                    session: AsyncSession = Depends(db.session)):
    await _receipt(session, conversation_id, principal.user_id, body, False)


@router.get("/conversations/{conversation_id}/participants")
async def participants(conversation_id: UUID, principal: Principal = Depends(auth.principal),
                       session: AsyncSession = Depends(db.session)):
    await _membership(session, conversation_id, principal.user_id)
    rows = (await session.scalars(select(ConversationMember).where(
        ConversationMember.conversation_id == conversation_id, ConversationMember.left_at.is_(None),
        ConversationMember.user_id != principal.user_id))).all()
    names = await _names(session, [m.user_id for m in rows])
    return [{"id": m.user_id, "name": names.get(m.user_id, "Пользователь"), "joined_at": m.joined_at,
             "read_at": m.last_read_at, "delivered_at": m.delivered_at} for m in rows]


@router.get("/presence")
async def presence(principal: Principal = Depends(auth.principal), session: AsyncSession = Depends(db.session)):
    # Клиент не может запросить произвольный идентификатор.
    ids = [str(principal.user_id), *[str(uid) for uid, _, _ in await relations.contacts(session, principal.user_id)]]
    result = {}
    for i in range(0, len(ids), 200):
        result.update(await identity.post("/internal/users/presence", json={"user_ids": ids[i:i + 200]}))
    now = _now()
    return {uid: {"at": at, "online": bool(at and (now - datetime.fromisoformat(at)).total_seconds() < 60)}
            for uid, at in result.items()}


@router.put("/conversations/{conversation_id}/mute", status_code=204)
async def mute(conversation_id: UUID, muted: bool, principal: Principal = Depends(auth.principal),
               session: AsyncSession = Depends(db.session)):
    _, member = await _membership(session, conversation_id, principal.user_id)
    member.muted = muted
    await session.commit()


@router.post("/conversations/{conversation_id}/typing", status_code=204)
async def typing(conversation_id: UUID, principal: Principal = Depends(auth.principal),
                 session: AsyncSession = Depends(db.session)):
    uid = principal.user_id
    conv, _ = await _membership(session, conversation_id, uid)
    others = await _other_members(session, [conv.id], uid)
    if not await _can_write(session, conv, uid, others.get(conv.id)):
        raise ApiError(403, "read_only", "Чат доступен только для чтения")
    if await redis.set(f"typing:{conv.id}:{uid}", "1", ex=2, nx=True):
        names = await _names(session, [uid])
        await realtime.publish([u for u in await _members(session, conv.id) if u != uid],
                               {"type": "typing", "conversation_id": conv.id, "name": names.get(uid, "Собеседник")})


@router.patch("/messages/{message_id}", status_code=204)
async def edit_message(message_id: UUID, body: MessageEdit, principal: Principal = Depends(auth.principal),
                       session: AsyncSession = Depends(db.session)):
    msg = await session.get(Message, message_id, with_for_update=True)
    if not msg or msg.author_id != principal.user_id or msg.deleted_at or msg.is_system:
        raise ApiError(404, "message_not_found", "Сообщение не найдено")
    conv, _ = await _membership(session, msg.conversation_id, principal.user_id)
    others = await _other_members(session, [conv.id], principal.user_id)
    if not await _can_write(session, conv, principal.user_id, others.get(conv.id)):
        raise ApiError(403, "read_only", "Чат доступен только для чтения")
    if not body.text.strip():
        raise ApiError(422, "empty", "Введите текст сообщения")
    msg.text, msg.edited_at = body.text.strip(), _now()
    await outbox.event(session, "chat.message.edited", {"message_id": str(msg.id), "conversation_id": str(conv.id)},
                       actor_id=principal.user_id)
    hidden = set(await session.scalars(select(HiddenMessage.user_id).where(HiddenMessage.message_id == msg.id)))
    ids = [uid for uid in await _members(session, conv.id) if uid not in hidden]
    await session.commit()
    await realtime.publish(ids, {"type": "edited", "conversation_id": conv.id, "message_id": msg.id,
                                 "text": msg.text, "edited_at": msg.edited_at.isoformat()})


@router.put("/messages/{message_id}/reaction")
async def react(message_id: UUID, body: ReactionChoice, principal: Principal = Depends(auth.principal),
                session: AsyncSession = Depends(db.session)) -> Reactions:
    uid = principal.user_id
    if body.emoji:
        await _require_plus(uid)
    msg = await session.scalar(select(Message).where(
        Message.id == message_id, _visible(uid), Message.deleted_at.is_(None), ~Message.is_system
    ).with_for_update())
    if not msg:
        raise ApiError(404, "message_not_found", "Сообщение недоступно")
    conv, _ = await _membership(session, msg.conversation_id, uid)
    others = await _other_members(session, [conv.id], uid)
    if not await _can_write(session, conv, uid, others.get(conv.id)):
        raise ApiError(403, "read_only", "Чат доступен только для чтения")
    if msg.reactions.get(str(uid)) == body.emoji:
        return _reactions(msg, uid)
    updated = dict(msg.reactions)
    if body.emoji:
        updated[str(uid)] = body.emoji
    else:
        updated.pop(str(uid), None)
    msg.reactions = updated
    msg.reaction_version += 1
    result = _reactions(msg, uid)
    data = {"message_id": str(msg.id), "conversation_id": str(conv.id)}
    await outbox.event(session, "chat.message.reacted", data, actor_id=uid)
    hidden = set(await session.scalars(select(HiddenMessage.user_id).where(HiddenMessage.message_id == msg.id)))
    # Участник видит только счётчики и собственную реакцию.
    groups = defaultdict(list)
    for member in await _members(session, conv.id):
        if member not in hidden:
            groups[updated.get(str(member))].append(member)
    await session.commit()
    for mine, recipients in groups.items():
        await realtime.publish(recipients, {"type": "reaction", **data,
                                            "reactions": {**result.model_dump(), "mine": mine}})
    return result
