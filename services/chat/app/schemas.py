from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from .config import settings


AttachmentKind = Literal["file", "photo", "voice"]


Effect = Literal["hearts", "stars", "confetti", "fire"]
Emoji = Literal["❤️", "👍", "🔥", "😂", "👏", "🤯"]


class ReactionChoice(BaseModel):
    emoji: Emoji | None


class Reactions(BaseModel):
    counts: dict[Emoji, int] = Field(default_factory=dict)
    mine: Emoji | None = None
    version: int = 0


class MessageCreate(BaseModel):
    effect: Effect | None = None
    reply_to: UUID | None = None
    text: str = Field("", max_length=settings.message_max_length)
    attachment_kinds: dict[UUID, AttachmentKind] = Field(default_factory=dict, max_length=settings.max_attachments)
    attachment_ids: list[UUID] = Field(default_factory=list, max_length=settings.max_attachments)
    announcement: bool = Field(False, description="Объявление в групповом чате (только педагог) — закрепляется")

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def _not_empty(self) -> "MessageCreate":
        if not self.attachment_kinds.keys() <= set(self.attachment_ids):
            raise ValueError("Неизвестное вложение")
        if not self.text and not self.attachment_ids:
            raise ValueError("Пустое сообщение")
        return self


class Attachment(BaseModel):
    kind: AttachmentKind | None = None
    id: UUID
    filename: str
    mime: str
    size: int
    url: str | None = Field(None, description="Временная ссылка на скачивание")


class Quote(BaseModel):
    id: UUID
    author_name: str
    text: str


class MessageEdit(BaseModel):
    text: str = Field(min_length=1, max_length=settings.message_max_length)


class MessageOut(BaseModel):
    effect: Effect | None = None
    reactions: Reactions = Field(default_factory=Reactions)
    reply: Quote | None = None
    edited_at: datetime | None = None
    id: UUID
    conversation_id: UUID
    author_id: UUID
    author_name: str
    text: str
    attachments: list[Attachment]
    is_announcement: bool
    is_system: bool = False
    deleted: bool
    created_at: datetime


class ConversationOut(BaseModel):
    id: UUID
    kind: str
    title: str
    group_id: UUID | None
    other_user_id: UUID | None = Field(description="Собеседник в личном диалоге")
    muted: bool = False
    my_role: str
    can_write: bool
    unread: int
    last_message: MessageOut | None
    pinned: MessageOut | None
    last_message_at: datetime | None


class DirectCreate(BaseModel):
    user_id: UUID


class ReadMark(BaseModel):
    at: datetime | None = Field(None, description="До какого момента прочитано; по умолчанию — сейчас")


class Contact(BaseModel):
    id: UUID
    full_name: str
    relation: str
