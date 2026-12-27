"""Независимые решения 1300 задач по тексту условия и содержимому вложений."""

import re
from bisect import bisect_right
from collections import Counter
from functools import cache
from io import BytesIO
from itertools import accumulate, groupby, pairwise
from math import ceil, dist, fsum, isqrt, prod
from statistics import median

import pytest
from openpyxl import load_workbook

from .late import generate


def _check_logic(name, nums, *_):
    if name == "Пересечение кратных":
        a, b = nums
        return next(v for v in range(a, a * b + 1, a) if v % b == 0)
    if name == "Обязательные биты маски":
        a, _, b, *_ = nums
        return next(
            mask
            for mask in range(256)
            if all((x & a) == 0 or x & b or x & mask for x in range(256))
        )
    if name == "Целая область параметра":
        p, q, a, b = nums
        return max(
            a * x + b * y for x in range(q + 1) for y in range(p + 1) if x + y <= p
        )
    if name == "Разность множеств кратных":
        start, end, a, b = nums
        return sum((x % a == 0) != (x % b == 0) for x in range(start, end + 1))
    a, b, c, d = nums
    p, q = set(range(a, b + 1)), set(range(c, d + 1))
    eligible = (p & q) if name == "Пересечение отрезков" else (p | q)
    return max(eligible) - min(eligible)


def _check_recursive(name, nums, *_):
    if name == "Два предыдущих значения":
        a, b = nums[1], nums[3]
        for j in range(2, nums[-2] + 1):
            a, b = b, (a + b + j) % nums[-1]
        return b
    if name == "Взаимные вызовы":
        # Совместное изменение суммы двух функций.
        return nums[1] + nums[3] + sum(2 * j + nums[-3] for j in range(1, nums[-1] + 1))
    if name == "Обратный порядок вычислений":
        threshold, step, mul, start = nums

        @cache
        def rec(n):
            return n if n >= threshold else rec(n + step) + mul * n

        return rec(start)
    if name == "Ветвление по чётности":
        n = nums[-1]
        values = [nums[1]]
        for x in range(1, n + 1):
            values.append(values[x - 1] + x if x % 2 else values[x // 2] + 3)
        return values[-1]
    if name == "Сокращение произведений":
        # Прямые целочисленные вычисления без сокращения дроби вручную.
        a = nums[3]
        f, g, h = [prod(range(a + 1, a + n + 1)) for n in nums[-3:]]
        assert (f - g) % h == 0
        return (f - g) // h
    assert name == "Остатки с двумя базами"

    @cache
    def series(n):
        if n < 2:
            return nums[1 + 2 * n]
        return (2 * series(n - 1) + nums[7] * series(n - 2)) % nums[9]

    return sum(map(series, range(nums[-1] + 1)))


def _check_sequence(name, nums, _, data):
    n, d = nums
    a = list(map(int, data.splitlines()))
    assert len(a) == n
    if name == "Разные индексы и остатки":
        # Группируем значения по остаткам целиком, не повторяем потоковый подсчёт.
        groups = [sorted([x for x in a if x % d == r]) for r in range(d)]
        count, best = 0, []
        for r in range(d // 2 + 1):
            x, y = groups[r], groups[-r]
            if x is y:
                count += len(x) * (len(x) - 1) // 2
                if len(x) >= 2:
                    best.append(x[-1] + x[-2])
            elif x and y:
                count += len(x) * len(y)
                best.append(x[-1] + y[-1])
        return count, max(best)
    if name == "Пары по разности":
        freq = Counter(a)
        good = [x for x in freq if x + d in freq]
        return sum(freq[x] * freq[x + d] for x in good), 2 * max(good) + d
    if name == "Соседние и делимость":
        flags = [x % d == 0 for x in a]
        values = [a[j - 1] + a[j] for j in range(1, n) if flags[j - 1] != flags[j]]
    elif name == "Пары противоположных знаков":
        values = [
            x + y
            for x, y in pairwise(a)
            if min(x, y) < 0 < max(x, y)
            and any(str(v).endswith(str(d)) for v in (x, y))
        ]
        return len(values), min(values)
    elif name == "Тройки с порогом файла":
        bound = max(x for x in a if str(x).endswith(str(d)))
        triples = (a[j : j + 3] for j in range(n - 2))
        values = [
            sum(t) for t in triples if sum(t) > bound and min(t) < 0 <= sorted(t)[1]
        ]
    elif name == "Тройки и среднее значение":
        threshold = sum(a) / n
        triples = (sorted(a[j : j + 3]) for j in range(n - 2))
        values = [
            sum(t) for t in triples if t[1] < threshold <= t[2] and sum(t) % d == 0
        ]
        return len(values), min(values)
    else:
        assert name == "Четвёрки с чередованием"
        blocks = (a[j : j + 4] for j in range(n - 3))
        values = [
            sum(t)
            for t in blocks
            if max(t) - min(t) > d
            and [v % 2 for v in t] in ([0, 1, 0, 1], [1, 0, 1, 0])
        ]
    return len(values), max(values)


def _check_field(name, nums, _, data):
    ws = load_workbook(BytesIO(data), data_only=True).active
    grid = list(ws.values)
    h, w, first, *args = nums
    assert ws.max_row == h and ws.max_column == w and grid[0][0] == first
    walls = {
        (c.row - 1, c.column - 1)
        for row in ws
        for c in row
        if c.border.right and c.border.right.style == "thick"
    }
    if name == "Внутренняя перегородка":
        lo, hi, c, d = args
        assert d == c + 1
        assert walls == {(r - 1, c - 1) for r in range(lo, hi + 1)}
    else:
        assert not walls

    # Идём от финиша к старту. Финансовая сумма может включать клетки
    # нижнего ряда правее первого допустимого места остановки.
    @cache
    def walk(r, c):
        if r >= h or c >= w or grid[r][c] == "×":
            return None
        x = grid[r][c]
        if (
            name == "Число допустимых путей"
            and r not in (0, h - 1)
            and c not in (0, w - 1)
            and x % args[0] == 0
        ):
            return None
        choices = []
        if r == h - 1 and (
            (c + 1) % args[0] == 0 if name == "Выбор конечной клетки" else c == w - 1
        ):
            choices.append((0, 0, 1))
        for y, z in ((r + 1, c), (r, c + 1)):
            if (r, c) in walls and y == r:
                continue
            step = walk(y, z)
            if step is None or (
                name == "Ограничение перепада" and abs(x - grid[y][z]) > args[0]
            ):
                continue
            choices.append(step)
        if not choices:
            return None
        costs, revenue, counts = zip(*choices)
        return min(costs) + x, max(revenue) + x, sum(counts)

    low, high, ways = walk(0, 0)
    return (ways if name == "Число допустимых путей" else low), high


def _check_game(name, nums, text, _, n):
    # Проверяем выигрыши напрямую через кванторы, без разметки игровых позиций.
    *fixed, lo, hi, add, mul, limit = nums
    reducing = "убрать" in text

    def moves(p):
        for j, x in enumerate(p):
            for v in (x - add, ceil(x / mul)) if reducing else (x + add, x * mul):
                yield (*p[:j], v, *p[j + 1 :])

    def finished(p):
        return sum(p) <= limit if reducing else sum(p) >= limit

    @cache
    def force(p, ours, budget):
        if finished(p):
            return not ours
        if not budget:
            return False
        return (any if ours else all)(
            force(q, not ours, budget - int(ours)) for q in moves(p)
        )

    def good(p):
        if n == 19 and "неудачный" in text:
            return any(force(q, True, 1) for q in moves(p))
        if n == 19:
            return force(p, False, 1)
        return force(p, n == 20, 2) and not force(p, n == 20, 1)

    values = [s for s in range(lo, hi + 1) if good((*fixed, s))]
    if n == 20:
        assert len(values) >= 2
        return tuple(values[:2])
    return max(values) if "наибольшее" in text else min(values)


def _check_schedule(name, nums, _, data):
    rows = list(load_workbook(BytesIO(data), data_only=True).active.values)[1:]
    assert len(rows) == nums[0] and rows[0][1] == nums[2]
    all_jobs = {
        j: (duration, set(map(int, deps.split(","))) - {0})
        for j, duration, deps in rows
    }
    jobs = dict(all_jobs)
    capacity = nums[4] if name == "Очередь на ядрах" else len(jobs)
    # Независимая модель с шагом в одну миллисекунду.
    done, busy, counts = {}, {}, []
    while jobs or busy:
        now = len(counts)
        for j in sorted(jobs):
            if len(busy) == capacity:
                break
            if jobs[j][1] <= done.keys():
                busy[j] = jobs.pop(j)[0]
        counts.append(len(busy))
        assert busy
        for j in list(busy):
            busy[j] -= 1
            if not busy[j]:
                done[j] = now + 1
                del busy[j]
    return {
        "Общий срок выполнения": len(counts),
        "Завершение процесса": done.get(nums[-1]),
        "Пик параллельности": max(counts),
        "Суммарная длительность пика": counts.count(max(counts)),
        "Очередь на ядрах": len(counts),
        "Состояние на отметке": sum(t <= nums[-1] for t in done.values()),
    }[name]


def _check_programs(name, nums, *_):
    start, step, factor, target, *points = nums

    # Полное дерево программ невелико. Считаем листья без формул включения и исключения.
    def enumerate_paths(x, visited, mul, was_mul, repeat):
        if x > target:
            return 0
        if x == target:
            a = len(visited.intersection(points))
            match name:
                case "Две обязательные точки":
                    return a == 2
                case "Запрещённая точка":
                    return not a
                case "Пройти и обойти":
                    return points[0] in visited and points[1] not in visited
                case "Хотя бы один пункт":
                    return a > 0
                case "Ровно один пункт":
                    return a == 1
                case "Запрет на совместный визит":
                    return a < 2
                case "Не повторять команду":
                    return not repeat
                case "Заданное число умножений":
                    return mul == points[0]
                case _:
                    raise AssertionError(name)
        seen = visited | {x} if x in points else visited
        return enumerate_paths(x + step, seen, mul, False, repeat) + enumerate_paths(
            x * factor, seen, mul + 1, True, was_mul or repeat
        )

    return enumerate_paths(start, set(), 0, False, False)


def _check_string(name, nums, _, data):
    s = data.decode()
    assert len(s) == nums[0]
    if name == "Запрещённые соседства":
        edges = (
            [0] + [z.start() + 1 for z in re.finditer(r"(?=[ACF][ACF])", s)] + [len(s)]
        )
        return max(b - a for a, b in pairwise(edges))
    if name == "Два одинаковых края":
        return max(
            b - a + 1
            for char in "ABD"
            for a, b in pairwise([m.start() for m in re.finditer(char, s)])
        )
    if name == "Серия одного символа":
        return max(len(list(v)) for _, v in groupby(s))
    if name == "Цепочка действий":
        return max(len(v) for v in re.findall(r"\d+(?:[+*]\d+)+", s))
    pattern = {
        "Предел числа букв": "A",
        "Кратность пары": "KL",
        "Перекрытия в окне": "VV",
    }[name]
    # Две границы выводятся по позициям предыдущего и следующего лишних вхождений.
    positions = (
        [-1]
        + [m.start() for m in re.finditer("(?=" + pattern + ")", s)]
        + [len(s) - len(pattern) + 1]
    )
    m = nums[1]
    assert len(positions) >= m + 2
    return max(
        positions[j + m + 1] + len(pattern) - positions[j] - 2
        for j in range(len(positions) - m - 1)
    )


def _check_numbers(name, nums, text, _):
    rows = []
    if "Маска" in name:
        low, high = nums[:2]
        mask = re.findall(r"`([0-9?*]+)`", text)[-1]
        pattern = re.compile(mask.replace("?", r"\d").replace("*", r"\d*"))
        div = nums[-1]
        for x in range(low, high + 1):
            if x % div == 0 and pattern.fullmatch(str(x)):
                rows.append((x, x // div))
                if len(rows) == 5:
                    break
    elif name == "Квадраты простых чисел":
        # Решето независимо от перебора делителей в генераторе.
        alive = set(range(2, 1000))
        for p in range(2, 32):
            alive.difference_update(range(p * p, 1000, p))
        rows = [(p * p, p) for p in sorted(alive) if p * p >= nums[0]][:5]
    else:
        for x in range(nums[0], nums[0] + 3000):
            found = [p for p in range(2, isqrt(x) + 1) if x % p == 0]
            divs = sorted(set(found) | {x // p for p in found})
            if len(divs) < 2:
                continue
            if name == "Сумма крайних делителей":
                result = divs[0] + divs[-1]
                if result % nums[-1] == 0:
                    rows.append((x, result))
            elif len(divs) == 2:
                if name == "Четыре делителя":
                    rows.append((x, sum(divs)))
                elif name == "Два простых множителя" and prod(divs) == x:
                    rows.append((x, divs[1] - divs[0]))
            if len(rows) == 5:
                break
    assert len(rows) == 5
    return "\n".join(f"{a} {b}" for a, b in rows)


def _check_organization(name, nums, _, data):
    count, *rows = data.decode().splitlines()
    assert len(rows) == int(count) == nums[0]
    param = nums[-1]
    if name == "Резервная копия":
        sizes = sorted(map(int, rows))
        sums = list(accumulate(sizes, initial=0))
        best = bisect_right(sums, param) - 1
        # Фиксируем самый большой файл, проверяем возможность разместить остальные.
        last = next(x for x in reversed(sizes) if x + sums[best - 1] <= param)
        return best, last
    if name == "Набор вложенных рам":
        # Для каждой рамы считаем длину наилучшей цепочки с такой внутренней рамой.
        sizes = sorted(set(map(int, rows)), reverse=True)
        lengths = []
        for x in sizes:
            lengths.append(
                1
                + max((v for v, y in zip(lengths, sizes) if y - x >= param), default=0)
            )
        return max(zip(lengths, sizes))
    pairs = [tuple(map(int, r.split())) for r in rows]
    if name == "Расписание студии":
        # Динамика по времени. Когда занятие последнее, запоминаем возможный перерыв.
        times = [0] * 5300
        for start, end in pairs:
            times[end] = max(times[end], start + 1)
        earliest = {0: -param}
        best, gap = 0, 0
        done = [0] * len(times)
        for t, latest in enumerate(times):
            done[t] = done[t - 1]
            if latest:
                x = latest - 1
                prefix = done[max(0, x - param)]
                done[t] = max(done[t], 1 + prefix)
                earliest.setdefault(1 + prefix, t)
                best, gap = max((best, gap), (1 + prefix, x - earliest[prefix]))
        return best, gap
    if name == "Резервная группа":
        scores = Counter(p for _, p, _ in pairs)
        passed = 0
        for p in sorted(scores, reverse=True):
            if passed + scores[p] >= param:
                selected = sorted((dt, j) for j, v, dt in pairs if v == p)
                return selected[param - passed - 1][1], passed + scores[p] - param
            passed += scores[p]
    if name == "Посетители библиотеки":
        occupancy = Counter(t for begin, end in pairs for t in range(begin, end))
        peak = max(occupancy.values())
        return peak, list(occupancy.values()).count(peak)
    assert name == "Блок мест в зале"
    _, highest, width, gap = nums
    occupied = set(pairs)
    for r in range(highest, 0, -1):
        for c in range(2, width - gap + 1):
            if (
                (r, c - 1) in occupied
                and (r, c + gap) in occupied
                and all((r, k) not in occupied for k in range(c, c + gap))
            ):
                return r, c
    raise AssertionError(name)


def _check_clusters(name, nums, text, data):
    rows = [tuple(map(int, r.split())) for r in data.splitlines()]
    assert len(rows) == nums[0]
    if name in ("Кластеры по энергии", "Кластеры по скорости"):
        if name == "Кластеры по энергии":
            xs = [x * y * y // 2 for x, y in rows]
        else:
            xs = [x // y for x, y in rows]
        distance = lambda a, b: abs(a - b)
        k, d = nums[-3:-1]
    else:
        xs = rows.copy()
        d, k = nums[1:3]
        if "манхэттенское" in text:
            distance = lambda a, b: abs(a[0] - b[0]) + abs(a[1] - b[1])
        else:
            distance = dist
    groups = []
    centers = []
    # Группировка по сформулированному правилу расстояния, без скрытых меток генератора.
    while xs:
        first = xs[0]
        group = [x for x in xs if distance(x, first) <= d]
        xs = [x for x in xs if distance(x, first) > d]
        assert all(distance(a, b) <= d for a in group for b in group)
        assert all(distance(a, b) > d for a in group for b in xs)
        groups.append(group)
        totals = sorted((fsum(distance(x, y) for y in group), x) for x in group)
        if distance is dist:
            assert totals[1][0] - totals[0][0] > 1e-8
        centers.append(totals[0][1])
    assert len(groups) == k
    if isinstance(centers[0], int):
        assert all(
            c == median(g) and len(g) % 2 for c, g in zip(centers, groups, strict=True)
        )
        return min(centers), max(centers)
    if name == "Радиусы облаков точек":
        results = [
            round(max(dist(p, c) for p in g) ** 2)
            for c, g in zip(centers, groups, strict=True)
        ]
        return min(results), max(results)
    if name == "Разные размеры кластеров":
        assert len(set(map(len, groups))) == k
        return centers[max(range(k), key=lambda j: len(groups[j]))]
    assert name in ("Координаты станций", "Городские кварталы")
    return tuple(
        int(fsum(100 * x for x in component) / k) for component in zip(*centers)
    )


SOLVE = {
    15: _check_logic,
    16: _check_recursive,
    17: _check_sequence,
    18: _check_field,
    22: _check_schedule,
    23: _check_programs,
    24: _check_string,
    25: _check_numbers,
    26: _check_organization,
    27: _check_clusters,
}


def _check_format(number, task, result):
    condition, fmt = task["statement"].split("**Формат ответа.** ")
    assert "через пробел" not in fmt and "ставьте пробел" not in fmt
    _, answer = task["explanation"].rsplit("**Ответ.**", 1)
    if number not in (17, 18, 20, 25, 26, 27):
        assert fmt == "Введите одно целое число."
        assert re.fullmatch(r"-?\d+", result)
        assert answer.strip() == f"`{result}`"
        return condition
    rows = result.splitlines()
    assert len(rows) == (5 if number == 25 else 1)
    assert all(re.fullmatch(r"-?\d+ -?\d+", row) for row in rows)
    # Сверяем подписи и порядок ячеек в разборе с полями условия и ключом API.
    header, separator, *cells = answer.strip().splitlines()
    assert separator == "| ---: | ---: |"
    assert cells == ["| " + row.replace(" ", " | ") + " |" for row in rows]
    left, right = header.strip("| ").split(" | ")
    left, right = left[0].lower() + left[1:], right[0].lower() + right[1:]
    if number == 25:
        assert (
            fmt
            == f"Заполните пять строк таблицы. В левом столбце — {left} по возрастанию, в правом — {right} для каждого числа."
        )
        first = [int(row.split()[0]) for row in rows]
        assert first == sorted(set(first))
    else:
        assert fmt == f"Первое поле — {left}, второе — {right}."
    if number == 20:
        assert (left, right) == ("меньшее значение S", "большее значение S")
        a, b = map(int, result.split())
        assert a < b
    if number == 27:
        assert list(task["files"]) == ["points.txt"]
        assert "А/Б" not in condition and "A/B" not in condition
    return condition


@pytest.mark.parametrize("number", range(15, 28))
def test_late(number):
    texts = set()
    variants = Counter()
    for i in range(1, 101):
        task = generate(number, i)
        text = task["statement"]
        normalized = " ".join(text.lower().replace("ё", "е").split())
        assert normalized not in texts, (number, i)
        texts.add(normalized)
        name = task["family"]
        variants[name] += 1
        assert len(name) <= 30 and 1 <= len(task["skills"]) <= 4
        assert task["type"] == "short" and 1 <= task["difficulty"] <= 3
        assert len(task["answers"]) == 1
        assert task["answers"][0]["mode"] == "exact"
        result = task["answers"][0]["value"]
        assert len(result) <= 200
        text = _check_format(number, task, result)
        inputs = task["files"]
        assert len(inputs) == int(number in {17, 18, 22, 24, 26, 27})
        assert all(path in text and binary for path, binary in inputs.items())
        data = next(iter(inputs.values()), None)
        nums = list(map(int, re.findall(r"\d+", text)))
        if 19 <= number <= 21:
            expected = _check_game(name, nums, text, data, number)
        else:
            expected = SOLVE[number](name, nums, text, data)
        answer = (
            " ".join(map(str, expected))
            if isinstance(expected, tuple)
            else str(expected)
        )
        assert answer == result, (number, i, name, result, answer)
    assert len(variants) >= 3


@pytest.mark.parametrize("number", range(15, 28))
def test_reproducible(number):
    assert generate(number, 83) == generate(number, 83)


@pytest.mark.parametrize(
    ("number", "index"), [(14, 1), (28, 1), (15, 0), (27, 101), (16, True)]
)
def test_range(number, index):
    with pytest.raises(ValueError):
        generate(number, index)
