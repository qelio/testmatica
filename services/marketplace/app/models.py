from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Uuid,
    false,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from testmatica_common.ids import uuid7
from testmatica_common.messaging import messaging_tables

# Уровни учеников и форматы — фильтры поиска (ТЗ, раздел 4).
LEVELS = ("1-4", "5-9", "10-11", "student", "adult")
FORMATS = ("individual", "group")
PENDING, APPROVED, REJECTED = "pending", "approved", "rejected"


class Base(DeclarativeBase):
    pass


outbox, inbox = messaging_tables(Base.metadata)


class Person(Base):
    """Реплика пользователей из identity: имя, роли и фото профиля."""

    __tablename__ = "people"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    full_name: Mapped[str] = mapped_column(String(200))
    roles: Mapped[list[str]] = mapped_column(ARRAY(String(20)), default=list)
    avatar_file_id: Mapped[UUID | None]


class TutorProfile(Base):
    """Публичный профиль репетитора. В поиске — только если включён и заполнен (решения №10, №14)."""

    __tablename__ = "tutor_profiles"
    __table_args__ = (
        Index("ix_profiles_subjects", "subject_ids", postgresql_using="gin"),
        Index("ix_profiles_search", "published", "rating"),
    )

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    published: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    headline: Mapped[str] = mapped_column(String(150), default="")  # коротко: «Математика ЕГЭ, 10 лет опыта»
    about: Mapped[str] = mapped_column(Text, default="")
    photo_file_id: Mapped[UUID | None]
    subjects: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)  # [{id, name}] из справочника content
    subject_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid), default=list, server_default="{}")
    levels: Mapped[list[str]] = mapped_column(ARRAY(String(10)), default=list, server_default="{}")
    formats: Mapped[list[str]] = mapped_column(ARRAY(String(12)), default=list, server_default="{}")
    # Ориентировочная цена за 60 минут: итоговую предлагает ученик и договариваются в чате (ТЗ, раздел 4).
    price: Mapped[int | None] = mapped_column(Integer)
    experience_years: Mapped[int | None] = mapped_column(SmallInteger)
    # Считаются по одобренным отзывам (шаг 4.3) и документам об образовании.
    rating: Mapped[float | None] = mapped_column(Float)
    reviews_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    education_verified: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Администратор скрыл профиль: в поиске и по ссылке его нет, включить показ педагог не может.
    blocked_reason: Mapped[str | None] = mapped_column(Text)
    # Согласие на распространение ПД (ст. 10.1 152-ФЗ) — редакция и время; без него анкету не показать в поиске.
    public_consent_version: Mapped[str | None] = mapped_column(String(20))
    public_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class EducationDoc(Base):
    """Карточка документа об образовании: проверяет модератор; публично — только бейдж (ТЗ, раздел 3)."""

    __tablename__ = "education_docs"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'approved', 'rejected')", name="status_valid"),
        Index("ix_education_user", "user_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    user_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(String(200))  # «Диплом учителя математики», «Курс ...»
    institution: Mapped[str] = mapped_column(String(200))
    year: Mapped[int] = mapped_column(SmallInteger)
    file_id: Mapped[UUID]
    filename: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(10), default=PENDING)
    comment: Mapped[str | None] = mapped_column(Text)  # чего не хватает — при отклонении
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------- заявки (шаг 4.2) ----------

GOALS = ("ege", "oge", "school", "gaps", "olympiad", "other")
REQUEST_OPEN, REQUEST_AGREED, REQUEST_CLOSED, REQUEST_EXPIRED = "open", "agreed", "closed", "expired"
RESPONSE_ACTIVE, RESPONSE_AGREED, RESPONSE_CLOSED = "active", "agreed", "closed"


class Competency(Base):
    """Справочник компетенций по предмету («Дроби», «Производная») — ведут модераторы (ТЗ, раздел 4)."""

    __tablename__ = "competencies"
    __table_args__ = (Index("ix_competencies_subject", "subject_id", "position"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    subject_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(String(120))
    position: Mapped[int] = mapped_column(Integer, default=0)


class LessonRequest(Base):
    """Заявка ученика: адресная («Хочу с вами заниматься») или открытая — её видят репетиторы по предмету."""

    __tablename__ = "requests"
    __table_args__ = (
        CheckConstraint("status IN ('open', 'agreed', 'closed', 'expired')", name="status_valid"),
        CheckConstraint("duration_min IN (30, 45, 60, 90)", name="duration_valid"),
        Index("ix_requests_open", "status", "subject_id", "created_at"),
        Index("ix_requests_student", "student_id", "created_at"),
        Index("ix_requests_tutor", "tutor_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    student_id: Mapped[UUID]
    tutor_id: Mapped[UUID | None]  # None — открытая заявка
    subject_id: Mapped[UUID]
    subject_name: Mapped[str] = mapped_column(String(80))
    goal: Mapped[str] = mapped_column(String(10))
    current_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid), default=list, server_default="{}")  # что уже знаю
    desired_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid), default=list, server_default="{}")  # что хочу получить
    # {"weekdays": [0..6]} — удобные дни; время согласуют в чате
    schedule: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    price: Mapped[int] = mapped_column(Integer)  # предлагает ученик (ТЗ: репетитор цену заранее не устанавливает)
    duration_min: Mapped[int] = mapped_column(SmallInteger)
    comment: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(10), default=REQUEST_OPEN)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Response(Base):
    """Переговоры репетитора и ученика по заявке. Id отклика — это и id чата переговоров в сервисе chat."""

    __tablename__ = "responses"
    __table_args__ = (
        CheckConstraint("status IN ('active', 'agreed', 'closed')", name="status_valid"),
        CheckConstraint("proposed_by IN ('student', 'tutor')", name="proposed_by_valid"),
        Index("uq_responses_request_tutor", "request_id", "tutor_id", unique=True),
        Index("ix_responses_tutor", "tutor_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    request_id: Mapped[UUID] = mapped_column(ForeignKey("requests.id", ondelete="CASCADE"))
    tutor_id: Mapped[UUID]
    status: Mapped[str] = mapped_column(String(10), default=RESPONSE_ACTIVE)
    # Текущее предложение цены и чьё оно: «Договорились» принимает предложение другой стороны.
    price: Mapped[int] = mapped_column(Integer)
    proposed_by: Mapped[str] = mapped_column(String(8))
    message: Mapped[str] = mapped_column(Text, default="")
    agreed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------- отзывы (шаг 4.3) ----------

REVIEW_REMOVED = "removed"  # удалён модератором (в т.ч. по спору педагога)
DISPUTE_OPEN, DISPUTE_UPHELD, DISPUTE_DISMISSED = "open", "upheld", "dismissed"


class Review(Base):
    """Отзыв ученика о педагоге: оценка 1–10 и текст. Публикуется после модерации (ТЗ, раздел 3).

    Один отзыв от ученика педагогу; правка отправляет его на повторную проверку.
    Ответ педагога и спор по отзыву — тоже через модератора.
    """

    __tablename__ = "reviews"
    __table_args__ = (
        CheckConstraint("rating BETWEEN 1 AND 10", name="rating_valid"),
        CheckConstraint("status IN ('pending', 'approved', 'rejected', 'removed')", name="status_valid"),
        CheckConstraint("reply_status IS NULL OR reply_status IN ('pending', 'approved', 'rejected')", name="reply_status_valid"),
        CheckConstraint("dispute_status IS NULL OR dispute_status IN ('open', 'upheld', 'dismissed')", name="dispute_status_valid"),
        Index("uq_reviews_tutor_student", "tutor_id", "student_id", unique=True),
        Index("ix_reviews_tutor_published", "tutor_id", "status", "published_at"),
        Index("ix_reviews_student", "student_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    tutor_id: Mapped[UUID]
    student_id: Mapped[UUID]
    rating: Mapped[int] = mapped_column(SmallInteger)
    text: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default=PENDING)
    comment: Mapped[str | None] = mapped_column(Text)  # модератора: почему не опубликован / удалён
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Публичный ответ педагога
    reply_text: Mapped[str | None] = mapped_column(Text)
    reply_status: Mapped[str | None] = mapped_column(String(10))
    reply_comment: Mapped[str | None] = mapped_column(Text)
    reply_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Спор: педагог оспаривает отзыв, разговор с модератором — в чате поддержки (id чата = dispute_id)
    dispute_id: Mapped[UUID | None]
    dispute_reason: Mapped[str | None] = mapped_column(Text)
    dispute_status: Mapped[str | None] = mapped_column(String(10))
    dispute_comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------- наборы в группы и пробные занятия (шаг 4.5) ----------

OFFER_RECRUITING, OFFER_UNDERFILLED, OFFER_STARTED, OFFER_CLOSED, OFFER_CANCELLED = (
    "recruiting", "underfilled", "started", "closed", "cancelled")


class GroupOffer(Base):
    """Карточка набора в группу (ТЗ, раздел 4): программа, расписание, цена на ученика, минимум и максимум.

    Группа стартует, только когда набрался минимум: педагог запускает её — classroom создаёт группу с тем же id.
    Закрытый набор (private) — не в каталоге, доступен только по ссылке.
    """

    __tablename__ = "group_offers"
    __table_args__ = (
        CheckConstraint("status IN ('recruiting', 'underfilled', 'started', 'closed', 'cancelled')", name="status_valid"),
        CheckConstraint("min_students >= 1 AND max_students >= min_students AND max_students <= 15", name="size_valid"),
        CheckConstraint("price >= 0", name="price_valid"),
        Index("ix_offers_catalog", "status", "private", "subject_id", "created_at"),
        Index("ix_offers_tutor", "tutor_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    tutor_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(String(120))
    subject_id: Mapped[UUID]
    subject_name: Mapped[str] = mapped_column(String(80))
    levels: Mapped[list[str]] = mapped_column(ARRAY(String(10)), default=list, server_default="{}")
    description: Mapped[str] = mapped_column(Text, default="")
    program: Mapped[list[str]] = mapped_column(JSONB, default=list)  # темы по порядку — как в КТП
    # {"weekdays": [0, 2], "time": "18:00", "duration_min": 60, "start_date": "2026-10-05", "lessons_count": 16, "timezone": "Europe/Moscow"}
    schedule: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    price: Mapped[int] = mapped_column(Integer)  # за занятие с ученика; 0 — бесплатно
    min_students: Mapped[int] = mapped_column(SmallInteger)
    max_students: Mapped[int] = mapped_column(SmallInteger)
    enroll_until: Mapped[date]
    private: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    status: Mapped[str] = mapped_column(String(12), default=OFFER_RECRUITING)
    min_reached_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class GroupEnrollment(Base):
    """Запись ученика в набор — резервирует место. Оплата — перед каждым занятием отдельно (этап оплаты)."""

    __tablename__ = "group_enrollments"
    __table_args__ = (Index("ix_enrollments_student", "student_id"),)

    offer_id: Mapped[UUID] = mapped_column(ForeignKey("group_offers.id", ondelete="CASCADE"), primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OfferPromo(Base):
    """Рекламная плашка над шапкой для учеников выбранных классов педагога (решение №92)."""

    __tablename__ = "offer_promos"
    __table_args__ = (Index("ix_offer_promos_enabled", "enabled"),)

    offer_id: Mapped[UUID] = mapped_column(ForeignKey("group_offers.id", ondelete="CASCADE"), primary_key=True)
    tutor_id: Mapped[UUID]
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    text: Mapped[str] = mapped_column(String(220), default="")
    button_text: Mapped[str] = mapped_column(String(40), default="Записаться")
    dismiss_mode: Mapped[str] = mapped_column(String(12), default="forever", server_default="forever")
    target_group_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid), default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class OfferPromoDismissal(Base):
    """Ученик закрыл рекламную плашку набора — больше она ему не показывается."""

    __tablename__ = "offer_promo_dismissals"

    offer_id: Mapped[UUID] = mapped_column(ForeignKey("group_offers.id", ondelete="CASCADE"), primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    dismissed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


TRIAL_PENDING, TRIAL_CONTINUE, TRIAL_STOP = "pending", "continue", "stop"


class TrialFollowup(Base):
    """После пробного занятия ученику предлагается оставить отзыв и подтвердить продолжение (ТЗ, раздел 4)."""

    __tablename__ = "trial_followups"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'continue', 'stop')", name="status_valid"),
        Index("ix_trials_student", "student_id", "status"),
        Index("ix_trials_tutor", "tutor_id", "created_at"),
    )

    lesson_id: Mapped[UUID] = mapped_column(primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    tutor_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(String(200))  # «Индивидуальное занятие · Математика»
    lesson_starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(10), default=TRIAL_PENDING)
    comment: Mapped[str] = mapped_column(Text, default="")
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
