"""Формы ответа ЕГЭ. В публичную форму не попадают значения и длины эталонов."""

import re
from typing import Literal

from .models import SHORT

Layout = Literal["pair", "files", "pairs", "column"]
_SUBJECTS = {"Информатика", "Информатика и ИКТ"}


def _width(answer):
    value = answer["value"].strip()
    if answer.get("mode") == "regex":
        # Только два формата, созданные прежним импортом. Числа в произвольной
        # регулярке могут быть квантификаторами, их считать полями нельзя.
        shape = re.sub(r"[0-9]+", "#", value)
        n = shape.count("#")
        if n and shape in (
            r"^\D*" + r"\D+".join(["#"] * n) + r"\D*$",
            "^" + r"[\s,;&]*".join(["#"] * n) + "$",
        ):
            return n
        return None
    if re.fullmatch(r"[+-]?[0-9]+(?:[\s&;]+[+-]?[0-9]+)*", value):
        return len(re.split(r"[\s&;]+", value))
    return None


def layout(task, labels) -> Layout | None:
    if task.type != SHORT:
        return None
    numbers = {
        x.label
        for x in labels
        if x.label.startswith("ЕГЭ №") and x.exam_subject in _SUBJECTS
    }
    if len(numbers) != 1:
        return None
    label = numbers.pop()
    widths = {_width(a) for a in task.answers}
    if not widths or None in widths:
        return None
    if label == "ЕГЭ №25":
        if widths == {1}:
            return None
        if "в один столбец" in task.statement.lower():
            return "column"
        if all(n % 2 == 0 for n in widths):
            return "pairs"
        if all(n % 2 for n in widths) and "во втором" not in task.statement.lower():
            return "column"
        return None
    if label == "ЕГЭ №27" and widths == {4}:
        return "files"
    if label in {"ЕГЭ №17", "ЕГЭ №18", "ЕГЭ №20", "ЕГЭ №26", "ЕГЭ №27"} and widths == {
        2
    }:
        return "pair"
    if label in {"ЕГЭ №18", "ЕГЭ №20"} and widths <= {1, 2}:
        text = task.statement.lower()
        if (
            2 in widths
            or ("максимальн" in text and "минимальн" in text)
            or any(
                x in text
                for x in (
                    "пара чисел",
                    "два значения",
                    "два числа",
                    "без разделителей",
                    "без разделительных знаков",
                    "пару чисел",
                    "два наименьших",
                )
            )
        ):
            return "pair"
    return None


async def compact_pair(session, task, answer):
    """Раньше некоторые пары записывались слитно. Не расширяем проверку обычных чисел."""
    if (
        task.type != SHORT
        or not task.exam_item_ids
        or not re.fullmatch(r"[0-9]+\t[0-9]+", answer.get("text") or "")
        or not any(_width(a) == 1 for a in task.answers)
    ):
        return False
    from .views import exam_labels

    labels = await exam_labels(session, task.exam_item_ids)
    return layout(task, labels.values()) == "pair" and any(
        item.label in {"ЕГЭ №18", "ЕГЭ №20"} for item in labels.values()
    )
