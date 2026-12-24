from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from testmatica_common.ids import uuid7
from testmatica_common.messaging import messaging_tables


class Base(DeclarativeBase):
    pass


outbox, inbox = messaging_tables(Base.metadata)


class Created:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Rule(Created, Base):
    """Каждая редакция неизменяема. Номер относится к ЕГЭ по информатике."""
    __tablename__ = "rule_profile_versions"
    __table_args__ = (CheckConstraint("number BETWEEN 1 AND 27 AND version > 0"),)

    number: Mapped[int] = mapped_column(primary_key=True)
    version: Mapped[int] = mapped_column(primary_key=True)
    instruction: Mapped[str]
    author_id: Mapped[UUID | None]


class Tariff(Created, Base):
    __tablename__ = "pricing_settings"

    version: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    parameters: Mapped[dict] = mapped_column(JSONB)
    author_id: Mapped[UUID | None]


class Estimate(Created, Base):
    __tablename__ = "analysis_estimates"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    teacher_id: Mapped[UUID]
    assignment_id: Mapped[UUID]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    tariff_version: Mapped[int] = mapped_column(ForeignKey("pricing_settings.version"))
    totals: Mapped[dict] = mapped_column(JSONB)
    items: Mapped[list[dict]] = mapped_column(JSONB)
    rules: Mapped[dict] = mapped_column(JSONB)


class Order(Created, Base):
    __tablename__ = "analysis_orders"
    __table_args__ = (
        UniqueConstraint("teacher_id", "request_id"),
        CheckConstraint("status IN ('pending','paying','paid','queued','completed','failed','expired','canceled')"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    estimate_id: Mapped[UUID] = mapped_column(ForeignKey("analysis_estimates.id"), unique=True)
    teacher_id: Mapped[UUID]
    assignment_id: Mapped[UUID] = mapped_column(index=True)
    request_id: Mapped[UUID]
    payment_id: Mapped[UUID | None] = mapped_column(unique=True)
    amount_kop: Mapped[int]
    status: Mapped[str] = mapped_column(default="pending")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class Item(Base):
    __tablename__ = "analysis_order_items"
    __table_args__ = (Index("uq_reserved_attempt", "attempt_id", unique=True, postgresql_where=text("reserved")),)

    order_id: Mapped[UUID] = mapped_column(ForeignKey("analysis_orders.id"), primary_key=True)
    attempt_id: Mapped[UUID] = mapped_column(primary_key=True)
    student_id: Mapped[UUID]
    consent_id: Mapped[UUID] = mapped_column(index=True)
    reserved: Mapped[bool] = mapped_column(default=True)


class Job(Created, Base):
    __tablename__ = "analysis_jobs"

    order_id: Mapped[UUID] = mapped_column(ForeignKey("analysis_orders.id"), primary_key=True)
    attempt_id: Mapped[UUID] = mapped_column(primary_key=True)
    status: Mapped[str] = mapped_column(default="queued", index=True)
    run_id: Mapped[UUID | None]
    tries: Mapped[int] = mapped_column(server_default="0")
    available_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    manifest: Mapped[dict | None] = mapped_column(JSONB)
    analysis_token: Mapped[UUID | None]
    analysis_tries: Mapped[int] = mapped_column(server_default="0")
    risk: Mapped[str | None]
    model_version: Mapped[str | None]
    demo: Mapped[bool | None]


class TaskReport(Created, Base):
    """Результат по заданию и контрольная точка для возобновления анализа."""
    __tablename__ = "analysis_task_reports"
    __table_args__ = (
        ForeignKeyConstraint(["order_id", "attempt_id"], ["analysis_jobs.order_id", "analysis_jobs.attempt_id"],
                             ondelete="CASCADE"),
        UniqueConstraint("order_id", "attempt_id", "task_id"),
        CheckConstraint("feedback IN ('correct', 'false_positive')"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    order_id: Mapped[UUID]
    attempt_id: Mapped[UUID]
    task_id: Mapped[UUID]
    number: Mapped[int]
    rule_version: Mapped[int]
    risk: Mapped[str]
    details: Mapped[dict] = mapped_column(JSONB)
    feedback: Mapped[str | None]
    comment: Mapped[str | None]
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewer_id: Mapped[UUID | None]


class GpuLease(Created, Base):
    """Однократное разрешение оператора на обработку конкретного заказа."""
    __tablename__ = "gpu_leases"
    __table_args__ = (
        Index("uq_gpu_active", "active", unique=True, postgresql_where=text("active")),
        CheckConstraint("reserved_kop > 0 AND reserved_kop <= 100000"),
    )

    order_id: Mapped[UUID] = mapped_column(ForeignKey("analysis_orders.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(default=uuid7, unique=True)
    active: Mapped[bool] = mapped_column(default=True)
    state: Mapped[str]
    server_id: Mapped[UUID | None]
    reserved_kop: Mapped[int]
    deadline: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    idle_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ready_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
