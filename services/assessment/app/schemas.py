import re
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

TaskType = Literal["choice", "short", "long", "code", "robot"]


class RobotField(BaseModel):
    name: str = Field("Поле 1", max_length=80)
    width: int = Field(6, ge=2, le=16)
    height: int = Field(6, ge=2, le=16)
    start: tuple[int, int] = (0, 0)
    target: tuple[int, int] | None = None
    walls: list[str] = Field(default_factory=list, max_length=400)
    paint_targets: list[tuple[int, int]] = Field(default_factory=list, max_length=256)
    initial_painted: list[tuple[int, int]] = Field(default_factory=list, max_length=256)
    hidden: bool = False


class RobotConfig(BaseModel):
    fields: list[RobotField] = Field(min_length=1, max_length=20)
    max_steps: int = Field(1000, ge=10, le=5000)


def _clean(value: str | None) -> str | None:
    if value is None:
        return None
    value = " ".join(value.split())
    return value or None


class OptionIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    is_correct: bool = False


class ShortAnswerIn(BaseModel):
    mode: Literal["exact", "regex"] = "exact"
    value: str = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def _regex_ok(self) -> "ShortAnswerIn":
        if self.mode == "regex":
            try:
                re.compile(self.value)
            except re.error as e:
                raise ValueError(f"Неверный шаблон: {e}") from None
        return self


class TestIn(BaseModel):
    input: str = Field("", max_length=100_000)
    expected: str = Field(max_length=100_000)


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    statement: str = Field(min_length=1, max_length=50_000)
    type: TaskType
    subject_id: UUID | None = None
    subject_name: str | None = Field(None, max_length=80)
    topic_id: UUID | None = Field(None, description="Тема рубрикатора; предмет задачи берётся из неё")
    exam_item_ids: list[UUID] = Field(default_factory=list, max_length=10, description="Задания ЕГЭ/ОГЭ")
    difficulty: int = Field(1, ge=1, le=3)
    tags: list[str] = Field(default_factory=list, max_length=10)
    explanation: str = Field("", max_length=50_000)
    theory_material_id: UUID | None = None
    file_mode: Literal["none", "optional", "required"] = "none"
    options: list[OptionIn] = Field(default_factory=list, max_length=12)
    answers: list[ShortAnswerIn] = Field(default_factory=list, max_length=20)
    starter_code: str = Field("", max_length=20_000)
    forbidden_words: list[Annotated[str, Field(max_length=80)]] = Field(default_factory=list, max_length=50)
    show_failed_test: bool = False
    time_limit_s: float = Field(2, gt=0, le=10)
    memory_limit_mb: int = Field(128, ge=32, le=512)
    tests: list[TestIn] = Field(default_factory=list, max_length=50)
    robot_config: RobotConfig | None = None

    _title = field_validator("title")(_clean)

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str]) -> list[str]:
        return sorted({t.strip().lower()[:40] for t in value if t.strip()})

    @field_validator("forbidden_words")
    @classmethod
    def _words(cls, value: list[str]) -> list[str]:
        words = [word.strip() for word in value]
        if any(not word.isidentifier() for word in words):
            raise ValueError("Укажите имена или ключевые слова Python через запятую")
        return list(dict.fromkeys(words))

    @model_validator(mode="after")
    def _by_type(self) -> "TaskIn":
        if self.type == "choice":
            if len(self.options) < 2:
                raise ValueError("Нужно хотя бы два варианта ответа")
            if not any(o.is_correct for o in self.options):
                raise ValueError("Отметьте правильный вариант")
        if self.type == "short" and not self.answers:
            raise ValueError("Укажите правильный ответ")
        if self.type == "code" and not self.tests:
            raise ValueError("Добавьте хотя бы один тест-кейс")
        if self.type == "robot" and (self.robot_config is None or not self.robot_config.fields):
            raise ValueError("Добавьте хотя бы одно поле для Робота")
        if self.type != "long":
            self.file_mode = "none"
        return self


class TopicIn(BaseModel):
    subject_id: UUID | None = Field(None, description="Для раздела; тема наследует предмет раздела")
    subject_name: str | None = Field(None, max_length=80)
    parent_id: UUID | None = None
    title: str = Field(min_length=1, max_length=300)

    _title = field_validator("title")(_clean)


class TopicUpdate(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=300)
    position: int | None = Field(None, ge=0)

    _title = field_validator("title")(_clean)


class TopicOut(BaseModel):
    id: UUID
    subject_id: UUID
    subject_name: str
    parent_id: UUID | None
    title: str
    position: int
    count: int = Field(0, description="Задач прямо в этом узле (для выбранного scope)")


class TopicMove(BaseModel):
    topic_id: UUID


class OptionOut(BaseModel):
    id: UUID
    text: str
    is_correct: bool | None = Field(None, description="Только для автора и педагогов")


class ExamLabel(BaseModel):
    # Служебный предмет берём из каталога, независимо от рубрикатора преподавателя.
    exam_subject: str | None = Field(default=None, exclude=True)
    id: UUID
    label: str = Field(description="«ЕГЭ №8» — для чипов задач и занятий")
    title: str


class TaskSummary(BaseModel):
    id: UUID
    number: int = Field(0, description="Короткий номер задачи: «(100345) Задание 6»")
    title: str
    type: str
    difficulty: int
    subject_id: UUID | None
    subject_name: str | None
    topic_id: UUID | None
    topic_path: list[str] = Field(description="Раздел и тема: ['Дроби', 'Сложение и вычитание дробей']")
    exam_items: list[ExamLabel] = Field(default_factory=list)
    tags: list[str]
    status: str
    owner_id: UUID
    author_name: str
    updated_at: datetime


class TaskPassport(BaseModel):
    item_id: UUID
    exam_id: UUID
    kind: str
    subject_name: str
    title: str
    number: int
    skills: list[str]
    source: str
    edition: str | None
    files: int
    students: int
    percent: int | None


class TaskOut(TaskSummary):
    """Полная задача: для автора и педагогов — с ответами и тест-кейсами."""

    answer_layout: Literal["pair", "files", "pairs", "column"] | None = Field(None, exclude_if=lambda value: value is None)
    passports: list[TaskPassport] = Field(default_factory=list, exclude_if=lambda value: not value)

    statement: str
    explanation: str
    theory_material_id: UUID | None
    file_mode: str
    options: list[OptionOut]
    answers: list[dict[str, Any]] | None
    starter_code: str
    time_limit_s: float | None
    memory_limit_mb: int | None
    forbidden_words: list[str]
    show_failed_test: bool
    tests: list[TestIn] | None
    robot_config: dict[str, Any] | None = None
    review_comment: str | None
    can_edit: bool
    multiple: bool = Field(description="Выбор ответа: несколько правильных вариантов")


class TaskPage(BaseModel):
    items: list[TaskSummary]
    total: int
    details: list[TaskOut] | None = Field(None, description="С full=true — полные задачи (условие, ответы — кому можно) в том же порядке")


# ---------- решение ----------


class AnswerIn(BaseModel):
    option_ids: list[UUID] | None = None
    text: str | None = Field(None, max_length=20_000)
    code: str | None = Field(None, max_length=100_000)


class SubmissionIn(BaseModel):
    context_type: Literal["practice", "assignment"] = "practice"
    context_id: UUID
    answer: AnswerIn
    file_ids: list[UUID] = Field(default_factory=list, max_length=5)


class FileRef(BaseModel):
    id: UUID
    filename: str
    mime: str
    size: int
    url: str | None = None


class FailedTestOut(TestIn):
    number: int
    output: str


class CodeCaseSummary(BaseModel):
    """Безопасная сводка по тесту для ученика: статус, время и текст ошибки кода (без скрытых входов/выходов)."""

    number: int
    status: str
    time_ms: int | None = None
    error: str | None = None


class SubmissionOut(BaseModel):
    failed_test: FailedTestOut | None = None
    forbidden_word: str | None = None
    id: UUID
    task_id: UUID
    student_id: UUID
    context_type: str
    context_id: UUID
    answer: dict[str, Any]
    files: list[FileRef]
    status: str
    score: float | None
    failed_case: int | None
    failure: str | None
    teacher_comment: str | None
    created_at: datetime
    checked_at: datetime | None
    reviewed_at: datetime | None = Field(None, description="Когда проверил или изменил педагог")
    code_cases: list[CodeCaseSummary] | None = None
    run_log: list[dict[str, Any]] | None = Field(None, description="Протокол прогона — только педагогу")
    task_title: str | None = Field(None, description="Название задачи — в истории ученика для педагога")
    task_type: str | None = None


class SolveView(BaseModel):
    """Задача глазами ученика: без правильных ответов и тест-кейсов."""

    task: TaskOut
    submissions: list[SubmissionOut]
    solved: bool
    explanation: str | None = Field(description="Разбор — после верного ответа или нескольких попыток")


class ReviewIn(BaseModel):
    score: float = Field(ge=0, le=1)
    comment: str = Field(min_length=1, max_length=5000)


# ---------- ЕГЭ / ОГЭ ----------


class ExamItemOut(BaseModel):
    id: UUID
    number: int
    title: str


class ExamOut(BaseModel):
    id: UUID
    kind: Literal["ege", "oge"]
    subject_id: UUID
    subject_name: str
    title: str
    items: list[ExamItemOut]


class ExamIn(BaseModel):
    kind: Literal["ege", "oge"]
    subject_id: UUID
    subject_name: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=120)

    _title = field_validator("title")(_clean)


class ExamItemIn(BaseModel):
    number: int = Field(ge=1, le=99)
    title: str = Field(min_length=1, max_length=200)

    _title = field_validator("title")(_clean)


class ExamItemUpdate(BaseModel):
    number: int | None = Field(None, ge=1, le=99)
    title: str | None = Field(None, min_length=1, max_length=200)

    _title = field_validator("title")(_clean)


class Progress(BaseModel):
    """Решения по заданию экзамена: задачи (разные) и попытки."""

    attempted: int = Field(0, description="Сколько разных задач пробовал решить")
    solved: int = Field(0, description="Сколько из них решил верно")
    attempts: int = 0
    correct_attempts: int = 0
    last_at: datetime | None = None


class StudentProgress(Progress):
    student_id: UUID


class BoardRow(BaseModel):
    item_id: UUID
    number: int
    title: str
    theory: bool = Field(description="Материал: выдали теорию, как решать")
    practice: bool = Field(description="Практика: ученики решали сами, не на оценку")
    control: bool = Field(description="Контроль: проверили знания")
    done: bool
    done_at: datetime | None
    note: str | None = Field(description="Примечание педагога — ученику не показывается")
    progress: Progress
    by_student: list[StudentProgress] = Field(default_factory=list, description="Для группы — по каждому ученику")
    tasks_in_bank: int = Field(description="Опубликованных задач в банке по этому заданию")


class BoardPerson(BaseModel):
    id: UUID
    full_name: str


class ExamBoard(BaseModel):
    exam: ExamOut
    target_type: Literal["student", "group"]
    target_id: UUID
    can_edit: bool
    students: list[BoardPerson]
    rows: list[BoardRow]


class MarkIn(BaseModel):
    target_type: Literal["student", "group"]
    target_id: UUID
    item_id: UUID
    # Не переданное поле не меняется: разные галочки сохраняются независимо.
    theory: bool | None = None
    practice: bool | None = None
    control: bool | None = None
    done: bool | None = None
    note: str | None = Field(None, max_length=2000)


class ItemTaskProgress(BaseModel):
    task_id: UUID
    title: str
    type: str
    attempts: int
    solved: bool
    last_status: str
    last_at: datetime


# ---------- тесты, ДЗ, попытки ----------
# «Quiz» в названиях схем — чтобы не путать с тест-кейсами задач с кодом (TestIn).


class QuizItemIn(BaseModel):
    task_id: UUID
    points: int = Field(1, ge=1, le=100)
    solution_file: bool = Field(False, description="Ученик прикрепляет файл с решением (задание экзамена, короткий ответ или выбор); проверяет педагог")
    code_check: Literal["after", "live", "manual"] = Field(
        "after", description="Задача с кодом: after — тесты после сдачи; live — ученик проверяет сам по кнопке (в оценку — лучшая "
                             "проверка); manual — проверяет педагог",
    )


class QuizIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=5000)
    grade_level: int = Field(ge=1, le=11, description="Для какого класса тест (1–11)")
    subject_id: UUID | None = Field(None, description="Предмет (решение №59); не указан — самый частый у задач теста")
    subject_name: str | None = Field(None, max_length=80)
    order_mode: Literal["fixed", "random"] = "fixed"
    shuffle_options: bool = False
    time_mode: Literal["none", "total", "per_task"] = "none"
    time_limit_s: int | None = Field(None, ge=10, le=6 * 3600, description="Секунды: на весь тест или на каждое задание")
    module_id: UUID | None = Field(None, description="Модуль курса библиотеки, к которому относится тест (по желанию)")
    shared: bool = Field(False, description="Для всех, кто проходит курс: виден под модулем (только у автора курса)")
    items: list[QuizItemIn] = Field(default_factory=list, max_length=100)

    _title = field_validator("title")(_clean)

    @model_validator(mode="after")
    def _timer(self) -> "QuizIn":
        if self.time_mode == "none":
            self.time_limit_s = None
        elif self.time_limit_s is None:
            raise ValueError("Укажите ограничение времени")
        if len({i.task_id for i in self.items}) != len(self.items):
            raise ValueError("Задача добавлена в тест дважды")
        if self.shared and self.module_id is None:
            raise ValueError("«Для всех» — только у теста, привязанного к модулю курса")
        return self


class QuizItemOut(BaseModel):
    task_id: UUID
    points: int
    solution_file: bool = False
    code_check: str = "after"
    task: TaskSummary


class ModuleRef(BaseModel):
    """Модуль курса, к которому привязан тест или работа (решение №43)."""

    id: UUID
    title: str
    course_id: UUID
    course_title: str | None = None


class QuizOut(BaseModel):
    id: UUID
    title: str
    description: str
    grade_level: int | None
    order_mode: str
    shuffle_options: bool
    time_mode: str
    time_limit_s: int | None
    theme: str = Field(description="course — как у курса привязанного модуля, иначе classic (решение №44)")
    subject_id: UUID | None = None
    subject_name: str | None = None
    module: ModuleRef | None
    shared: bool = False
    visibility: str | None = Field(None, description="public, teachers или private — при модуле курса (решение №46)")
    published: bool = Field(False, description="Тест автора курса принят модератором вместе с курсом — его видят другие")
    pending: bool = Field(False, description="Показаны изменения, которые ждут проверки вместе с черновиком курса")
    can_edit: bool = Field(True, description="False — чужой тест автора курса: только просмотр и назначение")
    shared_with_me: bool = Field(False, description="Тестом поделился коллега (решение №58): смотреть, назначать, делиться")
    owner_name: str | None = Field(None, description="Автор чужого теста")
    review: Literal["new", "changed"] | None = Field(
        None, description="Модератору: тест ещё не принят с курсом (new) или показаны изменения на проверке (changed)")
    can_share: bool = Field(False, description="Можно поделиться с коллегой: свой тест или тест, которым поделились")
    items: list[QuizItemOut]
    max_score: int
    assignments_count: int
    updated_at: datetime


class QuizSummary(BaseModel):
    id: UUID
    title: str
    grade_level: int | None
    subject_name: str | None = None
    module: ModuleRef | None = None
    shared: bool = False
    visibility: str | None = None
    published: bool = False
    pending: bool = False
    tasks_count: int
    max_score: int
    time_mode: str
    time_limit_s: int | None
    assignments_count: int
    updated_at: datetime
    shared_with_me: bool = False
    owner_name: str | None = None


class TestShareIn(BaseModel):
    colleague_id: UUID


class TestShareOut(BaseModel):
    user_id: UUID
    full_name: str
    shared_by: UUID
    shared_by_name: str
    created_at: datetime
    can_remove: bool = Field(description="Закрыть доступ может автор теста и тот, кто поделился")


class GradeScale(BaseModel):
    """С какого процента ставится оценка; ниже границы «3» — 2."""

    five: int = Field(85, ge=1, le=100)
    four: int = Field(65, ge=1, le=100)
    three: int = Field(45, ge=1, le=100)

    @model_validator(mode="after")
    def _order(self) -> "GradeScale":
        if not self.five > self.four > self.three:
            raise ValueError("Границы оценок должны убывать: для «5» — больше, чем для «4», для «4» — больше, чем для «3»")
        return self

    def stored(self) -> dict[str, int]:
        return {"5": self.five, "4": self.four, "3": self.three}


class AssignmentPartItem(BaseModel):
    task_id: UUID
    number: int
    title: str
    points: int


class AssignmentPart(BaseModel):
    """Состав выданной работы для правки баллов: без вариантов — одна часть, иначе — по части на вариант."""

    variant: int | None
    test_id: UUID | None
    test_title: str
    items: list[AssignmentPartItem]
    test_points: list[int | None] = Field(description="Баллы в тесте сейчас — по тем же заданиям (null — задачу убрали из теста)")


class AssignmentTarget(BaseModel):
    target_type: str
    target_id: UUID
    target_title: str


class AssignmentUpdate(BaseModel):
    """Изменить уже выданную работу (решение №52). Поля, которых нет в запросе, не меняются. Баллы, критерии и
    «результаты после проверки» пересчитывают сданные попытки; состав заданий не меняется."""

    title: str | None = Field(None, min_length=1, max_length=200)
    opens_at: datetime | None = Field(None, description="null — открыта сразу")
    deadline: datetime | None = Field(None, description="null — без срока")
    max_attempts: int | None = Field(None, ge=1, le=50, description="null — без ограничений")
    grade_scale: GradeScale | None = None
    result_after_review: bool | None = None
    points: list[list[int]] | None = Field(
        None, description="Баллы за задания по порядку — у каждого варианта свой список (без вариантов — один)",
    )
    points_from_tests: bool = Field(False, description="Взять баллы из тестов (если их поправили после назначения)")

    _title = field_validator("title")(_clean)

    @model_validator(mode="after")
    def _rules(self) -> "AssignmentUpdate":
        for value in (self.opens_at, self.deadline):
            if value is not None and value.tzinfo is None:
                raise ValueError("Время нужно передавать с часовым поясом")
        if self.points is not None and any(not 1 <= p <= 100 for v in self.points for p in v):
            raise ValueError("Баллы за задание — от 1 до 100")
        return self


class AssignIn(BaseModel):
    hands_enabled: bool = True
    kind: Literal["test", "homework", "live"] = Field(
        "test", description="Просто тест / тест на дом (к уроку) / тест на уроке (к уроку, прогресс в реальном времени)"
    )
    title: str | None = Field(None, max_length=200, description="Название назначения для учеников; по умолчанию — название теста")
    target_type: Literal["student", "group"]
    target_id: UUID
    lesson_id: UUID | None = Field(None, description="Урок в расписании — для ДЗ и теста на уроке; нужен и для оценки в журнал")
    opens_at: datetime | None = Field(None, description="Когда откроется; по умолчанию — сразу")
    deadline: datetime | None = Field(None, description="Когда закроется; по умолчанию — не закрывается")
    max_attempts: int | None = Field(1, ge=1, le=50, description="Сколько попыток; null — без ограничений (засчитывается лучшая)")
    grade_scale: GradeScale = Field(default_factory=lambda: GradeScale(), description="Критерии оценки: с какого процента 5, 4, 3")
    grade_to_journal: bool = Field(False, description="Оценка в журнал — отдельной колонкой работы, без привязки к уроку")
    grade_type_id: UUID | None = None
    ai_proctoring_required: bool = False
    ai_proctoring: bool = False
    proctoring: bool = Field(False, description="Прокторинг — тариф «ТестМатика Plus»; ученик даёт согласие при старте")
    result_after_review: bool = Field(False, description="Итог и оценка — ученику только после проверки педагогом")
    variant_test_ids: list[UUID] = Field(
        default_factory=list, max_length=9,
        description="Варианты (решение №48): тесты 2-го, 3-го… вариантов; 1-й — сам тест. Работа одна, у учеников разные тесты",
    )
    variants: dict[UUID, int] = Field(
        default_factory=dict,
        description="Вручную: ученик → номер варианта (с 1). Остальным варианты раздаются автоматически — поровну, вперемешку",
    )

    _title = field_validator("title")(_clean)

    @model_validator(mode="after")
    def _rules(self) -> "AssignIn":
        if len(set(self.variant_test_ids)) != len(self.variant_test_ids):
            raise ValueError("Один тест выбран в нескольких вариантах")
        if any(not 1 <= v <= len(self.variant_test_ids) + 1 for v in self.variants.values()):
            raise ValueError("Номер варианта вне списка вариантов")
        for value in (self.opens_at, self.deadline):
            if value is not None and value.tzinfo is None:
                raise ValueError("Время нужно передавать с часовым поясом")
        if self.opens_at and self.deadline and self.deadline <= self.opens_at:
            raise ValueError("Тест должен закрываться позже, чем откроется")
        if self.kind in ("homework", "live") and self.lesson_id is None:
            raise ValueError("Выберите урок, к которому относится тест")
        if self.kind == "test":
            self.lesson_id = None
        if self.grade_to_journal and self.grade_type_id is None:
            raise ValueError("Для оценки в журнал выберите тип оценки")
        return self


class AttemptBrief(BaseModel):
    viewing_index: int | None = None
    hand_up: bool = False
    id: UUID
    number: int
    status: str
    started_at: datetime
    submitted_at: datetime | None
    auto_submitted: bool
    finished_by_teacher: bool = False
    screen_sharing: bool = Field(False, description="Прокторинг: показывает экран (по данным сервера видеосвязи)")
    answered: int = Field(description="Сколько заданий с ответом (для прогресса на уроке)")
    correct: int | None = Field(None, description="Сколько заданий решено верно (после сдачи)")
    ends_at: datetime | None = Field(None, description="Таймер на весь тест: когда время выйдет")
    current_ends_at: datetime | None = Field(None, description="Таймер на задание: когда выйдет время текущего")
    total: int
    score: float | None
    max_score: float
    percent: float | None
    grade: int | None
    checked: bool
    task_statuses: list[str] | None = Field(
        None,
        description="Педагогу — статус каждого задания попытки (correct / incorrect / partial / pending / answered / empty)",
    )


class VariantOut(BaseModel):
    number: int
    test_id: UUID | None
    test_title: str
    tasks_count: int
    max_score: int
    settings: dict[str, Any] = Field(description="Таймер, порядок, оформление — как у теста варианта")


class VariantSet(BaseModel):
    variant: int = Field(ge=1, le=100)


class AssignmentStudentOut(BaseModel):
    student_id: UUID
    full_name: str
    variant: int | None = Field(None, description="Номер варианта (решение №48); null — у работы нет вариантов")
    allowed_attempts: int
    attempts: list[AttemptBrief]
    proctor_alerts: int = Field(0, description="Прокторинг: сколько раз уходил со вкладки или прекращал показ экрана")


class AssignmentOut(BaseModel):
    practice_exam_id: UUID | None = None
    practice_batch_id: UUID | None = None
    id: UUID
    test_id: UUID | None
    is_module: bool = False
    paused_at: datetime | None = None
    hands_enabled: bool = True
    title: str = Field(description="Название назначения — его видят ученики")
    test_title: str = Field(description="Название теста на момент назначения — для педагога")
    grade_level: int | None = Field(None, description="Для какого класса тест")
    description: str
    kind: str
    ai_proctoring_required: bool = False
    ai_proctoring: bool = False
    proctoring: bool = False
    target_type: str
    target_id: UUID
    target_title: str
    teacher_id: UUID
    teacher_name: str
    teacher_view: bool = Field(False, description="Смотрящий ведёт работу: автор или педагог класса с правом (решение №61)")
    lesson_id: UUID | None
    module: ModuleRef | None = None
    opens_at: datetime | None
    deadline: datetime | None
    not_open_yet: bool
    overdue: bool
    closed: bool
    max_attempts: int | None = Field(description="Попыток на ученика; null — без ограничений")
    settings: dict[str, Any]
    tasks_count: int = Field(description="Заданий — у ученика в его варианте, у педагога — в 1-м варианте")
    max_score: int
    variants: list[VariantOut] | None = Field(None, description="Педагогу — варианты работы (решение №48)")
    grade_scale: dict[str, int] = Field(description="С какого процента 5, 4, 3: {\"5\": 85, \"4\": 65, \"3\": 45}")
    needs_review: bool = Field(False, description="К заданиям прикладывают файлы с решением — итог после проверки педагогом")
    result_after_review: bool = Field(False, description="Так выбрано при назначении: итог и оценка — после проверки педагогом")
    grade_to_journal: bool
    grade_type_id: UUID | None
    created_at: datetime
    # Педагогу — сводка по ученикам, ученику — только его строка.
    students: list[AssignmentStudentOut]
    can_start: bool = Field(False, description="Ученику: можно начать новую попытку")
    server_time: datetime | None = Field(None, description="Для точного таймера на клиенте")
    attempts_left: int | None = Field(None, description="Ученику: сколько попыток осталось; null — без ограничений")


class AttemptTask(BaseModel):
    practice_correct: bool | None = None
    practice_best: bool | None = None
    teacher_version: int = 0
    """Задание в попытке глазами ученика; после сдачи — с результатом."""

    task: TaskOut
    points: int
    answer: dict[str, Any] | None
    files: list[FileRef]
    locked: bool = Field(description="Таймер на задание: время вышло или задание пройдено")
    solution_optional: bool = False
    solution_file: bool = Field(False, description="Нужно прикрепить файл с решением")
    code_check: str | None = Field(None, description="Задача с кодом: after, live или manual (решение №49)")
    check: "CodeCheckOut | None" = Field(None, description="Проверка по кнопке: последняя и сколько всего")
    result: SubmissionOut | None = None
    earned: float | None = None


class CodeEditIn(BaseModel):
    code: str = Field(max_length=50_000)


class CodeCheckIn(BaseModel):
    teacher_version: int = 0
    code: str = Field(min_length=1, max_length=50_000)


class CodeCheckOut(BaseModel):
    failed_test: FailedTestOut | None = None
    forbidden_word: str | None = None
    """Проверка кода по кнопке «Проверить»: ученику — только сколько тестов не прошло (решение №49)."""

    status: str = Field(description="checking, correct, incorrect, hidden или error")
    failed: int | None = Field(None, description="Сколько тестов не прошло")
    total: int | None = None
    count: int = Field(description="Сколько раз проверял")
    passed_once: bool = Field(False, description="Хоть одна проверка прошла все тесты — это и пойдёт в оценку")


AttemptTask.model_rebuild()


class AttemptOut(BaseModel):
    module_session: dict | None = None
    paused_at: datetime | None = None
    hands_enabled: bool = True
    hand_up: bool = False
    id: UUID
    assignment_id: UUID
    self_study: bool = Field(False, description="Самостоятельное прохождение общего теста курса — без проверки педагогом")
    title: str
    student_id: UUID
    number: int
    status: str
    settings: dict[str, Any]
    started_at: datetime
    ends_at: datetime | None
    current_index: int
    current_ends_at: datetime | None
    submitted_at: datetime | None
    auto_submitted: bool
    score: float | None
    max_score: float
    percent: float | None
    grade: int | None
    checked: bool
    task_statuses: list[str] | None = Field(
        None,
        description="Педагогу — статус каждого задания попытки (correct / incorrect / partial / pending / answered / empty)",
    )
    needs_review: bool = Field(False, description="Работу проверяет педагог (файлы с решением)")
    results_hidden: bool = Field(False, description="Ученику: «верно/неверно» и разбор — после проверки педагогом (решение №49)")
    reviewed_at: datetime | None = None
    grade_override: int | None = Field(None, description="Оценку поставил педагог вручную")
    grade_scale: dict[str, int] = Field(default_factory=dict)
    server_time: datetime = Field(description="Для точного таймера на клиенте")
    ai_proctoring: bool = False
    proctoring: bool = False
    finished_by_teacher: bool = False
    screen_ok: bool = Field(True, description="Прокторинг: сервер видит показ экрана — ответы принимаются")
    tasks: list[AttemptTask]


class AttemptStatusOut(BaseModel):
    """Лёгкий статус попытки — опрашивает страница теста с прокторингом."""

    status: str
    screen_ok: bool
    finished_by_teacher: bool


class AddStudentsIn(BaseModel):
    """Добавить отдельных привязанных учеников в уже назначенную работу."""

    student_ids: list[UUID] = Field(min_length=1, max_length=100)
    variants: dict[UUID, int] = Field(
        default_factory=dict,
        description="Номер варианта (с 1) для конкретных учеников; остальным — поровну",
    )


class RemoveStudentsIn(BaseModel):
    """Убрать работу у части учеников: перечисленных или у всех, кто её не сдал."""

    student_ids: list[UUID] = Field(default_factory=list, max_length=500)
    not_submitted: bool = Field(False, description="У всех, у кого нет сданной попытки")


class RemovedOut(BaseModel):
    removed: int = Field(description="У скольких учеников работа убрана")
    deleted: bool = Field(description="Учеников не осталось — назначение удалено целиком")


class AttemptReviewIn(BaseModel):
    """Проверка работы педагогом: какие задания засчитать (только изменённые) и оценка (null — по критериям)."""

    tasks: dict[UUID, bool] = Field(default_factory=dict, description="id задачи → решено верно (все баллы или 0)")
    points: dict[UUID, float] = Field(
        default_factory=dict, description="id задачи → сколько баллов засчитать (от 0 до баллов за задание) — частичный балл"
    )
    grade: int | None = Field(None, ge=1, le=5)


class DraftIn(BaseModel):
    teacher_version: int = 0
    answer: AnswerIn
    file_ids: list[UUID] = Field(default_factory=list, max_length=5)


class StartIn(BaseModel):
    ai_consent_id: UUID | None = None
    consent: bool = Field(False, description="Согласие на прокторинг — обязательно, если он включён")


class ProctorEventIn(BaseModel):
    kind: Literal["screen_share_started", "screen_share_stopped", "tab_hidden", "tab_visible", "focus_lost", "focus_back",
                  "camera_requested", "camera_on", "camera_off"]


class ProctorEventOut(BaseModel):
    kind: str
    at: datetime


class ProctorStudent(BaseModel):
    id: UUID
    full_name: str
    attempt_id: UUID | None = Field(description="Идущая попытка")


class ProctorAccess(BaseModel):
    """Для video: кто этот пользователь в прокторинге назначения."""

    role: Literal["teacher", "student"]
    assignment_id: UUID
    teacher_id: UUID
    title: str
    closed: bool
    attempt_id: UUID | None = Field(None, description="Ученику — идущая попытка (без неё к экрану не подключиться)")
    students: list[ProctorStudent] = Field(default_factory=list, description="Педагогу — ученики назначения")


class CourseTestOut(BaseModel):
    """Общий тест курса под модулем (решение №44); ученику — его самостоятельная работа по нему, если начинал."""

    id: UUID
    title: str
    description: str
    owner_id: UUID
    tasks_count: int
    max_score: int
    time_mode: str
    time_limit_s: int | None
    visibility: str = Field(description="public — ученикам и педагогам, teachers — только педагогам")
    self_assignment: AssignmentOut | None = None
    review: Literal["new", "changed"] | None = Field(
        None, description="Модератору (review=true): new — тест ещё не принят с курсом, changed — изменения ждут проверки")
