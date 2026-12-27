"""Независимая сверка всех вариантов ОГЭ без БД, сети и материалов учеников."""

import ipaddress
import operator
import re
from collections import Counter
from decimal import ROUND_HALF_UP, Decimal
from fnmatch import fnmatchcase
from functools import lru_cache
from io import BytesIO
from itertools import permutations, product
from pathlib import PurePosixPath
from unicodedata import normalize
from zipfile import ZipFile

import pytest

from app.kumir import evaluate_robot

from .oge import generate


def _find(pattern, text):
    result = re.search(pattern, text)
    assert result, (pattern, text[:400])
    return result.groups()


def _rows(text):
    return [
        [cell.strip() for cell in row.strip("|").split("|")]
        for row in text.splitlines()
        if row.startswith("|") and "---" not in row
    ]


def _answer(task):
    return task["answers"][0]["value"]


def _file(task):
    (data,) = task["files"].values()
    return BytesIO(data)


def _verify1(t):
    s = t["statement"]
    bits, line, delta, units = _find(
        r"занимает (\d+) бит.*?\n\n> (.+)\n\n.*?на \*\*(\d+) (бит|байт)", s
    )
    (sep,) = _find(r"([,] | — | / )", line)
    words = line.split(sep)
    correct = []
    for j, word in enumerate(words):
        after = sep.join(
            words[:j] + ([] if "удалили" in s else [word, word]) + words[j + 1 :]
        )
        if abs(len(line) - len(after)) * int(bits) == int(delta) * (
            8 if units == "байт" else 1
        ):
            correct.append(word)
    assert correct == [_answer(t)]


def _verify2(t):
    s = t["statement"]
    letters, code = _rows(s)
    (full,) = _find(r"цепочка `(.+?)`", s)

    @lru_cache(None)
    def decode(text):
        if not text:
            return [""]
        return [
            letter + suffix
            for letter, key in zip(letters, code, strict=True)
            if text.startswith(key)
            for suffix in decode(text[len(key) :])
        ]

    (word,) = decode(full)
    assert _answer(t) == (str(len(word)) if "Сколько букв" in s else word)


def _verify3(t):
    s = t["statement"]
    (expr,) = _find(r"`([^`]+)`", s)
    nums = list(map(int, re.findall(r"\d+", expr)))

    def matches(x):
        if "остаток" in expr:
            hi, lo, m, rem = nums
            return not (x >= hi) and not (x < lo) and x % m == rem
        if "делится" in expr:
            lo, hi, m = nums
            return not (x < lo or x > hi) and x % m != 0
        a, b = nums
        if "ИЛИ" in expr:
            return not (x <= a or x > b)
        if "И НЕ" in expr:
            return not (x < a) and not (x > b)
        return not (x < a) and x < b

    values = [x for x in range(1, 101) if matches(x)]
    if "единственное" in s:
        assert len(values) == 1
    assert int(_answer(t)) == (max(values) if "наибольшее" in s else min(values))


def _verify4(t):
    s = t["statement"]
    header, *rows = _rows(s)
    vertices = header[1:]
    edges = {
        (a, b): int(c)
        for a, *data in rows
        for b, c in zip(vertices, data, strict=True)
        if c != "—"
    }
    assert all(edges[b, a] == value for (a, b), value in edges.items())
    (goal,) = _find(r"из А в (\w)", s)
    needed = re.search(r"посещением пункта (\w)", s)
    banned = re.search(r"без посещения пункта (\w)", s)
    # Динамика по множеству посещённых вершин, повторно вершины добавлять нельзя.
    dist = {("А", frozenset("А")): 0}
    for size in range(1, len(vertices)):
        for (u, used), cost in list(dist.items()):
            if len(used) != size or u == goal:
                continue
            for v in vertices:
                if v not in used and (u, v) in edges and (not banned or banned[1] != v):
                    key = (v, used | {v})
                    dist[key] = min(dist.get(key, 99999), cost + edges[u, v])
    assert int(_answer(t)) == min(
        cost
        for (v, used), cost in dist.items()
        if v == goal and (not needed or needed[1] in used)
    )


def _verify5(t):
    text = t["statement"]
    step, factor = _find(r"1\. \w+ (\w+)\.\n2\. \w+ на (\d+)", text)
    down = "вычти" in text

    def initial(finish, commands, amount):
        x = finish
        for c in commands[::-1]:
            if c == "1":
                x += amount if down else -amount
            elif down:
                x *= int(factor)
            else:
                x, rest = divmod(x, int(factor))
                if rest:
                    return None
            if x <= 0:
                return None
        return x

    if step == "b":
        program, start, finish = _find(
            r"`([12]+)` превращает число (\d+) в число (\d+)", text
        )
        assert [
            x for x in range(1, 21) if initial(int(finish), program, x) == int(start)
        ] == [int(_answer(t))]
    elif "исходное" in text:
        program, finish = _find(r"`([12]+)` получено (\d+)", text)
        assert initial(int(finish), program, int(step)) == int(_answer(t))
    else:
        start, finish = _find(r"переводящую (\d+) в (\d+)", text)
        choices = [
            "".join(w)
            for w in product("12", repeat=5)
            if initial(int(finish), w, int(step)) == int(start)
        ]
        assert choices == [_answer(t)]


def _verify6(t):
    s = t["statement"]
    comparison, value, connective, check, bound = _find(
        r"if s (>=?) (a|-?\d+) (or|and) t (<=?) (-?\d+):", s
    )
    pairs = re.findall(r"\((-?\d+), (-?\d+)\)", s)
    assert len(pairs) == 9
    op = {">=": operator.ge, ">": operator.gt, "<": operator.lt, "<=": operator.le}

    def count(k):
        f = all if connective == "and" else any
        positives = sum(
            f((op[comparison](int(x), k), op[check](int(y), int(bound))))
            for x, y in pairs
        )
        return positives if "`YES`" in s else len(pairs) - positives

    if value == "a":
        (target,) = _find(r"ровно (\d+) раз", s)
        possible = [a for a in range(-10, 16) if count(a) == int(target)]
        assert (min if "наименьшее" in s else max)(possible) == int(_answer(t))
    else:
        assert count(int(value)) == int(_answer(t))


def _verify7(t):
    s = t["statement"]
    numbers, cells = _rows(s)
    answer = _answer(t)
    assert sorted(answer) == numbers
    pieces = dict(zip(numbers, [c.strip("`") for c in cells], strict=True))
    text = "".join(pieces[j] for j in answer)
    names = re.findall(r"`(.+?)`", s.split("\n")[0])
    if "IPv4" in s:
        good = []
        for seq in permutations(pieces.values()):
            try:
                good.append(str(ipaddress.IPv4Address("".join(seq))))
            except ipaddress.AddressValueError:
                continue
        assert good == [text]
    elif "почтовый" in s:
        assert text == "@".join(names)
    else:
        (scheme,) = _find(r"протоколу (HTTPS?)", s)
        assert text == scheme.lower() + "://" + "/".join(names)


def _verify8(t):
    s = t["statement"]
    _, *rows = _rows(s)
    (query,) = _find(r"\*\*(.+?)\*\*", s)
    quantities = {k: int(v) for k, v in rows}
    quantities[query] = int(_answer(t))
    terms = sorted(set(re.findall(r"[а-яё]+", " ".join(quantities))))
    if len(terms) == 2:
        left, right = terms
        both = next(n for key, n in quantities.items() if " И " in key)
        whole = next(n for key, n in quantities.items() if " ИЛИ " in key)
        assert 0 < both < min(quantities[left], quantities[right])
        assert quantities[left] - both + quantities[right] == whole
    else:
        # Вложенный запрос в обоих случаях является объединением двух множеств.
        common, a, b = sorted(int(n) for _, n in rows)
        assert int(_answer(t)) == (a - common) + (b - common) + common


def _verify9(t):
    s = t["statement"]
    graph = {a: row.split(", ") for a, row in _rows(s)[1:]}
    (goal,) = _find(r"из А в (\w)", s)
    must = re.search(r"посетите пункт (\w)", s)
    skip = re.search(r"Через пункт (\w)", s)

    def visit(path):
        if skip and skip[1] in path:
            return 0
        if path[-1] == goal:
            return int(not must or must[1] in path)
        assert len(path) == len(set(path))
        return sum(visit(path + b) for b in graph[path[-1]])

    assert visit("А") == int(_answer(t))


def _verify10(t):
    s, answer = t["statement"], _answer(t)
    if s.startswith("Даны"):
        values = [
            int(x, radix)
            for x, radix in zip(re.findall("`(.*?)`", s), [2, 8, 16], strict=True)
        ]
        assert int(answer) == (min if "наименьшее" in s else max)(values)
        return
    radix = int(_find(r"основанием (\d+)", s)[0])
    if s.startswith("Переведите"):
        assert int(_find("`(.+?)`", s)[0], radix) == int(answer)
    elif s.startswith("Десятичное"):
        assert int(answer, radix) == int(
            _find(r"число (\d+)", s)[0]
        ) and not answer.startswith("0")
    else:
        a, b = _find(r"чисел (\d+) и (\d+)", s)
        digits = format(int(a) + int(b), {2: "b", 8: "o", 16: "X"}[radix])
        if "Сколько раз" in s:
            assert digits.count(_find(r"цифра `(\w)`", s)[0]) == int(answer)
        else:
            assert sum(int(x, radix) for x in digits) == int(answer)


def _verify11(t):
    from docx import Document

    doc = Document(_file(t))
    section, phrase = _find("раздел «(.+?)».+?«(.+?)»", t["statement"])
    results = {}
    current = None
    for p in doc.paragraphs:
        if p.style.name == "Heading 1":
            current = p.text
        if phrase in p.text:
            assert current and current not in results
            values = _find(
                r"Наблюдатель (\w+)\. Катер «(.+?)».+Снимков сделано — (\d+)", p.text
            )
            results[current] = values
    assert len(results) == 5
    k = 0 if "фамилию" in t["statement"] else 1 if "катер" in t["statement"] else 2
    assert len({record[k] for record in results.values()}) == len(results)
    assert results[section][k] == _answer(t)


def _verify12(t):
    text = t["statement"]
    root, mask = re.findall("`(.+?)`", text)
    sign, threshold = _find(r"размер \*\*(.+?) (\d+) Кбайт", text)
    op = {
        "не менее": operator.ge,
        "менее": operator.lt,
        "не более": operator.le,
        "более": operator.gt,
        "ровно": operator.eq,
    }[sign]
    threshold = int(threshold) * 1024
    matched = []
    with ZipFile(_file(t)) as z:
        assert len(set(z.namelist())) == len(z.namelist())
        for info in z.infolist():
            file = PurePosixPath(info.filename)
            assert not file.is_absolute() and ".." not in file.parts
            if not file.is_relative_to(root) or not fnmatchcase(file.name, mask):
                continue
            if "без вложенных" in text and file.parent != PurePosixPath(root):
                continue
            matched.append(len(z.read(info)))
    assert threshold in matched
    assert sum(op(size, threshold) for size in matched) == int(_answer(t))


def _verify13(t):
    from docx import Document
    from PIL import Image

    doc = Document(_file(t))
    assert t["type"] == "long" and t["file_mode"] == "required"
    assert doc.paragraphs[0].text in t["statement"]
    assert "13.1." in t["statement"] and "13.2." in t["statement"]
    assert len(doc.inline_shapes) == 2
    for rel in doc.part.rels.values():
        if rel.reltype.endswith("/image"):
            with Image.open(BytesIO(rel.target_part.blob)) as pic:
                assert pic.size == (880, 500)
                pic.verify()
    (matrix,) = doc.tables
    assert len(matrix.rows) == 5 and len(matrix.columns) == 4
    values = [[cell.text for cell in row.cells] for row in matrix.rows]
    assert [row[0] for row in values[1:]] == list("ABCD")
    (period,) = _find(r"значения столбца «(.+?)»", t["statement"])
    index = values[0].index(period)
    for row in values[1:]:
        assert f"{row[0]} — {row[index]}" in t["explanation"]
    assert (
        ", ".join(str(sum(int(v) for v in row[1:])) for row in values[1:])
        in t["explanation"]
    )


def _verify14(t):
    import openpyxl

    wb = openpyxl.load_workbook(_file(t), read_only=True, data_only=True)
    try:
        table = list(wb.active.values)
    finally:
        wb.close()
    assert t["type"] == "long" and t["file_mode"] == "required"
    assert len(table) == 1001 and all(len(row) == 5 for row in table)
    s = t["statement"]
    grade, first, threshold = _find(
        r"участников (\d+)-го класса с площадки «(\w+)», набравших не менее (\d+)", s
    )
    event, site = _find(r"направления «(\w+)» на площадке «(\w+)»", s)
    answer1, answer2 = re.findall(r"\*\*([\d,]+)\*\*", t["explanation"])
    count = 0
    values = []
    chart = Counter()
    for _, centre, year, topic, points in table[1:]:
        if year == int(grade):
            chart[topic] += 1
            if centre == first and points >= int(threshold):
                count += 1
        if centre == site and topic == event:
            values.append(points)
    assert count == int(answer1)
    if "процент" in s:
        expected = 100 * Decimal(sum(v >= int(threshold) for v in values)) / len(values)
    elif "средний" in s:
        expected = Decimal(sum(values)) / len(values)
    elif "сумма" in s:
        expected = Decimal(sum(values))
    else:
        expected = Decimal(max(values))
    assert Decimal(answer2.replace(",", ".")) == expected.quantize(
        Decimal("0.1"), rounding=ROUND_HALF_UP
    )
    assert len(chart) == 4
    for key, n in chart.items():
        assert f"{key} — {n}" in t["explanation"]


def _verify15(t):
    config = t["robot_config"]
    (reference,) = _find(r"```\n([^`]+)```", t["explanation"])
    ok, logs = evaluate_robot(reference, config)
    assert ok, logs
    assert not evaluate_robot("вниз", config)[0]
    assert len(config["fields"]) == 7
    assert len({(f["width"], f["height"]) for f in config["fields"]}) == 7
    directions = re.findall(r"\*\*(\w+)\*\*", t["statement"])
    steps = {"вправо": (1, 0), "влево": (-1, 0), "вниз": (0, 1), "вверх": (0, -1)}
    dx, dy = steps[directions[0]]
    across_x, across_y = steps[directions[1]]
    assert steps[directions[2]] == (-dx, -dy) and dx * across_x + dy * across_y == 0
    rules = re.findall(r"полосе — (.+?)\.", t["statement"])
    assert len(rules) == 2
    for i, f in enumerate(config["fields"]):
        assert f["hidden"] == (i > 0) and min(f["width"], f["height"]) == 2
        x, y = f["start"]
        assert [x + across_x, y + across_y] == f["target"]
        length = max(f["width"], f["height"])
        assert [x + dx * (length - 1), y + dy * (length - 1)] == [
            f["width"] - 1 - x if dx else x,
            f["height"] - 1 - y if dy else y,
        ]
        assert all(
            0 <= px < f["width"] and 0 <= py < f["height"]
            for px, py in f["paint_targets"]
        )
        expected = set()
        for offset in range(length):
            ax, ay = x + offset * dx, y + offset * dy
            wall = f"h:{ax},1" if dx else f"v:1,{ay}"
            closed = wall in f["walls"]
            if offset == 0:
                assert closed
            if offset == length - 1:
                assert not closed
            for lane, rule in enumerate(rules):
                if "перегородки" in rule:
                    mark = closed and not ("кроме" in rule and offset == 0)
                elif "проходов" in rule:
                    mark = not closed and not ("кроме" in rule and offset == length - 1)
                else:
                    assert rule.startswith("все клетки")
                    mark = "кроме" not in rule or offset not in (0, length - 1)
                if mark:
                    expected.add((ax + lane * across_x, ay + lane * across_y))
        assert expected == set(map(tuple, f["paint_targets"]))


def _selection(condition):
    numbers = list(map(int, re.findall(r"\d+", condition)))
    if "отрезку" in condition:
        low, high = numbers
        return range(low, high + 1).__contains__
    if "цифрой" in condition:
        last, limit = numbers
        return lambda x: str(x).endswith(str(last)) and not x < limit
    if "нечётны" in condition:
        (d,) = numbers
        return lambda x: (x & 1) == 1 and divmod(x, d)[1] > 0
    if "без остатка" in condition:
        (d,) = numbers
        return lambda x: divmod(x, d)[1] == 0
    assert "дают остаток" in condition
    divisor, remainder = numbers
    return lambda x: divmod(x, divisor)[1] == remainder


def _statistics(question, selected):
    if not selected:
        return "0 0" if "два целых" in question else "0"
    values = sorted(selected)
    n = len(values)
    total = sum(values)
    low, high = values[0], values[-1]
    if "два целых" in question:
        if "затем" in question:
            return f"{low} {high}"
        if "среднего" in question:
            return f"{n} {int(total / n)}"
        if "максимум" in question:
            return f"{n} {high}"
        assert "сумму" in question
        return f"{n} {total}"
    for token, value in [
        ("количество отобранных", n),
        ("сумму", total),
        ("наибольшее", high),
        ("наименьшее", low),
        ("среднего", int(total / n)),
        ("разность", high - low),
    ]:
        if token in question:
            return str(value)
    raise AssertionError(question)


def _verify16(t):
    # Проверяем только код авторского эталона из генератора. Пользовательские решения здесь не читаются.
    (program,) = _find(r"```python\n([^`]+)```", t["explanation"])
    reference = compile(program, "авторский_эталон", "exec")
    input_example, output_example = re.findall(r"```\n([^`]+)```", t["statement"])
    assert t["tests"][0] == {"input": input_example, "expected": output_example}
    (condition,) = _find(r"которые (.+?)\. Требуется", t["statement"])
    matches = _selection(condition)
    populations = set()
    lengths = []
    for case in t["tests"]:
        values = list(map(int, case["input"].split()))
        if "признак конца" in t["statement"]:
            assert values[-1] == 0
            sequence = values[:-1]
        else:
            assert len(values) == values[0] + 1
            sequence = values[1:]
        lengths.append(len(sequence))
        assert all(1 <= x <= 10000 for x in sequence)
        selected = [x for x in sequence if matches(x)]
        populations.add(len(selected))
        assert _statistics(t["statement"], selected) == case["expected"].strip()
        stream = iter(case["input"].splitlines())
        printed = []
        functions = {
            "print": lambda *a, out=printed: out.append(" ".join(map(str, a))),
            "input": stream.__next__,
            "min": min,
            "max": max,
            "len": len,
            "sum": sum,
            "range": range,
            "int": int,
        }
        exec(reference, {"__builtins__": functions})  # noqa: S102 — только авторский эталон
        assert list(stream) == [] and printed == [case["expected"].strip()]
    assert len(t["tests"]) == 12 and min(lengths) == 1 and max(lengths) == 1000
    assert {0, 1, 3} <= populations


_VERIFY = [
    _verify1,
    _verify2,
    _verify3,
    _verify4,
    _verify5,
    _verify6,
    _verify7,
    _verify8,
    _verify9,
    _verify10,
    _verify11,
    _verify12,
    _verify13,
    _verify14,
    _verify15,
    _verify16,
]


@pytest.mark.parametrize("number", range(1, 17))
def test_all_variants(number):
    texts, families = set(), set()
    for i in range(1, 101):
        t = generate(number, i)
        family = t["family"]
        families.add(family)
        assert 1 <= len(family) <= 30
        assert 1 <= len(set(t["skills"])) == len(t["skills"]) <= 4
        assert all(1 <= len(skill) <= 40 for skill in t["skills"])
        assert 1 <= t["difficulty"] <= 3
        assert (
            50 <= len(t["statement"]) <= 50000 and 40 <= len(t["explanation"]) <= 50000
        )
        assert t["type"] == {13: "long", 14: "long", 15: "robot", 16: "code"}.get(
            number, "short"
        )
        assert bool(t.get("files")) == (11 <= number <= 14)
        key = " ".join(normalize("NFC", t["statement"]).casefold().split())
        assert key not in texts, (number, i)
        texts.add(key)
        try:
            _VERIFY[number - 1](t)
        except Exception as exc:
            raise AssertionError(f"ОГЭ №{number}, вариант {i}") from exc
    assert len(texts) == 100 and len(families) > 1


@pytest.mark.parametrize("number", [11, 12, 13, 14])
def test_reproducible_files(number):
    assert generate(number, 53) == generate(number, 53)


@pytest.mark.parametrize(
    ("number", "variant"), [(0, 1), (17, 1), (1, 0), (1, 101), (True, 1), (2, 0.5)]
)
def test_bad_parameters(number, variant):
    with pytest.raises(ValueError):
        generate(number, variant)
