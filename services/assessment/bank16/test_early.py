"""Проверка 1400 задач по напечатанным условиям, таблицам и документам."""

import re
from io import BytesIO
from ipaddress import IPv4Address, IPv4Network
from itertools import accumulate, pairwise, permutations, product
from math import ceil
from operator import xor
from unicodedata import normalize

import pytest
from docx import Document
from openpyxl import load_workbook
from PIL import Image

from .early import generate


def _numbers(s):
    return [int(x) for x in re.findall(r"\d+", s)]


def _marked(s):
    return re.findall(r"\*\*(.*?)\*\*", s)


def _codes(s):
    return re.findall(r"~(.*?)~", s)


def _table(s):
    return [
        [c.strip() for c in row.strip("|").split("|")]
        for row in s.splitlines()
        if row.startswith("|")
    ]


def _graph(s, mode, data):
    with Image.open(data) as image:
        assert image.format == "PNG" and image.size == (1000, 440)
        image.verify()
    names = "АБВГДЕК"
    edges = [(names.index(a), names.index(b)) for a, b in _marked(s)[0].split(", ")]
    matrix = [[int(x) if x != "—" else 0 for x in row[1:]] for row in _table(s)[2:]]
    assert list(map(list, zip(*matrix))) == matrix
    assert sum(bool(x) for row in matrix for x in row) == 2 * len(edges)
    # Отдельно проверяем единственность соответствия между картой и таблицей.
    (order,) = [
        p for p in permutations(range(7)) if all(matrix[p[a]][p[b]] for a, b in edges)
    ]
    route = re.findall(r"\b[АБВГДЕК]\b", s.split("\n\n")[-1])
    points = [order[names.index(x)] for x in route]
    if mode == 2:
        return "".join(str(x + 1) for x in sorted(points))
    lengths = [matrix[a][b] for a, b in pairwise(points)]
    return abs(lengths[0] - lengths[1]) if mode == 3 else sum(lengths)


def _evaluate(expr, bits):
    # Разбираем формулу из условия. Операции разного приоритета разделены скобками.
    level = 0
    for i, op in enumerate(expr):
        level += (op == "(") - (op == ")")
        if not level and op in "∨∧→≡":
            a = _evaluate(expr[:i], bits)
            b = _evaluate(expr[i + 1 :], bits)
            return {"∨": a or b, "∧": a and b, "→": not a or b, "≡": a == b}[op]
    if expr.startswith("¬"):
        return not _evaluate(expr[1:], bits)
    if expr.startswith("("):
        assert expr.endswith(")")
        return _evaluate(expr[1:-1], bits)
    return bits[expr]


def _logic(s, _mode, _data):
    formula = _marked(s)[0].removeprefix("F = ").replace(" ", "")
    names = "xyzw"
    values = {
        bits: int(_evaluate(formula, dict(zip(names, bits))))
        for bits in product(range(2), repeat=4)
    }
    table = _table(s)[2:]
    found = set()
    for filling in product(range(2), repeat=sum(row.count("?") for row in table)):
        seq = iter(filling)
        rows = [tuple(next(seq) if v == "?" else int(v) for v in row) for row in table]
        if len({r[:4] for r in rows}) != len(rows):
            continue
        for perm in permutations(names):
            if all(
                values[tuple(r[perm.index(x)] for x in names)] == r[-1] for r in rows
            ):
                found.add("".join(perm))
    (result,) = found
    return result


def _trade(s, mode, data):
    district, group, dates = _marked(s)
    start, end = _numbers(dates)
    wb = load_workbook(data, read_only=True, data_only=True)
    try:
        shops = {k: d for k, d, _ in list(wb["Филиалы"].values)[1:]}
        goods = {k: (cat, price) for k, cat, _, price in list(wb["Товары"].values)[1:]}
        operations = list(wb["Операции"].values)[1:]
        assert len(operations) == _numbers(s)[0]
        sold = turnover = bought = lines = 0
        for day, place, key, kind, count in operations:
            cat, price = goods[key]
            if shops[place] == district and group == cat and start <= day <= end:
                if kind == "Продажа":
                    sold += count
                    turnover += count * price
                    lines += 1
                else:
                    assert kind == "Поставка"
                    bought += count
        return [sold, turnover, bought - sold, bought, lines][mode]
    finally:
        wb.close()


def _conflict(a, b):
    return a.startswith(b) or b.startswith(a)


def _prefix(s, mode, _data):
    signals = s.split("буквами ")[1].split(".")[0].split(", ")
    row, _, codes = _table(s)
    known = dict(zip(row[1:], (x.strip("~") for x in codes[1:])))
    assert not any(_conflict(a, b) for a, b in permutations(known.values(), 2))
    missing = [c for c in signals if c not in known]
    # Перебираем слова до уровня глубже самого длинного занятого пути.
    limit = max(map(len, known.values())) + 1
    free = [
        word
        for size in range(1, limit + 1)
        for seq in product("01", repeat=size)
        for word in ["".join(seq)]
        if all(not _conflict(word, other) for other in known.values())
    ]
    if not mode:
        assert len(missing) == 1 and len(free[0]) < len(free[1])
        return free[0]
    assert len(missing) == 2
    content = "".join(signals) if mode == 1 else _marked(s)[0]
    cost = min(
        sum(len(mapping[c]) for c in content)
        for a, b in permutations(free, 2)
        if not _conflict(a, b)
        for mapping in [{**known, missing[0]: a, missing[1]: b}]
    )
    return _numbers(s.split("лимит на сеанс")[1])[0] // cost if mode == 3 else cost


def _automaton(s, mode, _data):
    start, end = _numbers(s)[:2]
    objective = _marked(s)[0]
    _, sign, threshold = _codes(s)[0].split()
    feasible = []
    for n in range(start, end + 1):
        if mode == 0:
            value = 4 * n + 2 * (n.bit_count() % 2)
        elif mode == 1:
            value = 8 * n + n % 8 if n % 2 else 4 * n + (n >> (n.bit_length() - 2))
        elif mode == 2:
            value = (9 * n + n % 9, 3 * n + 2, 9 * n + 4)[n % 3]
        elif mode == 3:
            value = 2 * (n ^ ((1 << (n.bit_length() - 1)) - 1)) + n % 2
        else:
            value = 2 * int(f"{n >> 1:b}"[::-1], 2) + n % 2
        if value > int(threshold) if sign == ">" else value < int(threshold):
            feasible.append(n if objective.endswith("N") else value)
    return (min if objective.startswith("наименьшее") else max)(feasible)


def _turtle(s, mode, _data):
    w, h, x, y, a, b = map(int, re.findall(r"Вперёд (\d+)", s))

    def points(x0, y0, width, height):
        # Для площади перечисляем единичные клетки по левому нижнему углу.
        offset = int(mode == 0)
        end = int(mode in (1, 2))
        return set(
            product(
                range(x0 + offset, x0 + width + end),
                range(y0 + offset, y0 + height + end),
            )
        )

    first, second = points(0, 0, w, h), points(x, y, a, b)
    return len(first | second if mode in (2, 4) else first & second)


def _media(s, mode, _data):
    a, b, c, d, *more = _numbers(s)
    if mode == 0:
        return ceil(a * b * c * (d - 1).bit_length() / 8192)
    if mode == 1:
        return 2 ** (d * 8192 // (a * b * c))
    if mode == 2:
        pct, speed = more
        return ceil(a * b * c * d * (100 - pct) / (100 * speed))
    if mode == 3:
        return ceil(a * b * c * d / (8 * 1024**2))
    return a * b // (2 * c * d)


def _words(s, mode, _data):
    size = _numbers(s)[0]
    if mode == 4:
        _, radix, count = _numbers(s)
    else:
        letters, *other = _marked(s)
        alpha = letters.split(", ")
        radix = len(alpha)
        assert sorted(set(alpha)) == alpha
        if mode == 0:
            return 1 + sum(
                alpha.index(ch) * radix**idx
                for idx, ch in enumerate(reversed(other[0]))
            )
        if mode == 1:
            value = int(other[0]) - 1
            return "".join(
                alpha[value // (radix**k) % radix] for k in reversed(range(size))
            )
        if mode == 3:
            return sum(seq[0] not in other for seq in permutations(alpha, size))
        count = _numbers(s)[1]
    return sum(
        (radix - 1) ** mask.count("0")
        for seq in product("01", repeat=size)
        if (mask := "".join(seq)).count("1") == count
        and "11" not in mask
        and (mode != 4 or mask[0] == "0")
    )


def _rows(s, mode, data):
    wb = load_workbook(data, read_only=True, data_only=True)
    try:
        rows = list(wb.active.values)
    finally:
        wb.close()
    assert len(rows) == _numbers(s)[0]
    params = _numbers(_marked(s)[0])

    def accept(row):
        singles = [x for x in row if row.count(x) == 1]
        repeated = [x for x in row if row.count(x) == 2]
        if mode == 0:
            return (
                len(singles) == 4
                and len(repeated) == 2
                and 4 * repeated[0] > sum(singles)
            )
        if mode == 1:
            return (
                len(repeated) == 4
                and len(singles) == 2
                and sum(repeated) < sum(singles)
            )
        if mode == 2:
            return len(singles) == 6 and (max(row) + min(row)) % params[0] == 0
        if mode == 3:
            return (
                sum(x % 2 == 0 for x in row) == params[0]
                and sum(row) > len(row) * params[1]
            )
        return sum(row) > 2 * max(row) and sum(row) % params[0] == 0

    return sum(map(accept, rows))


def _search(s, mode, data):
    first, last = _numbers(s)
    content = []
    chapter = 0
    for p in Document(data).paragraphs:
        if p.style.name.startswith("Heading"):
            chapter = _numbers(p.text)[0]
        elif first <= chapter <= last:
            content.append(p.text)
    text = " ".join(content)
    if mode not in (1, 3):
        text = text.lower()
    targets = re.findall("«(.*?)»", s)
    whole = sum(len(re.findall(r"\b" + target + r"\b", text)) for target in targets)
    if mode == 2:
        return text.count(targets[0]) - whole
    if mode == 3:
        return text.count(targets[0])
    return whole


def _identifiers(s, mode, _data):
    a, b, c, *rest = _numbers(s)
    if mode == 2:
        # Перебор числа бит на знак с отдельным округлением для каждой записи.
        return 2 ** max(k for k in range(1, 32) if b * ceil(a * k / 8) <= c)
    (d,) = rest
    if mode == 3:
        return max(
            size
            for size in range(1, 256)
            if c * (b + ceil(size * (a - 1).bit_length() / 8)) <= d
        )
    bits = a * (b - 1).bit_length()
    if mode == 0:
        return (ceil(bits / 8) + c) * d
    if mode == 1:
        return d // c - ceil(bits / 8)
    return ceil((bits + 4 * c) / 8) * d


def _machine(s, mode, _data):
    # Проверка по смыслу преобразования и отдельная сверка команд из условия.
    commands = {r[0]: r[1:] for r in _table(s)[2:]}

    def run(bits):
        tape = ["λ", *bits, "λ"]
        state = "A"
        i = 1
        for _ in range(100):
            digit, move, state = commands[state]["01λ".index(tape[i])]
            tape[i] = digit
            if state == "H":
                return "".join(tape).strip("λ")
            i += {"L": -1, "R": 1, "S": 0}[move]
        raise AssertionError("Машина не остановилась")

    if mode == 4:
        lower, upper, target = _numbers(s.split("Исходное число N")[1])
        eligible = []
        for n in range(lower, upper + 1):
            bits = f"{n:b}"
            ones = sum(a == b for a, b in zip("0" + bits, bits))
            assert ones == run(bits).count("1")
            if ones == target:
                eligible.append(n)
        return max(eligible)
    (source,) = _codes(s)
    if mode <= 1:
        value = (
            int(source, 2) + 1
            if mode == 0
            else int("".join(str(int(x) ^ i % 2) for i, x in enumerate(source)), 2)
        )
        assert int(run(source), 2) == value
        return value
    input_bits = (
        list(accumulate(map(int, source), xor))
        if mode == 2
        else [int(a) ^ int(b) for a, b in zip("0" + source, source)]
    )
    restored = "".join(map(str, input_bits))
    assert run(restored) == source
    return sum(input_bits) if mode == 2 else int(restored, 2)


def _network(s, mode, _data):
    ip, mask = _codes(s)
    if mode == 2:
        val = int(IPv4Address(ip))
        prefixes = [
            k
            for k in range(33)
            if (val >> (32 - k)) << (32 - k) == int(IPv4Address(mask))
        ]
        return (max if "наибольшее" in s else min)(prefixes)
    net = IPv4Network(f"{ip}/{mask}", strict=False)
    if mode == 0:
        return (int(IPv4Address(ip)) & int(IPv4Address(mask))) >> 8 & 255
    if mode == 1:
        return int(IPv4Address(ip)) & int(net.hostmask)
    if mode == 3:
        d = int(re.search(r"кратно (\d+)", s)[1])
        return sum(int(a).bit_count() % d == 0 for a in net)
    k = int(re.search(r"более (\d+)", s)[1])
    return sum((int(a) & int(net.hostmask)).bit_count() <= k for a in net.hosts())


def _arithmetic(s, mode, _data):
    if mode < 2:
        x, a, y, b, c = _numbers(_codes(s)[0])
        base = _numbers(s)[-1]
        value = x**a + y**b - c
        digits = []
        while value:
            digits.append(value % base)
            value //= base
        return digits.count(_numbers(s)[0]) if mode == 0 else sum(digits)
    if mode == 2:
        x, y = _codes(s)
        total = _numbers(s)[-1]
        (result,) = [
            p
            for p in range(max(map(int, x + y)) + 1, 37)
            if int(x, p) + int(y, p) == total
        ]
        return result
    x, y = _codes(s)[0].split(" + ")
    a, b, _, _, divisor, again = _numbers(s.split("первое число")[1])
    assert divisor == again
    sums = []
    symbols = "0123456789ABCDEF"[: min(a, b)]
    for m, n in product(symbols, repeat=2):
        if (m == n) != (mode == 3):
            continue
        subst = str.maketrans("xy", m + n)
        value = int(x.translate(subst), a) + int(y.translate(subst), b)
        if value % divisor == 0:
            sums.append(value // divisor)
    return (min if mode == 3 else max)(sums)


_SOLVERS = (
    _graph,
    _logic,
    _trade,
    _prefix,
    _automaton,
    _turtle,
    _media,
    _words,
    _rows,
    _search,
    _identifiers,
    _machine,
    _network,
    _arithmetic,
)


def _check_answer_field(n, task):
    # Все ответы занимают одно поле. Проверяем строку напрямую, без преобразования
    # в число: так не потеряются нули кодовых слов и разделители не пройдут незаметно.
    (item,) = task["answers"]
    assert item["mode"] == "exact"
    answer = item["value"]
    assert isinstance(answer, str) and answer
    text = task["statement"]
    family = task["family"]
    if n == 1 and family == "Номера вершин":
        assert re.fullmatch(r"[1-7]{2}", answer) and answer[0] < answer[1]
        assert "обе цифры подряд" in text and "в порядке возрастания" in text
    elif n == 2:
        assert sorted(answer) == sorted("xyzw")
        assert "строчные латинские буквы" in text and "без пробелов" in text
    elif n == 3 and family == "Изменение запаса":
        assert re.fullmatch(r"0|-?[1-9][0-9]*", answer)
        assert "минус без пробела" in text and "Знак плюс не пишите" in text
    elif n == 4 and family == "Кратчайший код":
        assert re.fullmatch(r"[01]+", answer)
        assert "начальные нули" in text and "без пробелов" in text
    elif n == 8 and family == "Слово по номеру":
        assert re.fullmatch(r"[А-ЯЁ]+", answer)
        assert set(answer) <= set(_marked(text)[0].split(", "))
        assert len(answer) == _numbers(text)[0]
        assert "заглавные русские буквы" in text and "без пробелов" in text
    else:
        assert re.fullmatch(r"0|[1-9][0-9]*", answer)


@pytest.mark.parametrize("n", range(1, 15))
def test_answers_from_student_materials(n):
    unique = set()
    families = set()
    answers = []
    count = {1: 4, 2: 3, 4: 4}.get(n, 5)
    for i in range(1, 101):
        task = generate(n, i)
        if i == 1:
            assert task == generate(n, i)
        s = task["statement"]
        key = " ".join(normalize("NFC", s).lower().split())
        assert key not in unique
        unique.add(key)
        families.add(task["family"])
        assert 1 <= len(task["family"]) <= 30
        assert 1 <= len(task["skills"]) <= 4 and all(
            0 < len(x) <= 40 for x in task["skills"]
        )
        assert len(s) >= 50 and len(task["explanation"]) >= 40
        assert task["type"] == "short"
        _check_answer_field(n, task)
        assert len(task["files"]) == int(n in (1, 3, 9, 10))
        data = BytesIO(next(iter(task["files"].values()), b""))
        answer = _SOLVERS[n - 1](s.replace(chr(96), "~"), (i - 1) % count, data)
        answers.append(str(answer))
        assert task["answers"] == [{"mode": "exact", "value": str(answer)}], (n, i, s)
        assert task["explanation"].endswith(chr(96) + str(answer) + chr(96) + ".")
    assert len(families) == count
    if n == 2:
        assert len(set(answers)) == 24
        assert all(4 <= answers.count(x) <= 5 for x in set(answers))
    if n == 3:
        assert any(x.startswith("-") for x in answers)
    if n == 4:
        assert any(x.startswith("0") and len(x) > 1 for x in answers)
    if n == 13:
        assert "0" in answers


@pytest.mark.parametrize(
    ("n", "i"), [(0, 1), (15, 1), (1, 0), (14, 101), (True, 1), (1, False)]
)
def test_bad_keys(n, i):
    with pytest.raises(ValueError):
        generate(n, i)
