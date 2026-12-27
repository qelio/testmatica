from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Index, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from testmatica_common.ids import uuid7
from testmatica_common.messaging import messaging_tables


class Base(DeclarativeBase):
    pass


outbox, inbox = messaging_tables(Base.metadata)
stamp = DateTime(timezone=True)


class Device(Base):
    __tablename__ = "devices"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    owner: Mapped[UUID] = mapped_column(index=True)
    name: Mapped[str]
    secret_hash: Mapped[str] = mapped_column(unique=True)
    chip: Mapped[str] = mapped_column(default="")
    ram: Mapped[int] = mapped_column(default=0)
    version: Mapped[str] = mapped_column(default="")
    seen: Mapped[datetime | None] = mapped_column(stamp)
    network: Mapped[bool] = mapped_column(default=False)
    auto: Mapped[bool] = mapped_column(default=False)
    paused: Mapped[bool] = mapped_column(default=False)
    revoked: Mapped[bool] = mapped_column(default=False)


class Batch(Base):
    __tablename__ = "batches"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    owner: Mapped[UUID]
    scope: Mapped[str]
    created: Mapped[datetime] = mapped_column(stamp, server_default=func.now())
    expires: Mapped[datetime] = mapped_column(stamp)
    state: Mapped[str] = mapped_column(default="open")


class Choice(Base):
    __tablename__ = "choices"
    device: Mapped[UUID] = mapped_column(ForeignKey("devices.id"), primary_key=True)
    batch: Mapped[UUID] = mapped_column(ForeignKey("batches.id"), primary_key=True)
    joined: Mapped[bool]


class Unit(Base):
    __tablename__ = "units"
    __table_args__ = (
        UniqueConstraint("batch", "attempt", "task"),
        Index("ix_available", "batch", "until"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    batch: Mapped[UUID] = mapped_column(ForeignKey("batches.id", ondelete="CASCADE"))
    attempt: Mapped[UUID]
    task: Mapped[UUID]
    frames: Mapped[int]
    checked: Mapped[int] = mapped_column(default=0)
    device: Mapped[UUID | None] = mapped_column(ForeignKey("devices.id"), index=True)
    token: Mapped[UUID | None]
    until: Mapped[datetime | None] = mapped_column(stamp)
    tries: Mapped[int] = mapped_column(default=0)
    started: Mapped[datetime | None] = mapped_column(stamp)
    finished: Mapped[datetime | None] = mapped_column(stamp)


class Sample(Base):
    __tablename__ = "samples"
    unit: Mapped[UUID] = mapped_column(ForeignKey("units.id", ondelete="CASCADE"), primary_key=True)
    position: Mapped[int] = mapped_column(primary_key=True)
    device: Mapped[UUID] = mapped_column(ForeignKey("devices.id"))
    recorded: Mapped[datetime] = mapped_column(stamp, server_default=func.now(), index=True)
    elapsed_ms: Mapped[int]
    result: Mapped[dict | None] = mapped_column(JSONB)


class ProfileJob(Base):
    """Текстовый паспорт банка. В очереди нет условий, ключей, вложений и учеников."""

    __tablename__ = "profile_jobs"
    __table_args__ = (Index("ix_profile_jobs_available", "expires", "until"),)

    revision: Mapped[UUID] = mapped_column(primary_key=True)
    task: Mapped[UUID]
    item: Mapped[UUID]
    digest: Mapped[str]
    choices: Mapped[int]
    fragments: Mapped[int]
    expires: Mapped[datetime] = mapped_column(stamp)
    device: Mapped[UUID | None] = mapped_column(ForeignKey("devices.id"), index=True)
    token: Mapped[UUID | None] = mapped_column(unique=True)
    until: Mapped[datetime | None] = mapped_column(stamp)
    tries: Mapped[int] = mapped_column(default=0)
