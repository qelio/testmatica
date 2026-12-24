"""Версии правил и предварительный тариф для локальных испытаний."""

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from .models import Rule, Tariff

GLOBAL_RULE = (
    "Проверять использование ИИ-чатов, готовых решений, поиска условия и мессенджеров. "
    "Отличать уведомление от переписки. Одного переключения окна или отсутствия ожидаемой программы "
    "недостаточно для вывода. Привести таймкоды и оставить решение педагогу."
)


LEGACY_CODE = ("Допустимы встроенный редактор, IDLE, VS Code, PyCharm и КуМир. "
               "Проверить крупные вставки, историю изменений и запусков программы.")


def instruction(number: int) -> str:
    if number in (1, 13, 15):
        return "Допустимы бумага, доска, Paint, схемы и неподвижный экран."
    if number in (3, 9, 18, 22):
        return "Ожидается табличный процессор (Excel, Calc, Google Sheets). Отметить отсутствие работы с таблицами."
    if number == 10:
        return "Допустимы текстовый редактор и поиск внутри документа."
    if number in (4, 7, 11):
        return "Ожидаются расчёты на бумаге или схемы."
    return ("Разрешена любая внешняя среда программирования. Учитывать видимую работу с файлами, "
            "кодом, терминалом и результатами запуска, даже если название программы неизвестно.")


class Pricing(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    hour_kop: int = Field(12000, ge=1, le=1_000_000)
    step_s: int = Field(3600, ge=1, le=3600)
    startup_s: int = Field(360, ge=0, le=3600)
    idle_s: int = Field(240, ge=0, le=3600)
    seconds_per_45min: int = Field(90, ge=1, le=3600)
    minimum_kop: int = Field(18900, ge=1, le=1_000_000)
    overhead_kop: int = Field(0, ge=0, le=100_000)
    reserve_pct: int = Field(10, ge=0, le=100)
    markup_pct: int = Field(40, ge=0, le=500)
    commission_pct: int = Field(0, ge=0, le=50)

    def calculate(self, items: list[dict]) -> dict:
        duration = sum(i["duration_s"] for i in items)
        work = sum((i["duration_s"] * self.seconds_per_45min + 2699) // 2700 for i in items)
        elapsed = self.startup_s + work + self.idle_s
        billed = ((elapsed + self.step_s - 1) // self.step_s) * self.step_s
        gpu = (billed * self.hour_kop + 3599) // 3600
        # Денежные суммы округляются вверх до целой копейки.
        numerator = (gpu + self.overhead_kop) * (100 + self.reserve_pct) * (100 + self.markup_pct)
        divisor = 100 * (100 - self.commission_pct)
        return dict(students_count=len({i["student_id"] for i in items}), attempts_count=len(items),
                    recording_seconds=duration, estimated_processing_seconds=self.startup_s + work,
                    billed_seconds=billed, minimum_kop=self.minimum_kop, currency="RUB",
                    amount_kop=max(self.minimum_kop, (numerator + divisor - 1) // divisor))


async def seed(session):
    await session.execute(insert(Rule).values([
        dict(number=n, version=1, instruction=instruction(n)) for n in range(1, 28)
    ]).on_conflict_do_nothing())
    # Обновляем только прежние типовые правила, сохраняя редакции педагогов и старые заказы.
    legacy = list(await session.scalars(select(Rule.number).where(
        Rule.version == 1, Rule.author_id.is_(None), Rule.instruction == LEGACY_CODE)))
    if legacy:
        await session.execute(insert(Rule).values([
            dict(number=n, version=2, instruction=instruction(n)) for n in legacy
        ]).on_conflict_do_nothing())
    await session.execute(insert(Tariff).values(version=1, parameters=Pricing().model_dump()).on_conflict_do_nothing())


async def versions(session):
    rows = await session.execute(select(Rule.number, func.max(Rule.version)).group_by(Rule.number))
    return {str(n): v for n, v in rows}
