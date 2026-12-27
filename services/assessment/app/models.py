from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, Float, ForeignKey, Index, Integer, LargeBinary, Sequence, SmallInteger, String, Text, UniqueConstraint, Uuid, false, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
from testmatica_common.ids import uuid7
from testmatica_common.messaging import messaging_tables

# Типы задач (ТЗ, раздел 10). Каждая задача — строго один тип.
CHOICE = "choice"  # выбор одного или нескольких вариантов — мгновенная автопроверка
SHORT = "short"  # слово, число, фраза — точное совпадение или шаблон (regex)
LONG = "long"  # развёрнутый ответ, возможен файл — проверяет педагог
CODE = "code"  # программа на Python, прогон тест-кейсов в песочнице
ROBOT = "robot"  # исполнитель Робот на языке Кумир
TYPES = (CHOICE, SHORT, LONG, CODE, ROBOT)
AUTO_TYPES = (CHOICE, SHORT, CODE, ROBOT)  # только такие можно добавлять в курсы библиотеки
SOLUTION_FILE_TYPES = (CHOICE, SHORT)  # в тесте к ним можно запросить файл с решением

# Статусы, как у курсов: приватная задача сразу доступна автору; в публичный банк — через модерацию.
PRIVATE, PENDING, PUBLISHED, REJECTED = "private", "pending", "published", "rejected"
REMOVED = "removed"  # снята с платформы администратором: в банке и у учеников не видна, в выданных тестах работает

# Статусы отправки решения.
CHECKING = "checking"
CORRECT = "correct"
INCORRECT = "incorrect"
ERROR = "error"  # сбой проверки (не вина ученика) — можно отправить снова
PENDING_REVIEW = "pending_review"
REVIEWED = "reviewed"

# Как проверяется код в тесте (решение №49): after — тесты после сдачи; live — ученик сам нажимает «Проверить»
# сколько угодно раз, в оценку — лучшая проверка; manual — без тестов, проверяет педагог.
CODE_AFTER, CODE_LIVE, CODE_MANUAL = "after", "live", "manual"
CODE_CHECKS = (CODE_AFTER, CODE_LIVE, CODE_MANUAL)


class Base(DeclarativeBase):
    pass


outbox, inbox = messaging_tables(Base.metadata)


class Person(Base):
    __tablename__ = "people"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    full_name: Mapped[str] = mapped_column(String(200))


class RelLink(Base):
    """Привязки педагог–ученик: педагог видит решения своих учеников (в т. ч. код каждой попытки)."""

    __tablename__ = "rel_links"
    __table_args__ = (Index("ix_assessment_rel_links_student", "student_id"),)

    teacher_id: Mapped[UUID] = mapped_column(primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)


class Topic(Base):
    """Общий рубрикатор банка задач: предмет → раздел → тема. Ведут модераторы.

    Предметы — справочник content (id и название копируются); раздел — тема без родителя.
    """

    __tablename__ = "topics"
    __table_args__ = (Index("ix_topics_tree", "subject_id", "parent_id", "position"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    subject_id: Mapped[UUID]
    subject_name: Mapped[str] = mapped_column(String(80))
    parent_id: Mapped[UUID | None] = mapped_column(ForeignKey("topics.id", ondelete="RESTRICT"))
    title: Mapped[str] = mapped_column(String(300))  # формулировки ФИПИ бывают длинными
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Exam(Base):
    """Экзамен по предмету: ЕГЭ или ОГЭ (например, «ЕГЭ · Математика (профиль)»)."""

    __tablename__ = "exams"
    __table_args__ = (CheckConstraint("kind IN ('ege', 'oge')", name="kind_valid"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    kind: Mapped[str] = mapped_column(String(3))
    subject_id: Mapped[UUID]
    subject_name: Mapped[str] = mapped_column(String(80))
    title: Mapped[str] = mapped_column(String(120))
    position: Mapped[int] = mapped_column(Integer, default=0)

    items: Mapped[list["ExamItem"]] = relationship(lazy="selectin", order_by="ExamItem.number", cascade="all, delete-orphan")


class ExamItem(Base):
    """Номер задания экзамена (ЕГЭ №8 «Производная») — тег для задач и занятий."""

    __tablename__ = "exam_items"
    __table_args__ = (UniqueConstraint("exam_id", "number", name="uq_exam_items_number"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    exam_id: Mapped[UUID] = mapped_column(ForeignKey("exams.id", ondelete="CASCADE"))
    number: Mapped[int] = mapped_column(SmallInteger)
    title: Mapped[str] = mapped_column(String(200))


class ExamMark(Base):
    """Отметки педагога по заданиям экзамена для ученика или группы: этапы (материал, практика, контроль),
    «пройдено» и примечание."""

    __tablename__ = "exam_marks"
    __table_args__ = (
        CheckConstraint("target_type IN ('student', 'group')", name="target_type_valid"),
        UniqueConstraint("teacher_id", "target_type", "target_id", "item_id", name="uq_exam_marks_target_item"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    teacher_id: Mapped[UUID]
    target_type: Mapped[str] = mapped_column(String(10))
    target_id: Mapped[UUID]
    item_id: Mapped[UUID] = mapped_column(ForeignKey("exam_items.id", ondelete="CASCADE"))
    theory: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")  # выдали теорию: как решать
    practice: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")  # решали сами, не на оценку
    control: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")  # проверили знания
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


TASK_NUMBER_SEQ = Sequence("task_number_seq", start=100001)


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint("type IN ('choice', 'short', 'long', 'code', 'robot')", name="type_valid"),
        CheckConstraint("status IN ('private', 'pending', 'published', 'rejected', 'removed')", name="status_valid"),
        CheckConstraint("difficulty BETWEEN 1 AND 3", name="difficulty_valid"),
        CheckConstraint("file_mode IN ('none', 'optional', 'required')", name="file_mode_valid"),
        Index("ix_tasks_bank", "status", "subject_id", "type"),
        Index("ix_tasks_owner", "owner_id", "updated_at"),
        Index("ix_tasks_tags", "tags", postgresql_using="gin"),
        Index("ix_tasks_topic", "topic_id", "status"),
        Index("ix_tasks_exam_items", "exam_item_ids", postgresql_using="gin"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    # Короткий номер задачи для людей: «(100345) Задание 6» в банке, поиск по номеру (решение №40).
    number: Mapped[int] = mapped_column(BigInteger, TASK_NUMBER_SEQ, server_default=TASK_NUMBER_SEQ.next_value(), unique=True)
    owner_id: Mapped[UUID]
    subject_id: Mapped[UUID | None]
    subject_name: Mapped[str | None] = mapped_column(String(80))
    # Место в рубрикаторе; предмет задачи берётся из темы.
    topic_id: Mapped[UUID | None] = mapped_column(ForeignKey("topics.id", ondelete="SET NULL"))
    # Задания ЕГЭ/ОГЭ, к которым относится задача (по ним считается прогресс ученика).
    exam_item_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid), default=list, server_default="{}")
    title: Mapped[str] = mapped_column(String(200))
    statement: Mapped[str] = mapped_column(Text)  # Markdown с формулами
    type: Mapped[str] = mapped_column(String(10))
    difficulty: Mapped[int] = mapped_column(SmallInteger, default=1)
    tags: Mapped[list[str]] = mapped_column(ARRAY(String(40)), default=list)
    explanation: Mapped[str] = mapped_column(Text, default="")  # разбор решения
    theory_material_id: Mapped[UUID | None]  # теоркарточка из библиотеки
    # Развёрнутый ответ: можно ли / нужно ли прикрепить файл.
    file_mode: Mapped[str] = mapped_column(String(10), default="none")
    # Короткий ответ: [{"mode": "exact" | "regex", "value": "..."}]
    answers: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    # Код:
    language: Mapped[str | None] = mapped_column(String(20))
    starter_code: Mapped[str] = mapped_column(Text, default="")
    forbidden_words: Mapped[list[str]] = mapped_column(ARRAY(String(80)), default=list, server_default="{}")
    show_failed_test: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    time_limit_s: Mapped[float | None] = mapped_column(Float)
    memory_limit_mb: Mapped[int | None]
    # Исполнитель Робот (Кумир): {"fields": [...], "max_steps": 1000}
    robot_config: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)

    status: Mapped[str] = mapped_column(String(10), default=PRIVATE)
    review_comment: Mapped[str | None] = mapped_column(Text)
    removed_from: Mapped[str | None] = mapped_column(String(10))  # статус до снятия администратором — для отмены
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    based_on_id: Mapped[UUID | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    options: Mapped[list["TaskOption"]] = relationship(
        lazy="selectin", cascade="all, delete-orphan", order_by="TaskOption.position"
    )
    tests: Mapped[list["TaskTest"]] = relationship(lazy="selectin", cascade="all, delete-orphan", order_by="TaskTest.position")


class TaskOption(Base):
    __tablename__ = "task_options"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    is_correct: Mapped[bool] = mapped_column(default=False)
    position: Mapped[int] = mapped_column(Integer, default=0)


class TaskTest(Base):
    """Тест-кейс задачи с кодом. Входные данные ученику не показываются."""

    __tablename__ = "task_tests"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    input: Mapped[str] = mapped_column(Text, default="")
    expected: Mapped[str] = mapped_column(Text, default="")


class CourseTask(Base):
    """Задачи, отправленные на модерацию вместе с курсом: публикуются вместе с ним."""

    __tablename__ = "course_tasks"

    course_id: Mapped[UUID] = mapped_column(primary_key=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)


class Submission(Base):
    """Отправка решения. Хранится каждая попытка целиком — в том числе код,
    поэтому педагог видит, каким кодом решалась задача и на чём падали прошлые попытки."""

    __tablename__ = "submissions"
    __table_args__ = (
        # check — проверка по кнопке «Проверить» в попытке (context_id = попытка), в итог не идёт напрямую (решение №49).
        CheckConstraint("context_type IN ('practice', 'assignment', 'check')", name="context_valid"),
        CheckConstraint(
            "status IN ('checking', 'correct', 'incorrect', 'error', 'pending_review', 'reviewed')", name="status_valid"
        ),
        Index("ix_submissions_student_task", "student_id", "task_id", "created_at"),
        Index("ix_submissions_context", "context_type", "context_id", "student_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    student_id: Mapped[UUID]
    # practice — задача в модуле библиотеки (context_id = id материала); assignment — тест/ДЗ.
    context_type: Mapped[str] = mapped_column(String(12))
    context_id: Mapped[UUID]
    # {"option_ids": [...]} | {"text": "..."} | {"code": "..."}
    answer: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # [{"id", "filename", "mime", "size"}] — файлы из media (развёрнутый ответ)
    files: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    status: Mapped[str] = mapped_column(String(16))
    score: Mapped[float | None] = mapped_column(Float)  # 0…1
    # Для кода: номер первого упавшего теста и его вид — это видит ученик.
    failed_case: Mapped[int | None]
    failure: Mapped[str | None] = mapped_column(String(20))
    failed_test: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    forbidden_word: Mapped[str | None] = mapped_column(String(80))
    # Полный протокол прогона (выводы, ошибки) — только для педагога.
    run_log: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    teacher_comment: Mapped[str | None] = mapped_column(Text)
    reviewer_id: Mapped[UUID | None]
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------- тесты и ДЗ ----------

# Просто тест (без урока) / тест на дом (к уроку) / тест на уроке (к уроку, прогресс в реальном времени).
PLAIN, HOMEWORK, LIVE = "test", "homework", "live"
IN_PROGRESS, SUBMITTED = "in_progress", "submitted"
SELF = "self"  # самостоятельное прохождение общего теста курса
# Процент → оценка по пятибалльной шкале; педагог может задать свои границы при назначении.
DEFAULT_GRADE_SCALE = {"5": 85, "4": 65, "3": 45}


class Test(Base):
    """Тест — набор задач из банка с настройками прохождения. Выдаётся как ДЗ или запускается на уроке."""

    __tablename__ = "tests"
    __table_args__ = (
        CheckConstraint("order_mode IN ('fixed', 'random')", name="order_mode_valid"),
        CheckConstraint("time_mode IN ('none', 'total', 'per_task')", name="time_mode_valid"),
        CheckConstraint("grade_level BETWEEN 1 AND 11", name="grade_level_valid"),
        Index("ix_tests_owner", "owner_id", "updated_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    # Принадлежность варианта сохраняется и при изменении каталога экзаменов.
    practice_exam_id: Mapped[UUID | None]
    owner_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    grade_level: Mapped[int | None] = mapped_column(SmallInteger)  # для какого класса (1–11); у старых тестов — не указан
    # Предмет (решение №59): по нему оценка за работу попадает в журнал предмета. У старых тестов — по задачам.
    subject_id: Mapped[UUID | None]
    subject_name: Mapped[str | None] = mapped_column(String(80))
    order_mode: Mapped[str] = mapped_column(String(6), default="fixed")  # порядок заданий
    shuffle_options: Mapped[bool] = mapped_column(Boolean, default=False)  # варианты ответа у каждого свои
    time_mode: Mapped[str] = mapped_column(String(8), default="none")  # таймер на весь тест или на каждое задание
    time_limit_s: Mapped[int | None]
    # Оформление прохождения (решение №42): classic, comics или course — как у курса привязанного модуля;
    # при назначении копируется в settings уже конкретной темой.
    theme: Mapped[str] = mapped_column(String(12), default="classic", server_default="classic")
    # Привязка к модулю курса библиотеки (решение №43), по желанию. Названия — копия из content на момент сохранения.
    # shared — тест автора курса «для всех»: виден под модулем всем, кто видит курс, его проходят самостоятельно.
    shared: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Тест автора курса виден другим педагогам и ученикам, только когда принят вместе с курсом (решение №46).
    # Правка принятого теста опубликованного курса — предложение (pending, тело как у PUT /tests): применяется,
    # когда модератор примет черновик изменений курса; до этого все видят прежнюю версию.
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    pending: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    module_id: Mapped[UUID | None]
    course_id: Mapped[UUID | None]
    module_title: Mapped[str | None] = mapped_column(String(200))
    course_title: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    items: Mapped[list["TestItem"]] = relationship(lazy="selectin", cascade="all, delete-orphan", order_by="TestItem.position")


class TestShare(Base):
    """Тест, которым поделились с коллегой (решение №58): он видит тест и его задачи, назначает и делится дальше, но не меняет.
    Личные задачи теста от этого в публичный банк не попадают."""

    __tablename__ = "test_shares"

    test_id: Mapped[UUID] = mapped_column(ForeignKey("tests.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(primary_key=True, index=True)
    shared_by: Mapped[UUID]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TestItem(Base):
    __tablename__ = "test_items"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    test_id: Mapped[UUID] = mapped_column(ForeignKey("tests.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="RESTRICT"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    points: Mapped[int] = mapped_column(SmallInteger, default=1)
    # Короткий ответ или выбор: ученик прикрепляет файл с решением, работу проверяет педагог (решение №34).
    solution_file: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Задача с кодом: как проверяется (решение №49) — after, live или manual.
    code_check: Mapped[str] = mapped_column(String(8), default=CODE_AFTER, server_default=CODE_AFTER)


class Assignment(Base):
    """Выдача теста группе или ученику. Состав и настройки копируются: правка теста не меняет выданное."""

    __tablename__ = "assignments"
    __table_args__ = (
        # self — самостоятельное прохождение общего теста курса (решение №44): ученик сам себе «педагог».
        CheckConstraint("kind IN ('test', 'homework', 'live', 'self')", name="kind_valid"),
        CheckConstraint("target_type IN ('student', 'group')", name="target_type_valid"),
        Index("ix_assignments_teacher", "teacher_id", "created_at"),
        Index("ix_assignments_lesson", "lesson_id"),
        Index("ix_assignments_module", "module_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    paused_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    hands_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    module_session: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    test_id: Mapped[UUID | None] = mapped_column(ForeignKey("tests.id", ondelete="RESTRICT"))
    # У всех назначений одной выдачи общий идентификатор, независимо от названия.
    practice_exam_id: Mapped[UUID | None]
    practice_batch_id: Mapped[UUID | None]
    teacher_id: Mapped[UUID]
    # Название назначения («ДЗ к уроку 12 марта») — его видят ученики; test_title — каким был тест при назначении.
    title: Mapped[str] = mapped_column(String(200))
    test_title: Mapped[str] = mapped_column(String(200))
    grade_level: Mapped[int | None] = mapped_column(SmallInteger)  # класс теста при назначении — для фильтра
    # Предмет теста при назначении — журнал, в который идёт оценка (решение №59).
    subject_id: Mapped[UUID | None]
    subject_name: Mapped[str | None] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(8))
    target_type: Mapped[str] = mapped_column(String(10))
    target_id: Mapped[UUID]
    target_title: Mapped[str] = mapped_column(String(200))
    lesson_id: Mapped[UUID | None]  # урок в расписании: колонка журнала для автооценки
    # Модуль курса из теста при назначении (решение №43) — работа видна ученику на странице модуля.
    module_id: Mapped[UUID | None]
    course_id: Mapped[UUID | None]
    module_title: Mapped[str | None] = mapped_column(String(200))
    opens_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # до этого времени начать нельзя
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # когда закроется
    # Сколько попыток у ученика; None — без ограничений. Засчитывается лучшая (решение №15).
    max_attempts: Mapped[int | None] = mapped_column(SmallInteger)
    # {order_mode, shuffle_options, time_mode, time_limit_s, theme}
    settings: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # [{task_id, points, solution_file, code_check}] — в порядке теста (при вариантах — первый вариант)
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    # Варианты (решение №48): одна работа, у учеников разные тесты. [{test_id, test_title, items, settings}] — по порядку,
    # первый — тест работы; null — без вариантов. У варианта свои состав и настройки (как у его теста), критерии — общие.
    variants: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB(none_as_null=True))
    # Критерии оценки: с какого процента ставится 5, 4 и 3 (ниже — 2).
    grade_scale: Mapped[dict[str, int]] = mapped_column(JSONB, default=lambda: dict(DEFAULT_GRADE_SCALE),
                                                        server_default='{"5": 85, "4": 65, "3": 45}')
    # Оценка в журнал — отдельной колонкой работы, без привязки к уроку (у старых работ — колонка урока lesson_id).
    grade_to_journal: Mapped[bool] = mapped_column(Boolean, default=False)
    grade_type_id: Mapped[UUID | None]
    # Прокторинг (тариф «Базовый»): демонстрация экрана ученика, камера по запросу, сигналы о смене вкладки (ТЗ, раздел 7).
    ai_proctoring_required: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    ai_proctoring: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    proctoring: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Итог и оценку ученик видит только после проверки педагогом (решение №49), даже если всё проверилось автоматически.
    result_after_review: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # тест на уроке завершён
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    students: Mapped[list["AssignmentStudent"]] = relationship(lazy="selectin", cascade="all, delete-orphan")

    @property
    def defer_results(self) -> bool:
        """В старых уроках мог сохраниться флаг отложенной проверки теста."""
        return not self.module_session and self.result_after_review


class AssignmentStudent(Base):
    """Кому выдано. allowed_attempts — попытки сверх max_attempts работы (растут при переназначении)."""

    __tablename__ = "assignment_students"
    __table_args__ = (Index("ix_assignment_students_student", "student_id"),)

    assignment_id: Mapped[UUID] = mapped_column(ForeignKey("assignments.id", ondelete="CASCADE"), primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    allowed_attempts: Mapped[int] = mapped_column(SmallInteger, default=1)
    # Личный дедлайн — при переназначении после общего дедлайна.
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    variant: Mapped[int | None] = mapped_column(SmallInteger)  # номер варианта с 1 (решение №48); null — без вариантов


class Attempt(Base):
    """Попытка прохождения: свой порядок заданий и вариантов, таймер, черновики до сдачи, итог после."""

    __tablename__ = "attempts"
    viewing_task_id: Mapped[UUID | None]
    viewing_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    hand_up: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    __table_args__ = (
        CheckConstraint("status IN ('in_progress', 'submitted')", name="status_valid"),
        UniqueConstraint("assignment_id", "student_id", "number", name="uq_attempts_number"),
        Index("ix_attempts_open", "status", "ends_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    assignment_id: Mapped[UUID] = mapped_column(ForeignKey("assignments.id", ondelete="CASCADE"))
    student_id: Mapped[UUID]
    number: Mapped[int] = mapped_column(SmallInteger)
    status: Mapped[str] = mapped_column(String(12), default=IN_PROGRESS)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # таймер на весь тест
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    auto_submitted: Mapped[bool] = mapped_column(Boolean, default=False)  # сдано по истечении времени
    task_order: Mapped[list[str]] = mapped_column(JSONB)
    option_orders: Mapped[dict[str, list[str]]] = mapped_column(JSONB, default=dict)
    # Таймер на каждое задание: текущее задание и когда оно открыто. Вернуться назад нельзя.
    current_index: Mapped[int] = mapped_column(SmallInteger, default=0)
    current_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    score: Mapped[float | None] = mapped_column(Float)
    max_score: Mapped[float] = mapped_column(Float, default=0)
    percent: Mapped[float | None] = mapped_column(Float)
    grade: Mapped[int | None] = mapped_column(SmallInteger)
    checked: Mapped[bool] = mapped_column(Boolean, default=False)  # все ответы проверены (код, развёрнутые, педагогом)
    # Педагог проверил работу целиком (нужно, если к заданиям прикладывают файлы с решением) и, возможно, сам поставил оценку.
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    grade_override: Mapped[int | None] = mapped_column(SmallInteger)
    ai_consent_id: Mapped[UUID | None] = mapped_column(index=True)
    ai_consent_version: Mapped[str | None] = mapped_column(String(20))
    learning: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    ai_snapshot: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    proctor_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # согласие на мониторинг
    # Прокторинг: показывает ли ученик экран — по данным сервера видеосвязи (событие video.proctor.screen).
    # Без показа ответы не принимаются; screen_changed_at — чтобы запоздавшее событие не перетёрло свежее.
    screen_sharing: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    screen_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_by_teacher: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # педагог завершил досрочно


class AttemptAnswer(Base):
    """Черновик ответа в попытке — меняется до сдачи; при сдаче превращается в отправку (submissions)."""

    __tablename__ = "attempt_answers"
    practice_correct: Mapped[bool | None]

    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"), primary_key=True)
    task_id: Mapped[UUID] = mapped_column(primary_key=True)
    answer: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    files: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


PROCTOR_KINDS = (
    "consent", "screen_share_started", "screen_share_stopped", "tab_hidden", "tab_visible", "focus_lost", "focus_back",
    "camera_requested", "camera_on", "camera_off", "finished_by_teacher",
)
# Что считается нарушением — педагог видит их число у ученика.
PROCTOR_ALERTS = ("screen_share_stopped", "tab_hidden", "focus_lost")


class ProctorEvent(Base):
    """Журнал прокторинга попытки: согласие, демонстрация экрана, смена вкладки, камера."""

    __tablename__ = "proctor_events"
    __table_args__ = (
        CheckConstraint("kind IN (" + ", ".join(f"'{k}'" for k in PROCTOR_KINDS) + ")", name="kind_valid"),
        Index("ix_proctor_events_attempt", "attempt_id", "at"),
        Index("ix_proctor_events_assignment", "assignment_id", "at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"))
    assignment_id: Mapped[UUID]
    student_id: Mapped[UUID]
    kind: Mapped[str] = mapped_column(String(24))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DraftBatch(Base):
    """Сформированный комплект черновиков PDF/ZIP для конкретной работы (история, ведомость паролей, отзыв и удаление)."""

    __tablename__ = "draft_batches"
    __table_args__ = (Index("ix_draft_batches_assignment", "assignment_id", "created_at"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    assignment_id: Mapped[UUID] = mapped_column(ForeignKey("assignments.id", ondelete="CASCADE"))
    teacher_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(String(160))
    print_mode: Mapped[str] = mapped_column(String(16), default="single")
    spec: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    include_roster: Mapped[bool] = mapped_column(Boolean, default=True)
    has_temp_passwords: Mapped[bool] = mapped_column(Boolean, default=False)
    temp_password_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    temp_passwords_revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    students_count: Mapped[int] = mapped_column(Integer, default=0)
    reserve_count: Mapped[int] = mapped_column(SmallInteger, default=0)
    filename: Mapped[str] = mapped_column(String(80), default="chernoviki.pdf")
    media_type: Mapped[str] = mapped_column(String(64), default="application/pdf")
    file_bytes: Mapped[bytes] = mapped_column(LargeBinary)
    roster: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

class CodeRevision(Base):
    """Версия исходного кода в попытке. Общая нумерация ученика и педагога."""

    __tablename__ = "code_revisions"
    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"), primary_key=True)
    task_id: Mapped[UUID] = mapped_column(primary_key=True)
    version: Mapped[int] = mapped_column(primary_key=True)
    author_id: Mapped[UUID]
    teacher: Mapped[bool]
    source: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ActivityEvent(Base):
    """Только метаданные действий, без текста ответа или содержимого буфера."""

    __tablename__ = "attempt_activity_events"
    __table_args__ = (
        UniqueConstraint("attempt_id", "session_id", "sequence", name="uq_activity_sequence"),
        Index("ix_activity_time", "attempt_id", "received_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"))
    task_id: Mapped[UUID | None]
    session_id: Mapped[UUID | None]
    sequence: Mapped[int | None]
    elapsed_ms: Mapped[int | None] = mapped_column(BigInteger)
    client_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    kind: Mapped[str] = mapped_column(String(32))
    size: Mapped[int | None]


class TaskProfile(Base):
    """Автоматические признаки задачи отдельно от авторских тегов и ответов."""
    __tablename__ = "task_profiles"
    __table_args__ = (Index("ix_task_profiles_due", "retry_at"),)

    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    item_id: Mapped[UUID] = mapped_column(ForeignKey("exam_items.id", ondelete="CASCADE"), primary_key=True)
    revision: Mapped[UUID] = mapped_column(default=uuid7)
    skills: Mapped[list[str]] = mapped_column(ARRAY(String(40)), default=list)
    source: Mapped[str] = mapped_column(String(16))
    files: Mapped[int] = mapped_column(SmallInteger, default=0)
    retries: Mapped[int] = mapped_column(SmallInteger, default=0)
    retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BankEntry(Base):
    """Происхождение редакционной задачи и её состояние на момент импорта."""

    __tablename__ = "bank_entries"
    __table_args__ = (UniqueConstraint("edition", "key", name="uq_bank_entries_edition_key"),)

    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    edition: Mapped[str] = mapped_column(String(48))
    key: Mapped[str] = mapped_column(String(32))
    digest: Mapped[str] = mapped_column(String(64))
    original_update: Mapped[datetime] = mapped_column(DateTime(timezone=True))
