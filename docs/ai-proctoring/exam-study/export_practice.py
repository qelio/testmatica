"""Сборка компактной карты информатики для индивидуальных работ из проверенных таблиц."""
import argparse
import json
from pathlib import Path

from check import main as validate, rows

TARGET = Path(__file__).resolve().parents[3] / "web/src/components/learning/practice-guide.json"


def render():
    validate()
    minutes = {k: int(m) for year, k, *_, m in rows("fipi") if year == "2027"}
    skills = {k: dict(name=name, probe=probe, parents=parents.split())
              for k, name, parents, probe in rows("foundations")}
    numbers = {k: dict(title=title, base=base.split(), transfer=transfer,
                       error=error, minutes=minutes[k])
               for k, title, base, _, _, error, transfer in rows("guide")}
    # Частые операции слабо различают подтипы внутри одного номера.
    for item in numbers.values():
        item["common"] = []
    for key, operation, count, total in rows("operations"):
        if 10 * int(count) >= 7 * int(total):
            numbers[key]["common"].append(operation)
    return json.dumps(dict(year=2027, skills=skills, numbers=numbers), ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Проверить сборку без перезаписи")
    value = render()
    if parser.parse_args().check:
        if TARGET.read_text(encoding="utf-8") != value:
            raise SystemExit("Карта изменилась. Выполните export_practice.py без --check")
    else:
        TARGET.write_text(value, encoding="utf-8")
