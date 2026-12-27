"""Локальная проверка на авторских фрагментах. Входные данные не содержат ответов учеников."""
import argparse
import asyncio
import json
import time
from collections import defaultdict
from pathlib import Path

from app.skill_suggestion import MODEL, baseline, enrich

ROOT = Path(__file__).parent / "skills"
LABELS = json.loads((ROOT / "labels.json").read_text())


def cases(path):
    group = None
    for line in path.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        if line.startswith("["):
            exam, number = line.strip("[]").split()
            group = (exam, int(number))
            index = 0
            continue
        codes, *texts = line.split("|")
        index += 1
        if not codes or any(i not in "123456789" for i in codes):
            raise ValueError(line)
        labels = [LABELS[f"{exam} {number}"][int(i)-1] for i in codes]
        if len(texts) != 3 or len(set(labels)) != len(labels) or not all(texts):
            raise ValueError(line)
        for version, text in enumerate(texts, 1):
            family = f"{group[0]}-{group[1]:02}-{index}"
            yield dict(id=f"{family}-{version}", family=family, exam=group[0], number=group[1],
                       expected=labels, text=text)


async def run(path):
    for case in cases(path):
        start = time.monotonic()
        result = await baseline(case["exam"], case["number"], case["text"])
        print(json.dumps(dict(**case, invalid=result.get("invalid", False), found=result["skills"], evidence=result["evidence"], model=MODEL,
                              seconds=round(time.monotonic()-start, 3)), ensure_ascii=False), flush=True)


def corpus():
    rows = [row for path in sorted(ROOT.glob("*.txt")) for row in cases(path)]
    if not rows or len({r["id"] for r in rows}) != len(rows) or len({r["text"] for r in rows}) != len(rows):
        raise ValueError("Повтор идентификатора или текста в выборке")
    return {r["id"]: r for r in rows}


def read_logs(paths):
    reference, results = corpus(), {}
    for path in paths:
        for line in path.read_text().splitlines():
            row = json.loads(line)
            key = row["id"]
            if key in results or key not in reference or any(row[k] != v for k, v in reference[key].items()):
                raise ValueError(f"Дубль или изменение эталона {key}")
            allowed = LABELS[f"{row['exam']} {row['number']}"]
            if (row["model"] != MODEL or not isinstance(row["found"], list)
                    or len(row["found"]) > 3 or any(v not in allowed for v in row["found"])
                    or not isinstance(row.get("evidence"), str) or row["evidence"] not in row["text"]):
                raise ValueError(f"Неверный результат {key}")
            results[key] = row
    if missing := reference.keys() - results.keys():
        raise ValueError(f"Не хватает {len(missing)} результатов")
    return [results[key] for key in sorted(results)]


def score(rows, field):
    good = empty = tp = fp = fn = 0
    families = defaultdict(list)
    for row in rows:
        wanted, got = set(row["expected"]), set(row[field])
        good += wanted == got
        empty += not got
        tp += len(wanted & got)
        fp += len(got - wanted)
        fn += len(wanted - got)
        families[row["family"]].append(frozenset(got))
    return dict(n=len(rows), exact=good, empty=empty, tp=tp, fp=fp, fn=fn,
                stable=sum(len(set(v)) == 1 for v in families.values()),
                families=len(families))


def ratio(a, b):
    return f"{100*a/b:.1f}%" if b else "—"


def report(rows):
    for row in rows:
        row["updated"] = enrich(row["exam"], row["number"], row["text"], dict(
            model=MODEL, skills=row["found"], evidence=row["evidence"], invalid=row.get("invalid", False)))["skills"]
    lines = ["# Проверка распознавания навыков", "",
             "В каждой группе три формулировки одной операции. Оценка относится к авторским фрагментам.",
             "Первые пять групп каждого номера использованы для разработки. Последние три отложены для контроля.",
             "Стабильность означает одинаковый набор для всех трёх формулировок, в том числе при ошибке.", "",
             "| Выборка | Совпало полностью | Отказы | Лишние теги | Пропуски тегов | Точность | Полнота | Стабильность |",
             "|---|---:|---:|---:|---:|---:|---:|---:|"]
    hold = [r for r in rows if int(r["family"].split("-")[-1]) > 5]
    dev = [r for r in rows if int(r["family"].split("-")[-1]) <= 5]
    for title, part in [("Разработка", dev), ("Контроль", hold), ("Все", rows)]:
        for field, stage in [("found", "до"), ("updated", "после")]:
            m = score(part, field)
            t = m["tp"]
            lines.append(f"| {title} · {stage} | {m['exact']}/{m['n']} | {m['empty']} | {m['fp']} | {m['fn']} | "
                         f"{ratio(t, t+m['fp'])} | {ratio(t, t+m['fn'])} | {m['stable']}/{m['families']} |")
    lines += ["", "## Контроль по номерам и навыкам", "",
              "Для каждого номера указано полное совпадение до и после. Метрики тегов приведены после обработки. "
              "Прочерк означает отсутствие примеров или предсказаний для расчёта.", ""]
    for key, labels in LABELS.items():
        exam, number = key.split()
        group = [r for r in hold if r["exam"] == exam and r["number"] == int(number)]
        lines += [f"### {'ЕГЭ' if exam == 'ege' else 'ОГЭ'} №{number}", "",
                  f"Было {score(group, 'found')['exact']} из {len(group)}, стало {score(group, 'updated')['exact']} из {len(group)}.",
                  "", "| Навык | Найдено верно | Лишние | Пропуски | Точность | Полнота |",
                  "|---|---:|---:|---:|---:|---:|"]
        for label in labels:
            expected = {r["id"] for r in group if label in r["expected"]}
            found = {r["id"] for r in group if label in r["updated"]}
            ok = len(expected & found)
            lines.append(f"| {label} | {ok} | {len(found-expected)} | {len(expected-found)} | "
                         f"{ratio(ok,len(found))} | {ratio(ok,len(expected))} |")
        lines.append("")
    lines += ["## Все расхождения на контроле", ""]
    for r in hold:
        want, got = set(r["expected"]), set(r["updated"])
        if want != got:
            missed = ", ".join(sorted(want-got)) or "нет"
            extra = ", ".join(sorted(got-want)) or "нет"
            lines.append(f"- {r['id']} · {r['text']} Пропуски — {missed}. Лишние теги — {extra}.")
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", type=Path, nargs="+")
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()
    if args.report:
        print(report(read_logs(args.paths)))
    else:
        for path in args.paths:
            asyncio.run(run(path))
