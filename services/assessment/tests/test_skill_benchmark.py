import json
from collections import Counter

import pytest

from app.skill_suggestion import MODEL, SKILLS, enrich
from scripts.skill_benchmark import corpus, read_logs, report, score


def test_corpus_and_validation(tmp_path):
    reference = corpus()
    assert len(reference) == 312
    assert set(Counter(r["family"] for r in reference.values()).values()) == {3}
    assert set(Counter((r["exam"], r["number"]) for r in reference.values()).values()) == {24}
    for r in reference.values():
        assert set(r["expected"]) <= set(SKILLS[r["exam"], r["number"]])
    path = tmp_path / "run.jsonl"
    row = dict(next(iter(reference.values())), found=[], evidence="", model=MODEL)
    path.write_text(json.dumps(row) + "\n")
    with pytest.raises(ValueError, match="Не хватает"):
        read_logs([path])
    with pytest.raises(ValueError, match="Дубль"):
        read_logs([path, path])
    path.write_text(json.dumps(row | {"expected": []}))
    with pytest.raises(ValueError, match="изменение"):
        read_logs([path])


def test_metrics():
    rows = [dict(family="g", expected=["a", "b"], found=x) for x in [["a"], ["a", "b"], []]]
    rows.extend(dict(family="h", expected=["c"], found=["b"]) for _ in range(3))
    assert score(rows, "found") == dict(n=6, exact=1, empty=1, tp=3, fp=3, fn=6, stable=1, families=2)
    blank = [dict(**r, found=[], evidence="") for r in corpus().values()]
    assert "| Контроль · до | 0/117 |" in report(blank)


def test_combined_signals():
    raw = dict(model=MODEL, skills=["таблица истинности"], evidence="Дана функция.")
    text = "Дана функция. Выберите формулу по таблице истинности."
    result = enrich("ege", 2, text, raw)
    assert set(result["skills"]) == {"таблица истинности", "логическое выражение"}
    assert raw["skills"] == ["таблица истинности"]
    assert not enrich("ege", 2, text, dict(raw, invalid=True))["skills"]
    empty = dict(model=MODEL, skills=[], evidence="")
    assert enrich("oge", 7, "Задача. Соберите URL файла.", empty)["evidence"] == "Соберите URL файла."
    assert not enrich("ege", 7, "Соберите URL файла.", empty)["skills"]
    assert not enrich("ege", 7, "Смотрите рисунок.", empty)["skills"]
    assert enrich("ege", 9, "Выберите строки без повторов.",
                  dict(raw, skills=["повторяющиеся значения"]))["skills"] == ["все числа различны"]
