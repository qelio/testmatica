from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from testmatica_common.messaging import messaging_tables


class Base(DeclarativeBase):
    pass


outbox, inbox = messaging_tables(Base.metadata)


class Correction(Base):
    __tablename__ = "corrections"
    attempt: Mapped[UUID] = mapped_column(primary_key=True)
    task: Mapped[UUID] = mapped_column(primary_key=True)
    author: Mapped[UUID]
    method: Mapped[str] = mapped_column(String(160))
    updated: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Label(Base):
    __tablename__ = "lab_labels"
    reviewer: Mapped[UUID] = mapped_column(primary_key=True)
    scenario: Mapped[str] = mapped_column(String(60), primary_key=True)
    expected: Mapped[str] = mapped_column(String(30))


class Technique(Base):
    """Только словарные названия учебных инструментов и способов, без кадров и текста."""
    __tablename__ = "techniques"
    attempt: Mapped[UUID] = mapped_column(primary_key=True)
    task: Mapped[UUID] = mapped_column(primary_key=True)
    consent: Mapped[UUID] = mapped_column(index=True)
    tools: Mapped[list[dict]] = mapped_column(JSONB)
