"""Локальная диагностика условий в формате JSONL. Не пишет в банк и не выводит тексты."""
import argparse
import json
import re
import sys

from .exam_axes import AXES, detect, local_prediction, normalize, numbered_prediction

# Это только упоминания в тексте. Они не означают, что ученик применял конкретный метод.
CUES = {
    "пределы": r"не более|не менее|не превыш|включительно",
    "минимум": r"минимальн|наименьш|кратчайш",
    "максимум": r"максимальн|наибольш",
    "количество": r"сколько|количеств|подсчита",
    "сумма": r"\bсумм",
    "среднее": r"средн(?:ее|ий|яя|его|юю)\b",
    "чётность": r"\b(?:не)?четн",
    "делимость": r"\bкратн|делится|делятся|остат[ок]+ от деления",
    "соседство": r"подряд|соседн|рядом",
    "группа": r"кластер|группиров",
    "маска": r"\bмаск",
    "единицы объёма": r"\b[гкм]?(?:байт|бит)",
    "кодирование": r"кодир|кодово|закод|шифр",
    "системы счисления": r"счислен|двоичн|восьмеричн|десятичн|ричн",
    "таблица": r"таблиц|столбц|ячейк",
    "логическое условие": r"логическ|высказыван|истинн|ложн",
    "строка": r"строк|символ|подстрок",
    "исполнитель": r"команд|исполнител|робот|черепах",
    "программа": r"программ|алгоритм",
    "повторение": r"\bпока\b|\bwhile\b|\bfor\b|цикл|повтори",
    "граф": r"\bграф(?:а|е|ом|у)?\b|вершин|ребр",
    "маршрут": r"маршрут|путей|\bпуть\b",
    "время": r"врем[яе]|длительност|продолжительност",
    "файл": r"файл|каталог|архив",
    "иллюстрация": r"рисунк|рисунок|изображен|схем",
    "выбор варианта": r"выберите одно из",
}
SEARCHES = {k: re.compile(v).search for k, v in CUES.items()}


def analyze(records, predictor=None):
    seen = set()
    groups = {}
    for r in records:
        kind, n, identifier = r["exam"], r["number"], r["id"]
        if kind not in ("ege", "oge") or type(identifier) is not int or identifier <= 0:
            raise ValueError("Проверьте вид экзамена и ID")
        if type(n) is not int or not 0 <= n <= (27 if kind == "ege" else 16):
            raise ValueError("Вне основного каталога задайте number=0")
        if (kind, identifier) in seen:
            raise ValueError(f"Повтор карточки {kind} {identifier}")
        seen.add((kind, identifier))
        key = kind[0] + str(n)
        t = normalize(r["text"])
        if not t:
            raise ValueError(f"Пустое условие {kind} {identifier}")
        # Сходство каркаса не доказывает тождество файлов, формул и рисунков.
        shape = (key, re.sub(r"\d+", "#", t))
        group = groups.setdefault(shape, len(groups) + 1)
        result = dict(exam=kind, id=identifier, number=n, length=len(t), group=group,
                      cues=[name for name, search in SEARCHES.items() if search(t)])
        if key in AXES:
            result["axis"] = detect(key, t)
            if predictor:
                result["prediction"], result["tokens"] = predictor(key, r["text"])
        yield result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=["labels", "numbers"], help="Запустить Qwen через локальную Ollama")
    args = parser.parse_args()
    predict = {"labels": local_prediction, "numbers": numbered_prediction}.get(args.model)
    for result in analyze(map(json.loads, sys.stdin), predict):
        print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
