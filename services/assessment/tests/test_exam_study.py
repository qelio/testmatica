"""Исследовательская диагностика не изменяет банк и не отправляет условия без явного запуска."""
import pytest

from scripts.exam_axes import AXES, OPTIONS, detect, focus
from scripts.exam_study import analyze


def test_catalog_scopes_and_shapes():
    tasks = [
        dict(exam="ege", number=17, id=1, text="Пара чисел с суммой 40"),
        dict(exam="ege", number=17, id=2, text="Пара  чисел с суммой 125"),
        dict(exam="oge", number=0, id=1, text="Пара чисел с суммой 40"),
    ]
    first, second, archive = analyze(tasks)
    assert first["group"] == second["group"] != archive["group"]
    assert "axis" not in archive and "text" not in first
    assert "prediction" not in first
    with pytest.raises(ValueError, match="Повтор"):
        list(analyze(tasks + tasks))


def test_axes_and_question():
    assert set(OPTIONS) == set(AXES)
    for k, (_, labels) in AXES.items():
        assert len(OPTIONS[k]) == len(set(labels.split()))
    assert detect("e17", "Найдите число четвёрок.") == "четвёрки"
    assert detect("e12", "Сколько символов в исходной строке?") == "обратное"
    assert detect("e23", "Траектория содержит число 9 и не содержит число 11.") == "оба"
    assert detect("e22", "Определите минимальное время, через которое завершится работа всей системы. "
                         "Пример. Завершится процесс 5.") == "время"
    assert "вопрос" in focus("e12", "начало " * 800 + "вопрос")
    assert "пример" not in focus("o16", "Найти минимум. Пример работы программы")


def test_catalog_has_all_skill_scopes():
    from app.exam_catalog import DEFAULT_EXAMS
    from app.skill_suggestion import SKILLS
    from app.skill_patterns import PATTERNS

    for kind, _, items in DEFAULT_EXAMS["Информатика"]:
        for n in range(1, len(items)+1):
            assert SKILLS[kind, n]
    assert set(PATTERNS) <= set(SKILLS)
