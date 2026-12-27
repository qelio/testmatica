"""Авторские задачи ЕГЭ по информатике №15–27. Без сети, БД и общего состояния."""

import itertools
import re
from collections import Counter, defaultdict
from datetime import datetime
from functools import lru_cache
from io import BytesIO
from math import hypot, isqrt, lcm
from random import Random
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter


def _task(
    family,
    skills,
    level,
    statement,
    solution,
    answer,
    files=None,
    *,
    fields: tuple[str, str] | None = None,
):
    # В API хранится прежний ключ ответа. В условии и разборе показываем поля экзамена.
    text = " ".join(map(str, answer)) if isinstance(answer, tuple) else str(answer)
    if fields:
        left, right = fields
        rows = text.splitlines()
        if len(rows) == 5:
            fmt = f"Заполните пять строк таблицы. В левом столбце — {left} по возрастанию, в правом — {right} для каждого числа."
        elif len(rows) == 1:
            fmt = f"Первое поле — {left}, второе — {right}."
        else:
            raise ValueError("Ожидается одна строка или пять строк ответа")
        headers = [label[0].upper() + label[1:] for label in fields]
        result = f"\n\n| {headers[0]} | {headers[1]} |\n| ---: | ---: |"
        for row in rows:
            a, b = row.split()
            result += f"\n| {a} | {b} |"
    else:
        if len(text.split()) != 1:
            raise ValueError("Для составного ответа нужны названия полей")
        fmt = "Введите одно целое число."
        result = f" `{text}`"
    return {
        "title": family,
        "family": family,
        "skills": skills,
        "type": "short",
        "difficulty": level,
        "statement": statement + "\n\n**Формат ответа.** " + fmt,
        "explanation": solution + "\n\n**Ответ.**" + result,
        "answers": [{"mode": "exact", "value": text}],
        "files": files or {},
    }


def _sheet(rows, name, headers=False, wall=None):
    """Фиксируем время и метаданные, чтобы повторная сборка не меняла файл."""
    wb = Workbook()
    wb.properties.creator = "ТестМатика"
    wb.properties.created = datetime(2026, 1, 1)
    ws = wb.active
    ws.title = name
    for row in rows:
        ws.append(row)
    if headers:
        ws.freeze_panes = "A2"
        for cell, width in zip(ws[1], (18, 24, 42)):
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="196340")
            ws.column_dimensions[cell.column_letter].width = width
    else:
        for j in range(1, ws.max_column + 1):
            ws.column_dimensions[get_column_letter(j)].width = 6
        center = Alignment(horizontal="center")
        for row in ws:
            for cell in row:
                cell.alignment = center
                if cell.value == "×":
                    cell.fill = PatternFill("solid", fgColor="BFCBC7")
        if wall:
            col, lo, hi = wall
            side = Side(style="thick", color="000000")
            for r in range(lo, hi + 1):
                ws.cell(r, col).border = Border(right=side)
                ws.cell(r, col + 1).border = Border(left=side)
    mem, out = BytesIO(), BytesIO()
    wb.save(mem)
    with ZipFile(mem) as src, ZipFile(out, "w") as dst:
        for path in src.namelist():
            data = src.read(path)
            if path == "docProps/core.xml":
                # openpyxl заменяет modified прямо в save.
                data = re.sub(
                    rb"(<dcterms:modified[^>]*>)[^<]+",
                    rb"\g<1>2026-01-01T00:00:00Z",
                    data,
                )
            dst.writestr(ZipInfo(path), data, compress_type=ZIP_DEFLATED)
    return out.getvalue()


def _logic(i, rng):
    k = (i - 1) % 6
    skills = ["логика с параметром"]
    if k == 0:
        u, v = 12 + i, 17 + 2 * i
        ans = lcm(u, v)
        title = "Пересечение кратных"
        skills.append("делимость")
        body = (
            f"Для положительного целого x предикат D(x, b) означает делимость x на b без остатка. "
            f"Найдите наибольшее натуральное A, при котором формула "
            f"`(D(x, {u}) ∧ D(x, {v})) → D(x, A)` истинна при любом таком x."
        )
        how = (
            f"Все числа из посылки кратны НОК({u}, {v}) = {ans}. Само это число тоже входит "
            f"в область проверки, поэтому A обязано делить {ans}. Берём наибольший такой делитель."
        )
    elif k == 1:
        u, v = 128 + i, 25 + i // 3
        ans = u & ~v
        title = "Обязательные биты маски"
        skills.append("поразрядная конъюнкция")
        body = (
            f"Знак & обозначает поразрядную конъюнкцию. Для каждого неотрицательного целого x "
            f"должно выполняться `((x & {u}) ≠ 0) → (((x & {v}) ≠ 0) ∨ ((x & A) ≠ 0))`. "
            "Найдите наименьшее неотрицательное целое A."
        )
        how = (
            f"Проверим x с единственной единицей. Каждый разряд из `{u:b}₂`, которого нет "
            f"в `{v:b}₂`, должен присутствовать в A. Для произвольного x такое покрытие "
            f"тоже достаточно. Получилась маска `{ans:b}₂`."
        )
    elif k == 2:
        a, b = 10 + i, 20 + i
        c, d = b + 8 + i // 3, b + 31 + i
        ans = c - b
        title = "Пересечение отрезков"
        skills.append("числовые отрезки")
        body = (
            f"Даны отрезки P = [{a}, {c}] и Q = [{b}, {d}]. Для любого вещественного x "
            "истинно `(x ∉ P) ∨ (x ∉ Q) ∨ (x ∈ A)`. Какова минимальная длина отрезка A?"
        )
        how = (
            f"Первые два условия одновременно ложны ровно на пересечении P и Q. "
            f"Минимальный подходящий отрезок [{b}, {c}], его длина равна {c} − {b}."
        )
    elif k == 3:
        p, q = 38 + i, 12 + i // 2
        a, b = rng.randint(8, 15), rng.randint(2, 7)
        ans = a * q + b * (p - q)
        title = "Целая область параметра"
        body = (
            f"Для всех целых неотрицательных x, y требуется истинность формулы "
            f"`(x + y > {p}) ∨ (x > {q}) ∨ ({a}x + {b}y ≤ A)`. Найдите наименьшее целое A."
        )
        how = (
            f"Достаточно рассмотреть x ≤ {q} и x + y ≤ {p}. Представим сумму как "
            f"{b}(x + y) + {a - b}x. Обе верхние границы достигаются в точке ({q}, {p - q}). "
            f"Поэтому максимум равен {b} · {p} + {a - b} · {q}."
        )
    elif k == 4:
        end, a, b = 140 + i, 4 + i % 7, 11 + i % 9
        ans = end // a + end // b - 2 * (end // lcm(a, b))
        title = "Разность множеств кратных"
        skills += ["множества", "делимость"]
        body = (
            f"Среди целых чисел от 1 до {end} выделили два множества. P состоит из кратных {a}, а Q — из кратных {b}. "
            "Найдите минимальное число элементов множества A, при котором для каждого x этой области "
            "истинно `(x ∈ A) ∨ ((x ∈ P) ↔ (x ∈ Q))`."
        )
        how = (
            f"Эквивалентность ложна на числах ровно из одного множества. От суммы мощностей "
            f"{end // a} + {end // b} вычитаем дважды число общих кратных. Их {end // lcm(a, b)}, "
            f"так как период равен {lcm(a, b)}."
        )
    else:
        a, b = 4 + i // 6, 20 + i
        c, d = b + 13, b + 30 + i
        ans = d - a
        title = "Покрытие двух отрезков"
        skills.append("числовые отрезки")
        body = (
            f"Пусть P = [{a}, {b}], Q = [{c}, {d}]. Найдите наименьшую длину отрезка A, "
            "для которого при каждом вещественном x истинно "
            "`(x ∉ A) → ((x ∉ P) ∧ (x ∉ Q))`."
        )
        how = (
            f"Из контрапозиции следует, что A включает P и Q. Отрезок обязан заполнить "
            f"и промежуток между ними. Его крайние точки {a} и {d}, искомая длина {d} − {a}."
        )
    return _task(title, skills, 2 if k in (0, 2, 5) else 3, body, how, ans)


def _recursive(i, rng):
    k = (i - 1) % 6
    skills = ["рекурсивные вычисления", "базовый случай"]
    n, a = 34 + i, 2 + i % 7
    if k == 0:
        title = "Два предыдущих значения"
        f = [a, a + 1]
        for j in range(2, n + 1):
            f.append(f[-1] + f[-2] + j)
        rules = (
            f"F(0) = {a}, F(1) = {a + 1}. При n ≥ 2 имеем F(n) = F(n−1) + F(n−2) + n."
        )
        question, ans = f"остаток от деления F({n}) на 10007", f[n] % 10007
        how = (
            f"Храните два последовательных значения и на каждом шаге берите остаток от деления на 10007. "
            f"Перед последним шагом это {f[n - 2] % 10007} и {f[n - 1] % 10007}. Прибавьте к их сумме {n}."
        )
    elif k == 1:
        title = "Взаимные вызовы"
        skills.insert(0, "взаимная рекурсия")
        f, g = a, 1
        for j in range(1, n + 1):
            f, g = g + 2 * j, f + a
        rules = f"F(0) = {a}, G(0) = 1. При n > 0 заданы F(n) = G(n−1) + 2n и G(n) = F(n−1) + {a}."
        question, ans = f"сумму F({n}) + G({n})", f + g
        how = (
            f"Сложим два равенства, обозначив F(n) + G(n) через S(n). Тогда S(n) = S(n−1) + 2n + {a}. Начальное значение {a + 1}. "
            f"Сумма добавок равна {n} · {n + 1} + {n} · {a}. Для проверки F({n}) = {f}, G({n}) = {g}."
        )
    elif k == 2:
        title = "Обратный порядок вычислений"
        b = n + 38 + a
        rules = f"При n ≥ {b} значение F(n) = n. Иначе F(n) = F(n+3) + {a}n."
        question = f"значение F({n})"
        end = n + (b - n + 2) // 3 * 3
        ans = end + a * sum(range(n, end, 3))
        how = (
            f"Первый аргумент с готовым результатом равен {end}. При возврате добавьте к результату "
            f"сумму прогрессии от {n} до {end - 3} с шагом 3, умноженную на {a}. Число слагаемых — {(end - n) // 3}."
        )
    elif k == 3:
        title = "Ветвление по чётности"
        n = 13000 + 137 * i
        rules = (
            f"F(0) = {a}. Для чётного n > 0 задано F(n) = F(n/2) + 3, "
            "для нечётного n задано F(n) = F(n−1) + n."
        )
        question = f"значение F({n})"
        j, ans, halves, odds = n, a, 0, []
        while j:
            if j % 2:
                odds.append(j)
                ans += j
                j -= 1
            else:
                halves += 1
                ans += 3
                j //= 2
        how = (
            f"Уменьшайте аргумент до нуля. Нечётные аргументы дают в сумме {sum(odds)}, "
            f"число делений пополам равно {halves}. Прибавьте {halves} · 3 и начальное значение {a}."
        )
    elif k == 4:
        title = "Сокращение произведений"
        n += 2000
        rules = (
            f"F(0) = 1. Для n ≥ 1 функция задана равенством F(n) = (n + {a}) · F(n−1)."
        )
        question = f"значение выражения (F({n}) − F({n - 1})) / F({n - 2})"
        ans = (n + a - 1) ** 2
        how = (
            f"Вынесите F({n - 1}) из числителя. Останется множитель {n + a} − 1. "
            f"Частное F({n - 1}) / F({n - 2}) равно {n + a - 1}. Огромные произведения вычислять не требуется."
        )
    else:
        title = "Остатки с двумя базами"
        rules = (
            f"F(0) = 2, F(1) = {a}. При n ≥ 2 значение F(n) равно остатку от деления "
            f"2F(n−1) + {a}F(n−2) на 997."
        )
        f = [2, a]
        for j in range(2, n + 1):
            f.append((2 * f[-1] + a * f[-2]) % 997)
        question, ans = f"сумму F(0) + F(1) + … + F({n})", sum(f)
        how = (
            f"Заполняйте таблицу по возрастанию аргумента, применяя остаток к очередному значению, "
            f"а не к общей сумме. Последние два значения {f[-2]} и {f[-1]}, сумма предыдущих {sum(f[:-2])}."
        )
    return _task(
        title,
        skills,
        2 if k != 1 else 3,
        f"Аргументы функций — неотрицательные целые числа. {rules}\n\nНайдите {question}.",
        how,
        ans,
    )


def _sequence(i, rng):
    k = (i - 1) % 7
    a = [rng.randint(-9999, 9999) for _ in range(9000 + 7 * i)]
    d, digit = 5 + i % 13, i % 10
    extra = []
    extreme = max
    target = "наибольшую"
    if k == 0:
        family, skill = "Соседние и делимость", "соседние пары"
        body = f"Выберите соседние пары, в которых ровно один элемент делится на {d}."
        vals = [x + y for x, y in itertools.pairwise(a) if (x % d == 0) != (y % d == 0)]
        how = f"Сравните признаки делимости на {d} у соседних элементов. Они должны различаться. Число проверок — {len(a) - 1}."
        extra = ["делимость"]
    elif k == 1:
        family, skill = "Разные индексы и остатки", "произвольные пары"
        body = (
            f"Рассмотрите все пары разных позиций p < q, включая несоседние. "
            f"Оставьте пары с суммой, кратной {d}. Равные значения на разных позициях различайте."
        )
        freq, best = Counter(), {}
        count, largest = 0, None
        for x in a:
            r = -x % d
            if freq[r]:
                count += freq[r]
                total = best[r] + x
                largest = total if largest is None else max(largest, total)
            best[x % d] = max(best.get(x % d, x), x)
            freq[x % d] += 1
        how = (
            f"Храните количество и максимум уже просмотренных чисел для каждого остатка по модулю {d}. "
            f"Для нового x подходят все прежние числа с остатком `(-x) % {d}`. Сначала учтите пары, "
            "потом добавьте x в таблицу, чтобы не образовать пару с самим собой."
        )
        extra = ["делимость"]
    elif k == 2:
        family, skill = "Тройки с порогом файла", "тройки чисел"
        p = max(x for x in a if abs(x) % 10 == digit)
        body = (
            f"Пусть M — наибольшее число файла, запись модуля которого оканчивается цифрой {digit}. "
            "Выберите тройки подряд идущих чисел с суммой больше M и ровно одним отрицательным элементом."
        )
        vals = [
            sum(t)
            for t in zip(a, a[1:], a[2:])
            if sum(t) > p and sum(x < 0 for x in t) == 1
        ]
        how = (
            f"В первом проходе по последней цифре модуля найдите M = {p}. "
            f"Во втором проверьте все тройки, включая перекрывающиеся. Их число равно {len(a) - 2}. Ноль не является отрицательным числом."
        )
        extra = ["цифры числа"]
    elif k == 3:
        family, skill = "Четвёрки с чередованием", "четвёрки чисел"
        body = (
            f"В четвёрке подряд идущих элементов чётность должна меняться на каждом шаге, "
            f"а размах (максимум минус минимум) должен быть больше {5000 + i}."
        )
        vals = [
            sum(t)
            for t in zip(a, a[1:], a[2:], a[3:])
            if max(t) - min(t) > 5000 + i
            and all((x - y) % 2 for x, y in itertools.pairwise(t))
        ]
        how = (
            f"У каждой четвёрки проверьте три соседние разности. Все они должны быть нечётными. "
            f"Проверьте также строгое ограничение на размах. Последний старт имеет номер {len(a) - 3} при счёте с единицы."
        )
    elif k == 4:
        family, skill = "Пары противоположных знаков", "соседние пары"
        body = (
            f"Отберите пары соседних чисел разных строгих знаков. "
            f"Запись модуля хотя бы одного из них должна оканчиваться цифрой {digit}."
        )
        vals = [
            x + y
            for x, y in itertools.pairwise(a)
            if x * y < 0 and digit in (abs(x) % 10, abs(y) % 10)
        ]
        how = (
            "Произведение должно быть отрицательным. Условие на цифру проверяйте после взятия модуля. "
            "Если подходят оба числа, пара всё равно учитывается один раз."
        )
        extra = ["цифры числа"]
        target, extreme = "наименьшую", min
    elif k == 5:
        family, skill = "Тройки и среднее значение", "тройки чисел"
        body = (
            f"В тройке подряд идущих чисел ровно два должны быть меньше среднего арифметического "
            f"всех чисел файла, а сумма тройки должна делиться на {d}."
        )
        total = sum(a)
        vals = [
            sum(t)
            for t in zip(a, a[1:], a[2:])
            if sum(t) % d == 0 and sum(x * len(a) < total for x in t) == 2
        ]
        how = (
            f"Сумма файла {total}. Для точного сравнения умножьте очередной элемент на {len(a)} "
            f"и сравните с {total}. Из троек с двумя успешными сравнениями оставьте суммы, кратные {d}."
        )
        target, extreme = "наименьшую", min
        extra = ["делимость"]
    else:
        family, skill = "Пары по разности", "произвольные пары"
        step = 100 + i
        body = (
            f"Выберите пары любых двух элементов на разных позициях с модулем разности {step}. "
            "Каждую пару позиций считайте один раз независимо от порядка. Соседство не требуется."
        )
        freq, vals = Counter(), []
        for x in a:
            for y in (x - step, x + step):
                vals.extend([x + y] * freq[y])
            freq[x] += 1
        how = (
            f"Перед добавлением x в словарь частот проверьте два ключа, x − {step} и x + {step}. "
            "Каждое предыдущее вхождение даёт отдельную пару, для экстремума достаточно одной суммы на ключ."
        )
    if k != 1:
        count, largest = len(vals), extreme(vals)
    body = (
        f"В файле `sequence.txt` по одному целому числу в строке. Длина последовательности — {len(a)}. "
        f"{body}\n\nУкажите количество подходящих групп и {target} из их сумм. Группы могут пересекаться."
    )
    return _task(
        family,
        [skill, "поиск экстремума", *extra],
        3 if k in (1, 3, 5, 6) else 2,
        body,
        how + f"\n\nНайдено групп — {count}. Сравниваем только суммы этих групп.",
        (count, largest),
        {"sequence.txt": ("\n".join(map(str, a)) + "\n").encode()},
        fields=(
            {"тройки чисел": "число троек", "четвёрки чисел": "число четвёрок"}.get(
                skill, "число пар"
            ),
            "минимальная сумма" if extreme is min else "максимальная сумма",
        ),
    )


def _robot(i, rng):
    k = (i - 1) % 6
    h, w = 13 + i % 8, 14 + (i // 8) % 8
    # Комбинация размеров и цены первой клетки однозначно задаёт вариант.
    a = [[rng.randint(1, 99) for _ in range(w)] for _ in range(h)]
    a[0][0] = 15 + i
    end = "Финиш — нижняя правая клетка."
    goals = [w - 1]
    wall = None
    diff = None
    skills = ["маршрут робота"]
    if k == 0:
        family = "Монеты на поле"
        extra = "Все клетки доступны."
    elif k == 1:
        family = "Запрет входа в клетку"
        skills.append("препятствия")
        for r in range(1, h - 1):
            for c in range(1, w - 1):
                if rng.random() < 0.19:
                    a[r][c] = "×"
        extra = "В клетки с отметкой × заходить нельзя. Других препятствий нет."
    elif k == 2:
        family = "Внутренняя перегородка"
        skills.append("препятствия")
        col, lo, hi = rng.randint(4, w - 4), rng.randint(2, 5), h - rng.randint(1, 3)
        wall = (col, lo, hi)
        extra = (
            f"В строках с {lo} по {hi} включительно переход из столбца {col} в столбец {col + 1} "
            "перекрыт толстой границей. Обе соседние с ней клетки остаются доступными."
        )
    elif k == 3:
        family = "Выбор конечной клетки"
        skills.append("выбор финиша")
        d = 2 + i % 5
        goals = list(range(d - 1, w, d))
        extra = "Все клетки доступны."
        end = (
            f"Путь должен закончиться в нижней строке в любом столбце, номер которого кратен {d}. "
            "По нижней строке до выбранной клетки можно двигаться вправо."
        )
    elif k == 4:
        family = "Ограничение перепада"
        skills.append("ограничение перепада")
        diff = 28 + i % 13
        # Верхняя и правая границы образуют хотя бы один допустимый маршрут.
        for c in range(1, w):
            a[0][c] = max(1, a[0][c - 1] + rng.randint(-diff, 3))
        for r in range(1, h):
            a[r][-1] = max(1, a[r - 1][-1] + rng.randint(-4, 12))
        extra = f"Переход разрешён лишь при модуле разности значений двух соседних клеток не более {diff}."
    else:
        family = "Число допустимых путей"
        skills.append("подсчёт маршрутов")
        d = 4 + i % 5
        extra = f"Во внутренних клетках поля запрещены числа, кратные {d}. Внешние строки и столбцы доступны целиком."
    # В каждой достижимой клетке храним нижнюю и верхнюю суммы и число путей.
    dp = {(0, 0): (a[0][0], a[0][0], 1)}
    for r in range(h):
        for c in range(w):
            x = a[r][c]
            if (r, c) == (0, 0) or x == "×":
                continue
            if k == 5 and 0 < r < h - 1 and 0 < c < w - 1 and x % d == 0:
                continue
            choices = []
            for p, q in ((r - 1, c), (r, c - 1)):
                if (p, q) not in dp:
                    continue
                if wall and p == r and c == wall[0] and wall[1] <= r + 1 <= wall[2]:
                    continue
                if diff and abs(x - a[p][q]) > diff:
                    continue
                choices.append(dp[p, q])
            if choices:
                dp[r, c] = (
                    x + min(t[0] for t in choices),
                    x + max(t[1] for t in choices),
                    sum(t[2] for t in choices),
                )
    ends = [dp[h - 1, c] for c in goals if (h - 1, c) in dp]
    skills.append("экстремальная сумма")
    result = min(t[0] for t in ends), max(t[1] for t in ends)
    order = "наименьшую и наибольшую возможные суммы"
    if k == 5:
        result = sum(t[2] for t in ends), result[1]
        order = "число допустимых маршрутов и наибольшую сумму на одном из них"
    body = (
        f"В файле `field.xlsx` дано поле. Число строк — {h}, число столбцов — {w}. Нумерация начинается с единицы. В левой верхней "
        f"клетке записано {a[0][0]}. Робот стартует из неё и за ход смещается на одну клетку вправо или вниз. "
        f"{extra} {end}\n\nЧисла всех посещённых клеток суммируются, включая старт и финиш. Найдите {order}."
    )
    how = (
        "Обходите строки слева направо. Для старта обе суммы равны его значению, число путей равно единице. "
        "Из достижимых соседей сверху и слева оставьте только те, откуда разрешён переход. "
        "К минимуму и максимуму предшественников прибавьте значение клетки. Числа путей сложите. "
        "Клетку без допустимых предшественников пропускайте.\n\n"
    )
    if k == 3:
        how += (
            "Для разрешённых столбцов получены пары (минимум, максимум) — "
            + ", ".join(str(t[:2]) for t in ends)
            + "."
        )
    else:
        how += f"Число путей к финишу — {ends[0][2]}. Минимум {ends[0][0]}, максимум {ends[0][1]}."
    return _task(
        family,
        skills,
        2 if k in (0, 1) else 3,
        body,
        how,
        result,
        {"field.xlsx": _sheet(a, "Поле", wall=wall)},
        fields=(
            "число маршрутов" if k == 5 else "минимальная сумма",
            "максимальная сумма",
        ),
    )


def _game(n, i):
    """Задания одной серии используют общее поле, но каждое содержит все правила."""
    k = (i - 1) % 8
    two = k in (1, 3, 5, 7)
    down = k in (4, 6)
    threshold = (26 if down else 90) + i
    fixed = 3 + i % 13
    lo = threshold + 1 if down else 1
    hi = 4 * threshold if down else threshold - 1 - (fixed if two else 0)
    # Подбираем правила, при которых есть и две позиции W2, и хотя бы одна L2.
    for delta, mult in [(1 + i % 4, 2 + i % 2), (2, 2), (1, 3), (1, 2), (3, 2), (2, 3)]:

        def over(p):
            return sum(p) <= threshold if down else sum(p) >= threshold

        def moves(p, delta=delta, mult=mult):
            for j, x in enumerate(p):
                values = (
                    (x - delta, (x + mult - 1) // mult)
                    if down
                    else (x + delta, x * mult)
                )
                for v in values:
                    yield p[:j] + (v,) + p[j + 1 :]

        @lru_cache(None)
        def label(p, depth):
            if over(p):
                return "конец"
            if not depth:
                return ""
            replies = {label(q, depth - 1) for q in moves(p)}
            if "конец" in replies:
                return "W1"
            if replies == {"W1"}:
                return "L1"
            if "L1" in replies:
                return "W2"
            if replies == {"W1", "W2"} or replies == {"W2"}:
                return "L2"
            return ""

        classes = defaultdict(list)
        for s in range(lo, hi + 1):
            p = (fixed, s) if two else (s,)
            classes[label(p, 4)].append(s)
            if any(label(q, 1) == "W1" for q in moves(p)):
                classes["bad"].append(s)
        if classes["L1"] and len(classes["W2"]) >= 2 and classes["L2"]:
            break
    else:
        raise ValueError(f"Нет подходящих правил игры для {i}")

    if two:
        initial = (
            f"На столе две кучи. Число фишек в первой равно {fixed}, во второй — S."
        )
        action = (
            f"За ход выбирают одну кучу и либо добавляют в неё {delta} шт., либо умножают "
            f"количество фишек в ней на {mult}. Побеждает тот, после чьего хода общее количество "
            f"фишек станет не меньше {threshold}."
        )
        name, state = "Две кучи", "два числа — размеры куч"
    elif down:
        initial = "На столе одна куча из S фишек."
        action = (
            f"За ход можно убрать {delta} шт. или разделить число фишек на {mult}, округляя "
            f"результат вверх до целого. Побеждает тот, после чьего хода останется не более {threshold} фишек."
        )
        name, state = "Снятие фишек", "число оставшихся фишек"
    else:
        initial = "На столе одна куча из S фишек."
        action = (
            f"За ход можно добавить {delta} шт. или умножить число фишек на {mult}. "
            f"Побеждает тот, после чьего хода в куче окажется не менее {threshold} фишек."
        )
        name, state = "Рост кучи", "число фишек"
    body = (
        f"{initial} Целое S лежит в диапазоне от {lo} до {hi} включительно. "
        f"Аня и Борис ходят по очереди, начинает Аня. {action} Сразу после победы игра заканчивается.\n\n"
    )
    how = (
        f"Позицию задаём через {state}. Перебираем S от {lo} до {hi}. Обозначим через W1 позиции, "
        "из которых игрок может закончить игру в свою пользу сразу."
    )
    if n == 19:
        largest = down or k in (2, 3)
        bad = k in (0, 1, 4, 5)
        extreme = "наибольшее" if largest else "наименьшее"
        if bad:
            family = name + " · ошибка"
            body += (
                f"Найдите {extreme} S, при котором существует такой неудачный первый ход Ани, "
                "что Борис сразу после него может победить своим первым ходом."
            )
            how += " Достаточно одного хода Ани в W1. Немедленная победа Ани таким ходом не считается."
            target = "bad"
            skills = ["неудачный ход", "выигрыш за один ход"]
        else:
            family = name + " · любой ход"
            body += (
                f"Найдите {extreme} S, при котором Аня не может победить за один ход, "
                "а Борис выигрывает своим первым ходом при любом первом ходе Ани."
            )
            how += " Все ходы Ани должны вести в W1, включая самый неудобный для Бориса ход."
            target = "L1"
            skills = ["выигрыш за один ход"]
        if not largest:
            skills.append("минимальная позиция")
        values = classes[target]
        answer = values[-1] if largest else values[0]
        how += f" Число подходящих стартов — {len(values)}. Минимум равен {values[0]}, максимум — {values[-1]}."
    else:
        how += (
            " Из L1 любой ход ведёт в W1 соперника. Из W2 нельзя выиграть сразу, но есть ход в L1. "
            "Он гарантирует победу вторым ходом."
        )
        if n == 20:
            family = name + " · второй ход"
            body += (
                "Аня не может выиграть первым ходом. Однако у неё есть стратегия, которая гарантирует "
                "победу именно вторым ходом при любом ответе Бориса. "
                "Укажите два наименьших различных значения S, удовлетворяющих этим требованиям, по возрастанию."
            )
            answer = tuple(classes["W2"][:2])
            how += f"\n\nЗначения S для W2 — {', '.join(map(str, classes['W2']))}. Берём первые два."
            skills = [
                "выигрыш вторым ходом",
                "стратегия первого игрока",
                "анализ ответных ходов",
            ]
        else:
            family = name + " · ответная игра"
            largest = k in (2, 3, 6, 7)
            extreme = "наибольшее" if largest else "наименьшее"
            body += (
                f"Найдите {extreme} S, при котором Борис может гарантировать победу не позднее "
                "своего второго хода, но не может гарантировать победу своим первым ходом."
            )
            answer = classes["L2"][-1 if largest else 0]
            how += (
                "\n\nКаждый первый ход Ани должен переводить в W1 или W2, хотя бы один — в W2. "
                f"Получаем S из списка {', '.join(map(str, classes['L2']))}. Выбираем {extreme}."
            )
            skills = [
                "стратегия второго игрока",
                "гарантированный выигрыш",
                "анализ ответных ходов",
            ]
    return _task(
        family,
        skills,
        n - 18,
        body,
        how,
        answer,
        fields=("меньшее значение S", "большее значение S") if n == 20 else None,
    )


def _schedule(i, rng):
    k = (i - 1) % 6
    m = 32 + i // 2
    duration = [0] + [rng.randint(3, 28) for _ in range(m)]
    duration[1] = 15 + i
    depends = {
        j: [] if j <= 7 else sorted(rng.sample(range(1, j), rng.randint(1, 3)))
        for j in range(1, m + 1)
    }
    # В конце есть независимые друг от друга ветви.
    depends[m] = [m - 4, m - 3]
    depends[m - 1] = [m - 6, m - 5]
    cores = 2 + i % 4 if k == 4 else m
    end, start = {}, {}
    pending = set(depends)
    now = 0
    while pending:
        busy = [t for t in end.values() if t > now]
        ready = [
            j
            for j in sorted(pending)
            if all(end.get(p, now + 1) <= now for p in depends[j])
        ]
        for j in ready[: cores - len(busy)]:
            start[j] = now
            end[j] = now + duration[j]
            pending.remove(j)
            busy.append(end[j])
        now = min(busy)
    events = Counter(start.values())
    events.subtract(end.values())
    moments = sorted(events)
    active, spans = 0, []
    for t, u in itertools.pairwise(moments):
        active += events[t]
        spans.append((active, u - t))
    peak = max(x for x, _ in spans)
    skills = ["зависимости процессов", "параллельное выполнение"]
    body = (
        f"В таблице `processes.xlsx` число процессов равно {m}. Процесс 1 длится {duration[1]} мс. "
        "Третий столбец содержит номера всех необходимых предшественников через запятую. "
        "Ноль обозначает отсутствие зависимостей. Начало отсчёта — 0 мс. Процесс занимает одно ядро "
        "без перерывов, с момента старта включительно до момента завершения исключительно. "
        "После завершения всех предшественников процесс готов к запуску. "
    )
    if k == 4:
        body += (
            f"Число ядер равно {cores}. При каждом освобождении ядер сразу запускаются готовые процессы "
            "в порядке возрастания номера среди всех готовых, включая только что ставшие доступными. "
            "В момент 0 применяется то же правило."
        )
        how = (
            f"Переходите сразу к ближайшему завершению. Сначала освободите все закончившие работу ядра, "
            f"затем заново выберите процессы с наименьшими номерами из готовых. В момент 0 стартуют номера 1–{cores}."
        )
    else:
        body += "Ядер достаточно для одновременного запуска всех готовых процессов. Каждый стартует сразу по готовности."
        how = (
            "Обходите строки по номерам. Начало процесса — максимум времён окончания его предшественников "
            "или ноль при их отсутствии. Время окончания равно началу плюс длительность."
        )
    if k in (0, 4):
        title = "Очередь на ядрах" if k == 4 else "Общий срок выполнения"
        if k == 4:
            skills.append("очередь процессов")
        question = "Через сколько миллисекунд после старта всей системы закончатся все процессы?"
        ans = max(end.values())
        last = max(end, key=end.get)
        how += f" Самое позднее окончание работы зафиксировано у процесса {last}. Он начал работу в {start[last]} мс и занял {duration[last]} мс."
    elif k == 1:
        title = "Завершение процесса"
        job = m - 1
        question = f"В какой момент времени в миллисекундах завершится процесс {job}?"
        ans = end[job]
        how += f" Для процесса {job} готовность наступает в {start[job]} мс. Его длительность {duration[job]} мс."
    elif k == 5:
        title = "Состояние на отметке"
        moment = max(end.values()) // 2
        question = (
            f"Сколько процессов уже завершилось к отметке {moment} мс включительно?"
        )
        ans = sum(t <= moment for t in end.values())
        how += f" Сравниваем времена окончания с {moment} включительно. Число процессов, завершившихся позднее, равно {m - ans}."
    else:
        title = "Пик параллельности" if k == 2 else "Суммарная длительность пика"
        skills.append("интервалы активности")
        question = (
            "Каково наибольшее число одновременно выполняющихся процессов?"
            if k == 2
            else "Сколько миллисекунд суммарно нагрузка равна максимальному числу одновременно работающих процессов?"
        )
        ans = peak if k == 2 else sum(dt for x, dt in spans if x == peak)
        how += (
            " Для каждого старта отметьте +1, для окончания −1. Сложите изменения в один момент, "
            f"затем посчитайте текущую нагрузку. Её максимум равен {peak}. "
            f"Длительности участков пика в мс — {', '.join(str(dt) for x, dt in spans if x == peak)}."
        )
    rows = [["Номер", "Длительность, мс", "Предшественники"]] + [
        [j, duration[j], ", ".join(map(str, depends[j])) or "0"] for j in depends
    ]
    return _task(
        title,
        skills,
        3 if k in (3, 4) else 2,
        body + "\n\n" + question,
        how,
        ans,
        {"processes.xlsx": _sheet(rows, "Процессы", headers=True)},
    )


def _programs(i, rng):
    k = (i - 1) % 8
    s, end, a, b = 2, 36 + i, 7 + i % 4, 17 + i % 8
    m = 2 + i % 3
    ban = 27 + i % 6
    skills = ["число программ"]
    body = (
        f"На табло число {s}. Команда A прибавляет 1, команда B умножает текущее число на {m}. "
        f"Сколько различных последовательностей команд дают на выходе {end}, если "
    )
    if k == 6:
        title = "Не повторять команду"
        skills.append("ограничения на команды")
        cond = "две команды B подряд недопустимы"
        prev = Counter({s: 1})
        last = Counter()
        for x in range(s, end):
            prev[x + 1] += prev[x] + last[x]
            last[x * m] += prev[x]
        ans = prev[end] + last[end]
        how = (
            f"В каждой позиции храните два счётчика по последней команде. В начале одна пустая программа "
            f"без умножения. Прибавлять единицу можно после обеих команд, а умножать только после программы, "
            f"не оканчивающейся на B. Итоговые значения счётчиков — {prev[end]} и {last[end]}."
        )
    elif k == 7:
        title = "Заданное число умножений"
        skills.append("ограничения на команды")
        times = 2 if s * m * m <= end and i % 3 else 1
        cond = f"требуемое число применений команды B равно {times}"
        ways = Counter({(s, 0): 1})
        for x in range(s, end):
            for j in range(times + 1):
                ways[x + 1, j] += ways[x, j]
                if j < times:
                    ways[x * m, j + 1] += ways[x, j]
        ans = ways[end, times]
        how = (
            f"Для каждой позиции различайте программы по числу умножений. Из (x, j) перенесите счётчик "
            f"в (x + 1, j), а при j < {times} ещё в ({m}x, j + 1). Исходное состояние ({s}, 0) имеет вес 1. "
            f"В позиции {end} значения счётчиков по порядку, начиная с нулевого, равны "
            f"{', '.join(str(ways[end, j]) for j in range(times + 1))}."
        )
    else:

        def paths(x, y):
            dp = Counter({x: 1})
            for z in range(x, y):
                dp[z + 1] += dp[z]
                dp[z * m] += dp[z]
            return dp[y]

        na = paths(s, a) * paths(a, end)
        nb = paths(s, b) * paths(b, end)
        both = paths(s, a) * paths(a, b) * paths(b, end)
        how = (
            f"В начале участка поставьте 1. Для каждого числа x прибавляйте его счётчик к счётчикам "
            f"чисел x + 1 и {m}x. Команды различны. Числа вариантов на последовательных участках перемножаются. "
        )
        if k == 0:
            title, cond = (
                "Две обязательные точки",
                f"на табло должны появиться оба числа {a} и {b}",
            )
            skills.append("обязательные точки")
            ans = both
            how += f"Числа программ на участках равны {paths(s, a)}, {paths(a, b)} и {paths(b, end)}."
        elif k == 1:
            title, cond = (
                "Запрещённая точка",
                f"на табло ни разу не появится число {ban}",
            )
            skills.append("запрещённые точки")
            removed = paths(s, ban) * paths(ban, end)
            ans = paths(s, end) - removed
            how += f"Число программ без ограничений равно {paths(s, end)}. Вычитаем количество программ через {ban}, равное {removed}."
        elif k == 2:
            title, cond = (
                "Пройти и обойти",
                f"нужно получить число {a}, но нельзя получать {ban}",
            )
            skills += ["обязательные точки", "запрещённые точки"]
            removed = paths(s, a) * paths(a, ban) * paths(ban, end)
            ans = na - removed
            how += f"Число программ через {a} равно {na}. Вычитаем число программ, проходящих также через {ban}, оно равно {removed}."
        else:
            title, cond, skill, coeff = {
                3: (
                    "Хотя бы один пункт",
                    f"надо получить хотя бы одно из чисел {a} и {b}",
                    "альтернативные точки",
                    1,
                ),
                4: (
                    "Ровно один пункт",
                    f"нужно получить ровно одно из чисел {a} и {b}",
                    "ровно одна из точек",
                    2,
                ),
                5: (
                    "Запрет на совместный визит",
                    f"нельзя посетить оба числа {a} и {b} за одну программу, но каждое по отдельности разрешено",
                    "запрещённые точки",
                    0,
                ),
            }[k]
            skills.append(skill)
            how += f"Число программ через {a} равно {na}, через {b} — {nb}, через обе точки — {both}. "
            if coeff:
                ans = na + nb - coeff * both
                how += f"В сумме дважды учтено пересечение. Используем {na} + {nb} − {coeff} · {both}."
            else:
                ans = paths(s, end) - both
                how += f"Из общего количества {paths(s, end)} вычитаем число программ, проходящих через обе точки."
    return _task(title, skills, 3 if k >= 4 else 2, body + cond + "?", how, ans)


def _text(i, rng):
    k, m = (i - 1) % 7, 45 + i
    n = 95000 + 137 * i
    alphabet = (
        "ABCDE",
        "KLMNP",
        "VXWYZ",
        "ABCDEF",
        "AAAAABBBBBBBBBBCCCC",
        "23456789+*",
        "ABDEFGH",
    )[k]
    s = "".join(rng.choices(alphabet, k=n))
    intro = f"В файле `line.txt` одна строка. Число символов в ней равно {n}. "
    skills = ["длина подстроки"]
    if k in (0, 1, 2):
        token = ("A", "KL", "VV")[k]
        count = "не более" if k == 0 else "ровно"
        kind = "буквы" if k == 0 else "блока"
        title = ("Предел числа букв", "Кратность пары", "Перекрытия в окне")[k]
        skills.append("ограничение на число символов")
        body = (
            f"Найдите максимальную длину непрерывного фрагмента, в котором число "
            f"вхождений {kind} `{token}` составляет {count} {m}. Учитываются все вхождения, в том числе перекрывающиеся. "
            "Вхождение должно целиком лежать внутри фрагмента."
        )
        left, hits, ans, at = 0, 0, 0, 0
        for right in range(n):
            if right + 1 >= len(token) and s.startswith(token, right - len(token) + 1):
                hits += 1
            while hits > m:
                hits -= int(s.startswith(token, left))
                left += 1
            if (k == 0 or hits == m) and right - left + 1 > ans:
                ans, at = right - left + 1, left
        how = (
            f"Сдвигайте правую границу на один символ и учитывайте блок, заканчивающийся здесь. "
            f"При превышении {m} удаляйте символы слева, уменьшая счётчик только при удалении "
            f"первой буквы целого вхождения. Сравнивайте длины окон, где вхождений {count} {m}."
        )
    elif k == 3:
        title = "Запрещённые соседства"
        skills.append("ограничения на соседей")
        body = (
            "Выберите самую длинную непрерывную подстроку без двух соседних букв из множества "
            "{A, C, F}. Одинаковые буквы из этого множества тоже нельзя ставить рядом. Укажите длину."
        )
        left, ans, at = 0, 0, 0
        for j, c in enumerate(s):
            if j and c in "ACF" and s[j - 1] in "ACF":
                left = j
            if j - left + 1 > ans:
                ans, at = j - left + 1, left
        how = (
            "После каждого запрещённого соседства новый кандидат начинается со второй буквы пары. "
            "Сравнивайте длины на каждом шаге, включая последний символ."
        )
    elif k == 4:
        title = "Серия одного символа"
        skills.append("серия одинаковых символов")
        body = (
            "В последовательности букв A, B и C найдите наибольшее число одинаковых символов, "
            "идущих подряд без разрывов."
        )
        ans, run, at = 0, 0, 0
        for j, c in enumerate(s):
            run = run + 1 if j and c == s[j - 1] else 1
            if run > ans:
                ans, at = run, j - run + 1
        how = (
            "Храните длину серии, заканчивающейся в текущей позиции. При смене буквы начинайте с единицы, "
            "иначе увеличивайте длину на один. Максимум обновляйте до перехода к следующей букве."
        )
    elif k == 5:
        title = "Цепочка действий"
        skills.append("арифметические выражения")
        body = (
            "Строка состоит из цифр от 2 до 9 и знаков `+`, `*`. Укажите длину самого длинного "
            "непрерывного фрагмента, который является допустимым выражением из целых чисел любой "
            "длины и двух указанных бинарных операций. Нужно хотя бы одно действие. Пробелов и скобок нет."
        )
        left, op, ans, at = 0, -1, 0, 0
        for j, c in enumerate(s):
            if not c.isdigit():
                if left == j or not s[j - 1].isdigit():
                    left = j + 1
                op = j
            elif left < op and j - left + 1 > ans:
                ans, at = j - left + 1, left
        how = (
            "Держите начало первого числа. После группы из двух или более знаков начните заново "
            "со следующей цифры. Обновляйте рекорд только на цифре и только при наличии знака "
            "строго после начала текущей цепочки."
        )
    else:
        title = "Два одинаковых края"
        skills.append("границы фрагмента")
        body = (
            "Найдите максимальную длину непрерывного фрагмента, который начинается и заканчивается "
            "одной и той же буквой из {A, B, D}. Внутри не должно быть этой буквы. Граничных символов два."
        )
        last, ans, at = {}, 0, 0
        for j, c in enumerate(s):
            if c in "ABD":
                if c in last and j - last[c] + 1 > ans:
                    ans, at = j - last[c] + 1, last[c]
                last[c] = j
        how = (
            "Запомните последнюю позицию каждой разрешённой буквы. Увидев её снова, посчитайте "
            "расстояние от предыдущей позиции плюс один, затем замените позицию новой."
        )
    how += f"\n\nКонтрольный фрагмент максимальной длины занимает позиции {at + 1}–{at + ans} при нумерации с единицы."
    return _task(
        title,
        skills,
        3 if k in (1, 2, 5) else 2,
        intro + body,
        how,
        ans,
        {"line.txt": s.encode()},
    )


def _divisors(x):
    for p in range(1, isqrt(x) + 1):
        if x % p == 0:
            yield p
            if p * p != x:
                yield x // p


def _prime(x):
    return x >= 2 and all(x % k for k in range(2, isqrt(x) + 1))


def _numbers(i, rng):
    k = (i - 1) % 6
    start = 110000 + 719 * i
    pairs = []
    skills = ["поиск делителей"]
    if k in (0, 1):
        step = 37 + i if k == 0 else 101 + 10 * i
        if k == 0:
            title = "Маска фиксированной длины"
            prefix, digit = 11 + i // 5, i % 10
            mask = f"{prefix}?{digit}???"

            def accepts(x):
                s = str(x)
                return s.startswith(str(prefix)) and s[3] == str(digit)

            bounds = prefix * 100000, (prefix + 1) * 100000 - 1
        else:
            title = "Маска со звёздочкой"
            digit = i % 10
            mask = f"2*{digit}?"
            bounds = 200, 2999999

            def accepts(x):
                s = str(x)
                return s[0] == "2" and s[-2] == str(digit)

        how = (
            f"Первое подходящее по делимости число на отрезке — {(bounds[0] + step - 1) // step * step}. "
            f"Дальше перебирайте с шагом {step}. Сравнивайте десятичную запись с маской целиком. "
            "Сохраняйте пары из числа и частного, остановитесь на пятой."
        )
        body = (
            f"В маске знак `?` заменяет ровно одну цифру, а `*` — любую цепочку цифр, включая пустую. "
            f"Найдите пять наименьших чисел на отрезке [{bounds[0]}, {bounds[1]}], которые соответствуют "
            f"маске `{mask}` и делятся без остатка на {step}. Для каждого укажите само число и частное "
            f"от деления на {step}."
        )
        for x in range((bounds[0] + step - 1) // step * step, bounds[1] + 1, step):
            if accepts(x):
                pairs.append((x, x // step))
                if len(pairs) == 5:
                    break
        skills = ["маски чисел", "делимость"]
        auxiliary = "частное от деления"
    else:
        body = f"Начиная с числа {start} включительно, найдите пять наименьших натуральных чисел, "
        if k == 2:
            title = "Четыре делителя"
            auxiliary = "сумма двух внутренних делителей"
            body += (
                "у каждого из которых ровно четыре различных положительных делителя, включая единицу "
                "и само число. Для каждого укажите число и сумму двух его внутренних делителей."
            )
            how = (
                "Переберите делители до целой части корня, добавляя парные и учитывая квадратный корень "
                "один раз. При четырёх делителях исключите 1 и само число, сложите два оставшихся."
            )
        elif k == 3:
            title = "Сумма крайних делителей"
            auxiliary = "сумма крайних внутренних делителей"
            skills.append("делимость")
            mod = 7 + i % 6
            body += (
                f"для которых сумма наименьшего и наибольшего делителей, отличных от 1 и самого числа, "
                f"кратна {mod}. Рассматривайте только числа хотя бы с двумя различными такими делителями. "
                "Для каждого запишите число и указанную сумму."
            )
            how = (
                f"Найдите первый делитель p от 2 до целой части квадратного корня. Максимальный "
                f"собственный делитель равен x/p. Пропустите числа без p и случаи p = x/p. "
                f"Сложите пару и проверьте остаток по модулю {mod}."
            )
        elif k == 4:
            title = "Два простых множителя"
            auxiliary = "разность простых множителей"
            skills = ["разложение на множители", "простые числа"]
            body += (
                "которые представимы в виде произведения двух разных простых чисел. "
                "Для каждого запишите само число и разность большего и меньшего простых множителей."
            )
            how = (
                "Для первого делителя p ≥ 2 частное q должно быть простым и отличаться от p. "
                "Если до корня включительно делителей нет, число простое. "
                "Проверяйте простоту пробными делениями до корня включительно."
            )
        else:
            title = "Квадраты простых чисел"
            auxiliary = "единственный внутренний делитель"
            skills.append("простые числа")
            body += (
                "имеющих ровно три различных положительных делителя. Для каждого укажите число и "
                "единственный делитель строго между единицей и самим числом."
            )
            how = (
                "Все делители, кроме квадратного корня, образуют пары. Ровно три делителя "
                "имеет квадрат простого. Начните с округлённого вверх квадратного корня нижней "
                "границы, ищите простые p и выводите пары p² и p."
            )
        if k == 5:
            p = isqrt(start - 1) + 1
            while len(pairs) < 5:
                if _prime(p):
                    pairs.append((p * p, p))
                p += 1
        else:
            x = start
            while len(pairs) < 5:
                divs = sorted(_divisors(x))[1:-1]
                if k == 2 and len(divs) == 2:
                    pairs.append((x, sum(divs)))
                elif k == 3 and len(divs) >= 2 and (divs[0] + divs[-1]) % mod == 0:
                    pairs.append((x, divs[0] + divs[-1]))
                elif k == 4 and len(divs) == 2 and _prime(divs[-1]):
                    pairs.append((x, divs[1] - divs[0]))
                x += 1
    if len(pairs) != 5:
        raise ValueError(f"Недостаточно решений в маске {i}")
    answer = "\n".join(f"{a} {b}" for a, b in pairs)
    return _task(
        title,
        skills,
        2 if k in (0, 5) else 3,
        body,
        how,
        answer,
        fields=("найденные числа", auxiliary),
    )


def _organize(i, rng):
    k = (i - 1) % 6
    m = 850 + 9 * i
    header = str(m)
    prefix = f"В файле `data.txt` первая строка содержит число записей N = {m}. "
    skills = ["сортировка"]
    if k == 0:
        title = "Резервная копия"
        fields = ("число сохранённых файлов", "максимальный размер файла в Мбайт")
        skills.append("вместимость")
        a = [rng.randint(25, 6500) for _ in range(m)]
        limit = sum(a) // 3
        body = (
            f"Далее указаны размеры файлов в мегабайтах, по одному в строке. На диске доступно "
            f"{limit} Мбайт. Каждый файл можно либо целиком сохранить один раз, либо пропустить. "
            "Найдите максимальное количество сохранённых файлов и наибольший возможный размер "
            "одного файла в таком наборе."
        )
        cost, count = 0, 0
        ordered = sorted(a)
        for v in ordered:
            if cost + v > limit:
                break
            cost += v
            count += 1
        left = limit - cost + ordered[count - 1]
        answer = count, max(x for x in ordered[count - 1 :] if x <= left)
        how = (
            f"Первые k размеров после сортировки дают наименьшую сумму среди всех наборов длины k. "
            f"Помещается набор из {count} файлов общим объёмом {cost} Мбайт. Следующий файл размером {ordered[count]} Мбайт "
            f"уже не поместится. Оставив все файлы набора, кроме самого большого, получаем для последнего {left} Мбайт. "
            "Выберите самый большой оставшийся файл в пределах этого остатка."
        )
        rows = list(map(str, a))
    elif k == 1:
        title = "Расписание студии"
        fields = (
            "число занятий",
            "максимальный перерыв перед последним занятием в минутах",
        )
        skills.append("планирование интервалов")
        gap = 2 + i % 8
        data = [
            (t, t + rng.randint(10, 110))
            for t in (rng.randint(0, 5100) for _ in range(m))
        ]
        body = (
            f"Далее каждая пара чисел задаёт начало и окончание занятия в минутах от начала недели. "
            f"В студии проводятся только непересекающиеся занятия. Перерыв между ними должен быть "
            f"не менее {gap} мин. Найдите максимальное число занятий и наибольший возможный "
            "перерыв между предпоследним и последним занятием при таком числе занятий. "
            "Перерыв считается от окончания одного занятия до начала другого."
        )
        chosen = []
        for x, y in sorted(data, key=lambda p: p[1]):
            if not chosen or x >= chosen[-1] + gap:
                chosen.append(y)
        latest = max(x for x, y in data)
        answer = len(chosen), latest - chosen[-2]
        how = (
            f"Выбирайте допустимое занятие с наименьшим временем окончания. Так каждое окончание "
            f"будет наиболее ранним для своего номера, оставляя больше возможностей для следующего занятия. "
            f"Число занятий — {len(chosen)}. Предпоследнее можно закончить в {chosen[-2]} мин. "
            f"Для последнего самое позднее начало — {latest} мин. Искомый перерыв равен {latest} − {chosen[-2]} мин."
        )
        rows = [f"{x} {y}" for x, y in data]
    elif k == 2:
        title = "Набор вложенных рам"
        skills.append("вложение объектов")
        gap = 9 + i % 13
        data = [rng.randint(20, 3000) for _ in range(m)]
        body = (
            f"Далее записаны длины сторон квадратных рам в миллиметрах, по одной на строку. "
            f"Меньшую раму можно поместить в большую, если разность сторон не меньше {gap} мм. "
            "Из разных рам собирают одну цепочку вложений. Найдите максимальное количество рам "
            "в цепочке и наибольшую возможную сторону самой маленькой рамы такой цепочки."
        )
        selected = []
        for x in sorted(data, reverse=True):
            if not selected or x <= selected[-1] - gap:
                selected.append(x)
        answer = len(selected), selected[-1]
        fields = ("число рам", "сторона наименьшей рамы в миллиметрах")
        how = (
            f"Начните с наибольшей рамы и идите по убыванию. Следующей берите наибольшую подходящую. "
            f"Эта замена оставляет не меньше места для внутренних рам, чем любой другой выбор. "
            f"Первые три стороны — {', '.join(map(str, selected[:3]))} мм. "
            f"Последняя пара — {selected[-2]} и {selected[-1]} мм."
        )
        rows = list(map(str, data))
    elif k == 3:
        title = "Резервная группа"
        fields = (
            "номер последнего финалиста",
            "число не прошедших в финал с тем же баллом",
        )
        skills.append("ранжирование")
        seats = m // 4
        data = [
            (10001 + j, rng.randint(50, 100), rng.randint(22, 120)) for j in range(m)
        ]
        rng.shuffle(data)
        body = (
            f"Затем для каждого участника даны номер, баллы и время выполнения в минутах. "
            f"Число мест в финале — {seats}. Сначала сравнивают баллы по убыванию, "
            "при равенстве — время по возрастанию, затем номер по возрастанию. "
            "Выведите номер последнего прошедшего и число оставшихся за чертой участников, "
            "набравших столько же баллов, сколько он."
        )
        ordered = sorted(data, key=lambda row: (-row[1], row[2], row[0]))
        number, points, time = ordered[seats - 1]
        answer = number, sum(p == points for _, p, _ in ordered[seats:])
        how = (
            f"Используйте ключ `(-баллы, время, номер)`. Элемент с индексом {seats - 1} "
            f"при нумерации с нуля соответствует результату {points} за {time} мин. "
            f"Считайте участников с таким же результатом только с индекса {seats} до конца."
        )
        rows = [" ".join(map(str, row)) for row in data]
    elif k == 4:
        title = "Посетители библиотеки"
        fields = (
            "максимальное число посетителей",
            "общая длительность пиков в минутах",
        )
        skills.append("анализ событий")
        data = [
            (t, t + rng.randint(1, 105))
            for t in (rng.randint(0, 600) for _ in range(m))
        ]
        body = (
            "В каждой следующей строке указаны моменты входа и выхода одного посетителя в минутах "
            "от открытия библиотеки. Вход включён, выход исключён. Укажите максимальное число "
            "одновременно присутствующих и суммарную длительность в минутах всех периодов "
            "с таким числом посетителей."
        )
        events = Counter()
        for x, y in data:
            events[x] += 1
            events[y] -= 1
        current, stats = 0, Counter()
        times = sorted(events)
        for x, y in itertools.pairwise(times):
            current += events[x]
            stats[current] += y - x
        peak = max(stats)
        answer = peak, stats[peak]
        how = (
            f"Запишите вход как +1, выход как −1. Сверните изменения с одинаковым временем. "
            f"Между двумя соседними отметками число посетителей постоянно. Накопите длительности "
            f"по каждому уровню. Максимальный уровень {peak}. "
            f"Проверка суммы всех длительностей — {times[-1] - times[0]} мин."
        )
        rows = [f"{x} {y}" for x, y in data]
    else:
        title = "Блок мест в зале"
        fields = ("номер ряда", "номер первого места в блоке")
        skills.append("группировка записей")
        gap = 2 + i % 5
        data = rng.sample([(r, c) for r in range(1, 81) for c in range(1, 101)], m - 2)
        data += [(81, 10), (81, 11 + gap)]
        # Разные номера рядов в ответах и отсутствие специального «последнего ряда».
        factor = rng.randint(1, 79)
        data = [((r + factor - 1) % 81 + 1, c) for r, c in data]
        rng.shuffle(data)
        body = (
            f"В зале 81 ряд по 100 мест. Каждая запись — номер ряда и номер занятого места. "
            f"Нужен блок свободных мест подряд, длина которого равна {gap}. Непосредственно слева и справа "
            "от блока должны сидеть зрители в том же ряду. Укажите наибольший подходящий номер ряда "
            "и наименьший номер первого места такого блока в выбранном ряду."
        )
        places = defaultdict(list)
        for r, c in data:
            places[r].append(c)
        good = []
        for row, cols in places.items():
            cols.sort()
            good += [
                (row, x + 1) for x, y in itertools.pairwise(cols) if y - x == gap + 1
            ]
        answer = max(good, key=lambda p: (p[0], -p[1]))
        how = (
            f"Сгруппируйте занятые места по рядам и отсортируйте внутри каждой группы. "
            f"Соседние занятые номера должны отличаться на {gap + 1}. Найдено блоков — {len(good)}. "
            f"В выбранном ряду лучший блок ограничен занятыми местами {answer[1] - 1} и {answer[1] + gap}."
        )
        rows = [f"{r} {c}" for r, c in data]
    return _task(
        title,
        skills,
        3,
        prefix + body,
        how,
        answer,
        {"data.txt": ("\n".join([header] + rows) + "\n").encode()},
        fields=fields,
    )


def _cluster(i, rng):
    k = (i - 1) % 6
    count = 3 + (i // 6) % 3
    skills = ["кластеризация", "поиск центра"]
    sizes = [103 + 2 * j + 2 * i for j in range(count)]
    rows = []
    if k in (3, 4):
        skills.append("производный признак")
        centers = []
        for j, num in enumerate(sizes):
            if k == 3:
                # Скорость чётная. В качестве энергии берём целое число джоулей.
                lo = 60000 + 140000 * j + i
                pairs = [
                    (m, v)
                    for v in range(20, 112, 2)
                    for m in range(
                        (2 * lo + v * v - 1) // (v * v),
                        (2 * (lo + 48000)) // (v * v) + 1,
                    )
                ]
                group = rng.sample(pairs, num)
                values = sorted(m * v * v // 2 for m, v in group)
            else:
                lo = 2000 + 5000 * j + i
                group = [
                    (s * t, t)
                    for s, t in zip(
                        rng.sample(range(lo, lo + 1800), num),
                        rng.choices(range(5, 61), k=num),
                    )
                ]
                values = sorted(dist // t for dist, t in group)
            centers.append(values[num // 2])
            rows.extend(group)
        if k == 3:
            title = "Кластеры по энергии"
            spec = (
                "В строке даны масса m в килограммах и скорость v в метрах в секунду. "
                "Признак наблюдения — кинетическая энергия E = mv²/2 в джоулях."
            )
            bound = 50000
        else:
            title = "Кластеры по скорости"
            spec = (
                "В строке даны длина пути L в метрах и время t в секундах. "
                "Признак наблюдения — скорость L/t в метрах в секунду."
            )
            bound = 2000
        body = (
            f"{spec} Кластеров по значению признака — {count}. "
            f"Две записи относятся к одному кластеру тогда и только тогда, когда модуль разности "
            f"их признаков не превышает {bound}. В каждом кластере нечётное число записей. "
            "Центр — наблюдаемое значение признака с наименьшей суммой абсолютных отклонений "
            "от всех значений своей группы. Каждая строка имеет вес 1. "
            "Найдите наименьший и наибольший из центров. Все признаки целые."
        )
        answer = min(centers), max(centers)
        fields = ("наименьший центр", "наибольший центр")
        how = (
            f"Сначала вычислите один числовой признак по каждой строке. Отсортируйте значения, "
            f"разрежьте последовательность при скачках больше {bound}. "
            "Сумма модулей отклонений минимальна в медиане. При нечётном размере берём элемент "
            "с индексом n // 2, считая с нуля. Центры — "
            + ", ".join(map(str, centers))
            + "."
        )
    else:
        skills.append("расстояние между точками")
        manhattan = k == 1
        bound = 110 if manhattan else 80
        distance = (
            "манхэттенское |x₁−x₂| + |y₁−y₂|"
            if manhattan
            else "евклидово √((x₁−x₂)² + (y₁−y₂)²)"
        )
        centers, radii = [], []
        for j, num in enumerate(sizes):
            x0, y0 = 110 + 205 * j + rng.randrange(30), rng.randrange(80, 850)
            offsets = rng.sample(range(51 * 51), num)
            group = [(x0 + p % 51 - 25, y0 + p // 51 - 25) for p in offsets]
            rows.extend(group)

            def cost(p, group=group):
                x, y = p
                if manhattan:
                    return sum(abs(x - a) + abs(y - b) for a, b in group), x, y
                return sum(hypot(x - a, y - b) for a, b in group), x, y

            center = min(group, key=cost)
            centers.append(center)
            radii.append(
                max((x - center[0]) ** 2 + (y - center[1]) ** 2 for x, y in group)
            )
        body = (
            f"Каждая строка задаёт координаты x и y одной точки. Расстояние между точками — {distance}. "
            f"Две точки принадлежат одному кластеру тогда и только тогда, когда расстояние между ними "
            f"не больше {bound}. Кластеров {count}. Центром кластера считается одна из его точек, "
            "для которой сумма расстояний до всех точек этого кластера наименьшая. "
            "При равенстве выбирайте меньший x, затем меньший y. До получения ответа ничего не округляйте. "
        )
        how = (
            f"Выберите ещё не распределённую точку и соберите все точки на расстоянии не больше {bound} "
            "от неё. Повторите для остатка. В каждой группе переберите все точки и сравните суммы расстояний. "
            "В порядке возрастания размера групп получены центры "
            + ", ".join(map(str, centers))
            + ". "
        )
        if k in (0, 1):
            title = "Городские кварталы" if manhattan else "Координаты станций"
            body += (
                "Вычислите среднее по x и среднее по y всех центров, давая центрам одинаковый вес. "
                "Умножьте каждое среднее на 100 и отбросьте дробную часть. Укажите результаты в порядке x, y."
            )
            answer = tuple(sum(axis) * 100 // count for axis in zip(*centers))
            fields = (
                "целая часть среднего по x после умножения на 100",
                "целая часть среднего по y после умножения на 100",
            )
            how += f"Сначала умножьте сумму координат на 100, затем выполните целочисленное деление на {count}."
        elif k == 2:
            title = "Разные размеры кластеров"
            body += (
                "Найдите кластер с наибольшим числом точек. Запишите координаты x и y его центра. "
                "Размеры всех кластеров попарно различны."
            )
            answer = centers[-1]
            fields = ("координата x центра", "координата y центра")
            how += f"Выбираем центр группы, размер которой равен {sizes[-1]}."
        else:
            title = "Радиусы облаков точек"
            body += (
                "Радиус равен расстоянию от центра до самой далёкой точки его кластера. "
                "Запишите сначала квадрат наименьшего радиуса, затем квадрат наибольшего радиуса."
            )
            answer = min(radii), max(radii)
            fields = ("квадрат наименьшего радиуса", "квадрат наибольшего радиуса")
            how += f"Максимальные квадраты расстояний внутри кластеров — {', '.join(map(str, radii))}."
    rng.shuffle(rows)
    statement = f"Файл `points.txt` содержит наблюдения. Их число равно {len(rows)}. Формат файла — два целых числа в строке без заголовка. "
    data = "".join(f"{x} {y}\n" for x, y in rows).encode()
    return _task(
        title,
        skills,
        3,
        statement + body,
        how,
        answer,
        {"points.txt": data},
        fields=fields,
    )


def generate(n: int, i: int) -> dict:
    """Номер варианта и номер задания определяют все данные, включая файлы."""
    if (
        type(n) is not int
        or type(i) is not int
        or not (15 <= n <= 27 and 1 <= i <= 100)
    ):
        raise ValueError("Ожидается номер ЕГЭ от 15 до 27 и вариант от 1 до 100")
    if n in (19, 20, 21):
        return _game(n, i)
    return {
        15: _logic,
        16: _recursive,
        17: _sequence,
        18: _robot,
        22: _schedule,
        23: _programs,
        24: _text,
        25: _numbers,
        26: _organize,
        27: _cluster,
    }[n](i, Random(n * 1000 + i))
