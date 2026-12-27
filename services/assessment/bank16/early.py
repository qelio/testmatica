"""Авторские задачи ЕГЭ по информатике №1–14. Для каждого номера доступно 100 вариантов."""

import re
from collections import Counter
from functools import lru_cache
from io import BytesIO
from ipaddress import IPv4Address, IPv4Network
from itertools import chain, permutations, product
from math import comb
from pathlib import Path
from random import Random
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def _task(title, family, skills, text, value, solution, level=1, files=None):
    assert 0 < len(family) <= 30 and 1 <= len(skills) <= 4
    return {
        "title": title,
        "family": family,
        "skills": skills,
        "type": "short",
        "difficulty": level,
        "statement": text.strip(),
        "answers": [{"mode": "exact", "value": str(value)}],
        "explanation": solution.strip() + f"\n\n**Ответ:** `{value}`.",
        "files": files or {},
    }


def _table(header, rows):
    def line(values):
        return "| " + " | ".join(map(str, values)) + " |"

    return "\n".join([line(header), line(["---"] * len(header)), *map(line, rows)])


def _ceil(n, d):
    return (n + d - 1) // d


def _qty(n, one, few, many):
    last = n % 10
    noun = (
        many
        if 11 <= n % 100 <= 14
        else one
        if last == 1
        else few
        if 2 <= last <= 4
        else many
    )
    return f"{n} {noun}"


def _bits(n):
    return _qty(n, "бит", "бита", "бит")


def _bytes(n):
    return _qty(n, "байт", "байта", "байт")


def _base(value, radix):
    digits = ""
    while value:
        value, rem = divmod(value, radix)
        digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[rem] + digits
    return digits or "0"


def _office(document):
    # Стандартные библиотеки проставляют время создания архива. Повторный запуск
    # должен давать те же байты у вложений, в том числе при проверке контрольных сумм.
    raw, result = BytesIO(), BytesIO()
    document.save(raw)
    with ZipFile(raw) as src, ZipFile(result, "w") as dst:
        for name in sorted(src.namelist()):
            data = src.read(name)
            if name == "docProps/core.xml":
                data = re.sub(
                    rb"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z",
                    b"2026-01-01T00:00:00Z",
                    data,
                )
            dst.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    return result.getvalue()


def _xlsx(sheets):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    book = Workbook()
    book.remove(book.active)
    book.properties.creator = "ТестМатика"
    for name, headings, widths, rows in sheets:
        sheet = book.create_sheet(name)
        for index, width in enumerate(widths, 1):
            sheet.column_dimensions[get_column_letter(index)].width = width
        if headings:
            sheet.append(headings)
            for cell in sheet[1]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="18593E")
            sheet.freeze_panes = "A2"
        for row in rows:
            sheet.append(row)
        if headings:
            sheet.auto_filter.ref = sheet.dimensions
    return _office(book)


@lru_cache(maxsize=1)
def _graph_font():
    from PIL import ImageFont

    for path in [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    ]:
        if Path(path).exists():
            return ImageFont.truetype(path, 98)
    raise RuntimeError(
        "Для схем №1 нужен шрифт Arial, DejaVu Sans или Liberation Sans (Bold)"
    )


def _diagram(names, points, edges):
    from PIL import Image, ImageDraw

    image = Image.new("RGB", (2000, 880), "white")
    pen = ImageDraw.Draw(image)
    points = [(2 * x, 2 * y) for x, y in points]
    for x, y in sorted(edges):
        pen.line((points[x], points[y]), fill="#485C60", width=13)
    font = _graph_font()
    for (x, y), letter in zip(points, names):
        pen.ellipse(
            (x - 89, y - 89, x + 89, y + 89),
            fill="#E8F7EF",
            outline="#136B4A",
            width=10,
        )
        left, top, right, bottom = font.getbbox(letter)
        pen.text(
            (x - (left + right) // 2, y - (top + bottom) // 2),
            letter,
            font=font,
            fill="#143832",
        )
    data = BytesIO()
    image.resize((1000, 440), Image.Resampling.LANCZOS).save(data, "PNG")
    return data.getvalue()


def _graph(r, i):
    mode = (i - 1) % 4
    names = "АБВГДЕК"
    nodes = range(len(names))
    # Сетка допустимых рёбер исключает пересечения. Перестановка вершин
    # не зависит от порядка в таблице и не даёт подсказки по номеру варианта.
    grid = [
        (80, 220),
        (280, 75),
        (280, 365),
        (500, 220),
        (720, 75),
        (720, 365),
        (920, 220),
    ]
    allowed = [
        (0, 1),
        (0, 2),
        (1, 2),
        (1, 3),
        (2, 3),
        (1, 4),
        (2, 5),
        (3, 4),
        (3, 5),
        (4, 5),
        (4, 6),
        (5, 6),
    ]
    perm = r.sample(nodes, len(nodes))
    points = [
        (grid[k][0] + r.randint(-16, 16), grid[k][1] + r.randint(-14, 14)) for k in perm
    ]
    pairs = [tuple(sorted((perm.index(x), perm.index(y)))) for x, y in allowed]
    for _ in range(500):
        edges = set(r.sample(pairs, r.randint(8, 10)))
        seen = {0}
        for _step in nodes:
            seen.update(u for p in edges if seen.intersection(p) for u in p)
        if len(seen) != len(names):
            continue
        degree = [sum(x in e for e in edges) for x in nodes]
        mappings = [
            p
            for p in permutations(nodes)
            if all(degree[p[x]] == degree[x] for x in nodes)
            and all(tuple(sorted((p[x], p[y]))) in edges for x, y in edges)
        ]
        if len(mappings) == 1:
            break
    else:
        raise AssertionError("Не удалось построить несимметричный граф")
    order = r.sample(nodes, len(nodes))
    label = {node: order.index(node) + 1 for node in nodes}
    matrix = [["—"] * len(nodes) for _ in nodes]
    for (x, y), weight in zip(sorted(edges), r.sample(range(3, 70), len(edges))):
        a, b = label[x] - 1, label[y] - 1
        matrix[a][b] = matrix[b][a] = weight
    roads = ", ".join(names[a] + names[b] for a, b in sorted(edges))
    table = _table(
        ["Пункт", *range(1, 8)], [[j + 1, *line] for j, line in enumerate(matrix)]
    )
    scenario = r.choice(
        ["туристской тропы", "районной сети", "лесного заказника", "транспортной схемы"]
    )
    text = (
        f"На карте {scenario} отмечены семь пунктов. Все прямые двусторонние дороги перечислены парами "
        f"букв: **{roads}**.\n\nВ таблице те же пункты пронумерованы в другом порядке. "
        f"Число означает длину прямой дороги в километрах, прочерк — её отсутствие.\n\n{table}\n\n"
    )
    x, y = r.choice(sorted(edges))
    z = (
        r.choice([u for u in nodes if u != x and tuple(sorted((u, y))) in edges])
        if degree[y] > 1
        else None
    )
    if z is None:
        x, y = y, x
        z = r.choice([u for u in nodes if u != x and tuple(sorted((u, y))) in edges])
    p, q, s = label[x], label[y], label[z]
    a, b = matrix[p - 1][q - 1], matrix[q - 1][s - 1]
    mapping = ", ".join(f"{names[u]} → {label[u]}" for u in nodes)
    proof = (
        f"Подсчитаем степени вершин в порядке `{names}`: {', '.join(map(str, degree))}. "
        "В таблице считаем числовые ячейки каждой строки без заголовка. При совпадении степеней проверим "
        "степени соседей и сохранение каждой дороги. Остаётся единственное соответствие: "
        + mapping
        + ". "
    )
    route = f"{names[x]}–{names[y]}–{names[z]}"
    if mode == 0:
        family, value = "Длина дороги", a
        text += f"Какова длина прямой дороги {names[x]}–{names[y]} в километрах?"
        proof += f"На пересечении строки {p} и столбца {q} стоит {a}."
    elif mode == 1:
        family, value = "Сумма длин", a + b
        text += (
            f"Найдите длину маршрута {route} в километрах по двум указанным дорогам."
        )
        proof += f"Для пути {p}–{q}–{s} получаем {a} + {b} = {value} км."
    elif mode == 2:
        family, value = "Номера вершин", "".join(map(str, sorted((p, s))))
        text += f"Выпишите номера пунктов {names[x]} и {names[z]} в порядке возрастания. Запишите обе цифры подряд без пробелов и разделителей."
        proof += f"Искомые номера {p} и {s}. Меньший ставим первым."
    else:
        family, value = "Сравнение дорог", abs(a - b)
        text += f"На сколько километров различаются длины двух дорог маршрута {route}?"
        proof += f"Для пути {p}–{q}–{s} модуль разности равен |{a} − {b}| = {value} км."
    if mode != 2:
        text += " Запишите только число без единиц измерения."
    return _task(
        f"Карта дорог · {family}",
        family,
        ["сопоставление графа и таблицы"],
        text,
        value,
        proof,
        [1, 2, 2, 3][mode],
        {f"roads-{i:03}.png": _diagram(names, points, edges)},
    )


_LOGIC = (
    ("((a ∧ ¬b) ∨ (b ≡ c)) ∨ d", lambda a, b, c, d: (a and not b) or (b == c) or d),
    ("(a → b) ∧ (b → c) ∧ (c → d)", lambda a, b, c, d: a <= b <= c <= d),
    ("((a ∧ b) → c) ≡ (a ∨ d)", lambda a, b, c, d: ((a and b) <= c) == (a or d)),
    ("((a → b) ≡ (c ∨ d)) ∧ ¬c", lambda a, b, c, d: ((a <= b) == (c or d)) and not c),
    ("(a ∨ (b → c)) ≡ (¬a ∧ d)", lambda a, b, c, d: (a or (b <= c)) == ((not a) and d)),
    ("(a → b) ≡ (c ∧ (d → a))", lambda a, b, c, d: (a <= b) == (c and (d <= a))),
    ("((a ≡ b) ∨ c) ∧ (d → a)", lambda a, b, c, d: ((a == b) or c) and (d <= a)),
    ("((a ∧ b) ∨ (b ≡ c)) → d", lambda a, b, c, d: ((a and b) or (b == c)) <= d),
    ("((a ∨ b) ∧ (b → c)) ≡ d", lambda a, b, c, d: ((a or b) and (b <= c)) == d),
)


def _column_orders():
    # Каждый из 24 порядков встречается 4–5 раз. Перемешивание не привязано
    # к номеру подтипа, поэтому вид условия не задаёт ответ.
    r = Random(2602)
    orders = list(permutations(range(4)))
    batch = orders * 4 + r.sample(orders, 4)
    r.shuffle(batch)
    return tuple(batch)


_ORDERS = _column_orders()


def _logic(r, i):
    mode = (i - 1) % 3
    vals = list(product((0, 1), repeat=4))
    indices = range(4)
    name = "xyzw"
    mask = r.sample(indices, 4)
    pattern, f = _LOGIC[((i - 1) // 3 + 2 * mode) % len(_LOGIC)]
    formula = pattern.translate(str.maketrans("abcd", "".join(name[j] for j in mask)))
    order = _ORDERS[i - 1]
    # Каждая перестановка задаёт свою функцию на показанных столбцах.
    tables = {
        p: [(*bits, int(f(*(bits[p.index(k)] for k in mask)))) for bits in vals]
        for p in permutations(indices)
    }
    rows = [list(row) for row in tables[order] if mode == 2 or row[4] == mode]
    r.shuffle(rows)

    def valid(truth):
        options = [
            [
                j
                for j, full in enumerate(truth)
                if all(a is None or a == b for a, b in zip(row, full))
            ]
            for row in rows
        ]
        if not all(options):
            return False
        options.sort(key=len)

        def match(index, used):
            return index == len(options) or any(
                j not in used and match(index + 1, used | {j}) for j in options[index]
            )

        return match(0, set())

    def unique():
        return not any(valid(table) for p, table in tables.items() if p != order)

    for idx in range(len(rows) - 1, -1, -1):
        if len(rows) <= 4:
            break
        row = rows.pop(idx)
        if not unique() or (mode == 2 and len({x[4] for x in rows}) < 2):
            rows.insert(idx, row)
    filled = [line[:] for line in rows]
    blanks = 0
    cells = list(product(range(len(rows)), indices))
    r.shuffle(cells)
    for a, b in cells:
        if blanks >= mode + 2:
            break
        old, rows[a][b] = rows[a][b], None
        if unique():
            blanks += 1
        else:
            rows[a][b] = old
    assert unique()
    answer = "".join(name[k] for k in order)
    visible = _table(
        ["I", "II", "III", "IV", "F"],
        [["?" if v is None else v for v in row] for row in rows],
    )
    family = ("Строки с нулём", "Строки с единицей", "Разные значения функции")[mode]
    text = (
        f"Для логической функции **F = {formula}** сохранилась часть таблицы истинности. "
        "Строки соответствуют разным наборам переменных. Знак `?` означает пропуск. "
        "Здесь ¬ — отрицание, ∧ — «и», ∨ — «или», → — импликация, ≡ — равносильность.\n\n"
        f"{visible}\n\nОпределите, каким переменным соответствуют столбцы I–IV. "
        "В ответе запишите четыре строчные латинские буквы в порядке столбцов слева направо, без пробелов и разделителей."
    )
    proof = (
        "Проверим все 24 порядка столбцов. Для каждого получим 16 строк полной таблицы. "
        "Каждой показанной строке нужно сопоставить свою строку полной таблицы с тем же F "
        "и всеми известными битами. Один набор дважды использовать нельзя. "
        "Единственный допустимый порядок и пример заполнения:\n\n"
        + _table([*answer, "F"], filled)
    )
    return _task(
        "Переменные в таблице истинности",
        family,
        ["порядок переменных", "таблица истинности", "логическое выражение"],
        text,
        answer,
        proof,
        mode + 1,
    )


def _trade(r, i):
    mode = (i - 1) % 5
    districts = ["Северный", "Центральный", "Речной", "Южный"]
    products = {
        "Бумага": ["Альбом", "Блокнот", "Тетрадь", "Ежедневник"],
        "Письмо": ["Карандаш", "Линер", "Ручка", "Маркер"],
        "Черчение": ["Циркуль", "Линейка", "Транспортир", "Угольник"],
        "Творчество": ["Пластилин", "Гуашь", "Кисть", "Палитра"],
    }
    groups = list(products)
    shops = [
        (j, districts[s % 4], f"Филиал {s + 1}")
        for s, j in enumerate(r.sample(range(101, 190), 20))
    ]
    goods = [
        (j, groups[s // 4], v, r.randint(22, 370))
        for s, (j, v) in enumerate(
            zip(r.sample(range(500, 880), 16), chain.from_iterable(products.values()))
        )
    ]
    district, group = r.choice(districts), r.choice(groups)
    shop_keys = [s for s, d, _ in shops if d == district]
    prices = {g: cost for g, cat, _, cost in goods if cat == group}
    start = r.randint(1, 13)
    end = start + 8 + (i // 5) % 9
    transactions = [
        (
            r.randint(1, 30),
            r.choice(shops)[0],
            r.choice(goods)[0],
            r.choice(["Продажа", "Продажа", "Поставка"]),
            r.randint(1, 32),
        )
        for _ in range(640 + i)
    ]
    transactions.sort()
    matched = [
        (op, count, prices[g])
        for day, s, g, op, count in transactions
        if start <= day <= end and s in shop_keys and g in prices
    ]
    sales = [(k, price) for op, k, price in matched if op == "Продажа"]
    sold = sum(k for k, _ in sales)
    income = sum(k for op, k, _ in matched if op == "Поставка")
    assert sold and income
    questions = [
        (
            "Продано единиц",
            "Сколько единиц товара продали?",
            sold,
            "Сложим количества по продажам.",
        ),
        (
            "Выручка",
            "Какова выручка от продаж в рублях?",
            sum(k * p for k, p in sales),
            "Для каждой продажи умножим количество на цену единицы, затем сложим произведения.",
        ),
        (
            "Изменение запаса",
            "Как изменился остаток в штуках? Из числа поставленных единиц вычтите число проданных.",
            income - sold,
            f"Объём поставок {income}, продано {sold}. Разность равна {income} − {sold}.",
        ),
        (
            "Объём поставок",
            "Сколько единиц товара поступило по поставкам?",
            income,
            "Сложим количества только по поставкам.",
        ),
        (
            "Число продаж",
            "Сколько строк с продажами удовлетворяет условиям?",
            len(sales),
            "Считаем строки продаж, количество единиц внутри строки не влияет на результат.",
        ),
    ]
    family, question, answer, reason = questions[mode]
    text = (
        f"Сеть канцелярских магазинов выгрузила данные за июнь. Всего операций — {len(transactions)}. В приложенной книге "
        "листы «Филиалы» и «Товары» связаны с листом «Операции» по коду филиала и коду товара. "
        "Одна строка — одна операция, цена указана за штуку и в течение месяца не менялась.\n\n"
        f"Отберите район **{district}**, группу **{group}**, дни **с {start} по {end} июня включительно**. "
        f"{question} В ответе запишите только целое число без единиц измерения."
    )
    if mode == 2:
        text += " Если остаток уменьшился, поставьте перед числом минус без пробела. Знак плюс не пишите."
    proof = (
        f"Подходящие коды филиалов: {', '.join(map(str, shop_keys))}. Коды товаров: "
        f"{', '.join(map(str, prices))}. После отбора по двум справочникам и датам получаем "
        f"{_qty(len(matched), 'строку', 'строки', 'строк')}, из них продаж — {len(sales)}. {reason}"
    )
    data = _xlsx(
        [
            ("Филиалы", ["Код филиала", "Район", "Название"], [18, 19, 18], shops),
            (
                "Товары",
                ["Код товара", "Группа", "Наименование", "Цена, руб."],
                [18, 18, 21, 17],
                goods,
            ),
            (
                "Операции",
                ["День июня", "Код филиала", "Код товара", "Операция", "Количество"],
                [16, 18, 18, 16, 18],
                transactions,
            ),
        ]
    )
    return _task(
        "Движение товаров по филиалам",
        family,
        ["связи таблиц", "фильтрация записей", "агрегация по условию"],
        text,
        answer,
        proof,
        [1, 2, 3, 1, 2][mode],
        {f"trade-{i:03}.xlsx": data},
    )


def _prefix(r, i):
    mode = (i - 1) % 4
    symbols = r.sample("АБВГДЕКЛМНОПРСТУ", 7)
    leaves = ["0", "1"]
    while len(leaves) < 7:
        leaf = r.choice([w for w in leaves if len(w) < 5])
        leaves.remove(leaf)
        leaves.extend([leaf + "0", leaf + "1"])
    r.shuffle(leaves)
    amount = 1 if mode == 0 else 2
    known = dict(zip(symbols[amount:], leaves[amount:]))
    free = sorted(set(leaves[:amount]))
    if len(free) == 2 and free[0][:-1] == free[1][:-1]:
        free = [free[0][:-1]]
    # Если два новых кода используют одну свободную ветвь, оптимально
    # разделить её сразу. При разных ветвях удлинять коды незачем.
    possible = (
        [(free[0],)]
        if amount == 1
        else [(w + "0", w + "1") for w in free] + list(permutations(free, 2))
    )
    names = symbols[:amount]
    text = (
        "Семь сигналов обозначены буквами "
        + ", ".join(symbols)
        + ". Для каждого сигнала нужен отдельный непустой двоичный код. Выполняется условие Фано: "
        "никакое кодовое слово не является началом другого. Известны коды:\n\n"
        + _table(
            ["Сигнал", *known], [["Код", *[f"`{code}`" for code in known.values()]]]
        )
        + "\n\n"
    )
    proof = (
        f"Отметим в двоичном дереве известные слова. Свободные ветви начинаются с "
        f"{', '.join(f'`{w}`' for w in free)}. "
    )
    skills = ["условие фано", "однозначность кода"]
    if mode == 0:
        family, answer = "Кратчайший код", free[0]
        text += (
            f"Найдите кратчайшее кодовое слово для {names[0]}. Запишите нули и единицы подряд без пробелов, "
            "сохранив все начальные нули, если они есть."
        )
        proof += "Достаточно взять саму вершину свободной ветви. Все её предки уже ведут к занятым кодам."
    else:
        proof += (
            "Можно занять две разные свободные ветви или разделить одну ветвь на двух потомков. "
            "Спуск ниже этих вершин не уменьшит длину. "
        )
        if mode == 1:
            family = "Длина кодовой таблицы"
            phrase = "".join(symbols)
            text += (
                f"Добавьте коды для {names[0]} и {names[1]}. Найдите минимальную **сумму длин "
                "всех семи кодовых слов** в битах."
            )
        elif mode == 2:
            family = "Минимум для сообщения"
            seq = r.choices(symbols, k=10) + [names[0]] * 3 + names[1:]
            r.shuffle(seq)
            phrase = "".join(seq)
            text += (
                f"Назначьте коды оставшимся сигналам и найдите наименьшее число бит для передачи "
                f"последовательности **{phrase}**. Разделители не передаются."
            )
        else:
            family = "Бюджет на передачу"
            phrase = (
                names[0] * r.randint(2, 5)
                + "".join(r.sample(symbols, 7))
                + names[1] * r.randint(1, 4)
            )
            budget = r.randint(850, 3300)
            text += (
                f"Назначьте коды оставшимся сигналам один раз. Сколько полных блоков **{phrase}** "
                f"удастся передать в лучшем случае, если лимит на сеанс равен {_bits(budget)}? Разделителей нет."
            )
        text += " В ответе запишите только целое число."
        priced = []
        for words in possible:
            mapping = {**known, **dict(zip(names, words))}
            priced.append((sum(len(mapping[s]) for s in phrase), words))
        cost, words = min(priced)
        answer = cost if mode != 3 else budget // cost
        mapping = {**known, **dict(zip(names, words))}
        terms = " + ".join(
            f"{count}·{len(mapping[s])}" for s, count in Counter(phrase).items()
        )
        proof += (
            f"Минимум достигается при {names[0]} → `{words[0]}`, {names[1]} → `{words[1]}`. "
            f"Считаем по частотам сигналов в порядке появления: {terms} = {_bits(cost)}."
        )
        if mode == 3:
            proof += f" Целая часть от деления {budget} на {cost} равна {answer}."
    return _task(
        "Двоичный код для семи сигналов",
        family,
        skills,
        text,
        answer,
        proof,
        [1, 2, 3, 3][mode],
    )


def _automaton(r, i):
    mode = (i - 1) % 5
    k = (i - 1) // 5
    start = r.randint(12, 72)
    stop = 220 + 13 * k
    radix = 3 if mode == 2 else 2
    rule, code, family, skills = [
        (
            (
                "Дважды выполните операцию: допишите справа остаток от деления числа единиц в текущей записи "
                "на 2. Во второй раз учитывайте уже дописанный бит."
            ),
            'for _ in range(2):\n    s += str(s.count("1") % 2)',
            "Биты чётности",
            ["приписывание разрядов", "бит чётности"],
        ),
        (
            "Если N чётно, допишите к записи справа первые два её бита, иначе — последние три бита.",
            "s += s[:2] if n % 2 == 0 else s[-3:]",
            "Копирование разрядов",
            ["приписывание разрядов", "позиции разрядов"],
        ),
        (
            (
                "Если N делится на 3, допишите справа две последние цифры записи. Иначе допишите справа "
                "троичную запись удвоенного остатка от деления N на 3 без начальных нулей."
            ),
            's += s[-2:] if n % 3 == 0 else ("2" if n % 3 == 1 else "11")',
            "Троичный остаток",
            ["приписывание разрядов"],
        ),
        (
            (
                "Замените все биты, кроме первого слева, на противоположные. Затем допишите справа "
                "последний бит исходной записи."
            ),
            's = "1" + "".join("1" if x == "0" else "0" for x in s[1:]) + s[-1]',
            "Инверсия разрядов",
            ["замена цифр", "приписывание разрядов"],
        ),
        (
            (
                "Удалите последний бит справа. Переверните оставшуюся запись, сохраняя все нули. "
                "Допишите справа остаток от деления N на 2."
            ),
            "s = s[:-1][::-1] + str(n % 2)",
            "Удаление и разворот",
            ["удаление разрядов", "обращение записи", "приписывание разрядов"],
        ),
    ][mode]

    def transform(n):
        s = _base(n, radix)
        if mode == 0:
            s += str(s.count("1") % 2)
            s += str(s.count("1") % 2)
        elif mode == 1:
            s += s[-3:] if n % 2 else s[:2]
        elif mode == 2:
            s += _base((n % 3) * 2, 3) if n % 3 else s[-2:]
        elif mode == 3:
            s = "1" + s[1:].translate(str.maketrans("01", "10")) + s[-1]
        else:
            s = s[:-1][::-1] + s[-1]
        return s

    values = {n: int(transform(n), radix) for n in range(start, stop + 1)}
    lo, hi = min(values.values()), max(values.values())
    threshold = r.randint(lo + 2, hi - 2)
    query = k % 4
    suitable = [
        n
        for n, result in values.items()
        if (result > threshold if query in (0, 2) else result < threshold)
    ]
    objective = ("наименьшее N", "наибольшее N", "наименьшее R", "наибольшее R")[query]
    exemplar = (min if query in (0, 2) else max)(
        suitable, key=lambda n: n if query < 2 else values[n]
    )
    answer = exemplar if query < 2 else values[exemplar]
    relation = ">" if query in (0, 2) else "<"
    text = (
        f"Автомат принимает целые числа от {start} до {stop} включительно. Для числа N он строит "
        f"{'двоичную' if radix == 2 else 'троичную'} запись без ведущих нулей.\n\n{rule}\n\n"
        f"Полученную запись читают в системе с основанием {radix}, значение обозначают R. "
        f"Найдите **{objective}**, для которого `R {relation} {threshold}`. В ответе запишите одно целое число в десятичной системе."
    )
    conversion = (
        "s = bin(n)[2:]"
        if radix == 2
        else 's, t = "", n\nwhile t:\n    s, t = str(t % 3) + s, t // 3'
    )
    loop = "\n".join("    " + line for line in (conversion + "\n" + code).splitlines())
    proof = (
        f"Проверим все допустимые входы. При N = {exemplar} запись `{_base(exemplar, radix)}` "
        f"переходит в `{transform(exemplar)}`, поэтому R = {values[exemplar]}.\n\n"
        f"```python\nanswers = []\nfor n in range({start}, {stop + 1}):\n{loop}\n"
        f"    result = int(s, {radix})\n    if result {relation} {threshold}:\n"
        f"        answers.append({'n' if query < 2 else 'result'})\n"
        f"print({'min' if query in (0, 2) else 'max'}(answers))\n```"
    )
    return _task(
        "Преобразование записи числа",
        family,
        skills,
        text,
        answer,
        proof,
        [1, 2, 3, 2, 3][mode],
    )


def _turtle(r, i):
    mode = (i - 1) % 5
    w, h = r.randint(9, 29), r.randint(8, 24)
    x, y = r.randint(1, w - 3), r.randint(1, h - 3)
    a, b = r.randint(5, 28), r.randint(5, 24)
    u, v = min(w - x, a), min(h - y, b)

    def box(width, height):
        return f"Повтори 2 [Вперёд {width} Налево 90 Вперёд {height} Налево 90]"

    code = (
        f"{box(w, h)}\nПоднять хвост\nВперёд {x} Налево 90 Вперёд {y} Направо 90\n"
        f"Опустить хвост\n{box(a, b)}"
    )
    base = ["координаты черепахи"]
    if mode in (0, 1, 2):
        delta = -1 if mode == 0 else 1
        common = (u + delta) * (v + delta)
        first, second = (w + delta) * (h + delta), (a + delta) * (b + delta)
        family = ("Внутри пересечения", "Точки с границей", "Точки объединения")[mode]
        place = (
            "строго внутри обеих фигур, без точек на их границах",
            "в обеих фигурах одновременно, включая границы",
            "хотя бы в одной из фигур, включая границы",
        )[mode]
        question = f"Сколько точек с целочисленными координатами лежит {place}?"
        op = "пересечение фигур" if mode != 2 else "объединение фигур"
        base += ["целые точки", op]
        answer = first + second - common if mode == 2 else common
        proof = (
            f"На отрезке длины L берём L {'−' if delta < 0 else '+'} 1 целочисленных координат "
            f"{'без концов' if delta < 0 else 'с концами'}. Общих точек {u + delta} × {v + delta} = {common}."
        )
        if mode == 2:
            proof += f" По отдельности получаем {first} и {second}, поэтому ответ {first} + {second} − {common}."
    else:
        family = "Площадь пересечения" if mode == 3 else "Площадь объединения"
        op = "пересечение фигур" if mode == 3 else "объединение фигур"
        base += ["площадь фигуры", op]
        question = (
            "Какова площадь "
            + ("пересечения" if mode == 3 else "объединения")
            + " двух фигур?"
        )
        answer = u * v if mode == 3 else w * h + a * b - u * v
        proof = f"Площадь пересечения равна {u} × {v} = {u * v}."
        if mode == 4:
            proof += f" Из суммы площадей {w * h} + {a * b} вычтем {u * v}."
    text = (
        "В начале Черепаха находится в точке (0, 0), смотрит вдоль положительного направления "
        "оси X, хвост опущен. При опущенном хвосте она чертит отрезки. Углы указаны в градусах. "
        "Каждый замкнутый контур задаёт одну фигуру.\n\n"
        f"```\n{code}\n```\n\n{question}"
    )
    proof = (
        f"После первого цикла Черепаха снова в начале координат и смотрит вправо. "
        f"Левый нижний и правый верхний углы первой фигуры — (0, 0) и ({w}, {h}), "
        f"второй — ({x}, {y}) и ({x + a}, {y + b}). Перекрытие имеет размеры {u} × {v}. "
        + proof
    )
    text += " В ответе запишите только целое число."
    return _task(
        "Черепаха · два контура",
        family,
        base,
        text,
        answer,
        proof,
        [1, 1, 2, 2, 3][mode],
    )


def _media(r, i):
    mode, j = (i - 1) % 5, (i - 1) // 5
    width, height, depth = 640 + 64 * j, r.randint(10, 35) * 32, r.randint(5, 16)
    frames = r.randint(4, 36)
    pixels = width * height
    raster = ["растровое изображение"]
    sound = ["кодирование звука"]
    if mode == 0:
        count = r.randint((1 << (depth - 1)) + 1, 1 << depth)
        text = (
            f"Для каталога макетов сохранили {_qty(frames, 'изображение', 'изображения', 'изображений')} размером {width} × {height} пикселей. "
            f"Число цветов в палитре — {count}. На пиксель выделяют минимальное целое число бит, "
            "одинаковое для всех цветов. Сжатия и служебных данных нет. "
            "Найдите суммарный объём в Кбайт (1 Кбайт = 1024 байта), округлив вверх до целого."
        )
        answer = _ceil(pixels * depth * frames, 8192)
        proof = (
            f"Выполняется 2^({depth - 1}) < {count} ≤ 2^{depth}, нужно {_bits(depth)} на пиксель. "
            f"Общий объём равен {pixels} · {depth} · {frames} бит. Делим на 8192 и округляем вверх."
        )
        family, skills = "Память под растр", raster
    elif mode == 1:
        budget = _ceil(pixels * frames * depth, 8192) + r.randint(1, 20)
        text = (
            f"Видеосистема хранит {_qty(frames, 'кадр', 'кадра', 'кадров')} по {width} × {height} пикселей в общей области "
            f"объёмом {budget} Кбайт (1 Кбайт = 1024 байта). Сжатия нет, служебные поля не нужны. "
            "Все пиксели кодируются одинаковым целым числом бит. Каково максимальное число цветов "
            "в палитре? В ответе запишите число цветов в десятичной системе."
        )
        bits = budget * 8192 // (pixels * frames)
        answer = 1 << bits
        proof = (
            f"Объём памяти — {_bits(budget * 8192)}, число пикселей — {pixels * frames}. Целая часть частного "
            f"равна {bits}. Палитра допускает 2^{bits} цветов."
        )
        family, skills = "Предельная палитра", raster
    elif mode == 2:
        # Объём сжатой передачи должен быть целым даже в байтах.
        percent = r.choice(
            [
                p
                for p in (15, 20, 25, 30, 40, 50)
                if (frames * pixels * depth * (100 - p)) % 800 == 0
            ]
        )
        speed = r.randint(20, 110) * 10000
        text = (
            f"Фотоловушка передаёт пакет данных. Число кадров — {frames}, размер кадра — {width} × {height} пикселей "
            f"при глубине {_bits(depth)} на пиксель. После сжатия объём пакета уменьшился на {percent}%. "
            f"Скорость передачи составляет {speed} бит/с. Заголовки не учитываются. "
            "За сколько секунд будет передан весь пакет? Округлите ответ вверх до целого."
        )
        answer = _ceil(frames * pixels * depth * (100 - percent), 100 * speed)
        proof = (
            f"Несжатый пакет содержит {_bits(frames * pixels * depth)}. Сохраняется {100 - percent}% объёма. "
            f"Длительность равна {frames * pixels * depth} · {100 - percent} / (100 · {speed}) с. Округляем вверх."
        )
        family, skills = "Передача сжатого растра", raster + ["передача данных"]
    elif mode == 3:
        seconds = 67 + j * 7
        freq = r.choice([16000, 22050, 32000, 44100, 48000])
        channels = r.choice([1, 2, 4])
        bits = r.choice([8, 16, 24, 32])
        text = (
            f"Студия записывает концерт длительностью {seconds} с без сжатия. Число каналов — {channels}, "
            f"частота дискретизации каждого — {freq} Гц, глубина кодирования — {_bits(bits)} на отсчёт. "
            "Найдите наименьшее целое число Мбайт для записи без заголовков. В 1 Мбайт содержится 2^20 байт."
        )
        answer = _ceil(seconds * freq * channels * bits, 8 << 20)
        proof = (
            f"На все каналы приходится {seconds} · {freq} · {channels} отсчётов. На каждый нужно {_bits(bits)}. "
            f"Делим {seconds * freq * channels * bits} бит на 8 · 2^20, округляя вверх."
        )
        family, skills = "Объём аудиозаписи", sound
    else:
        speed = (45 + j * 5) * 8192
        seconds, freq = r.randint(20, 80), r.choice([16000, 32000, 44100, 48000])
        bits = r.choice([16, 24, 32])
        text = (
            f"По каналу со скоростью {speed} бит/с за {seconds} с передают несжатую стереозапись. "
            f"Частота дискретизации {freq} Гц на канал, глубина {_bits(bits)} на отсчёт в каждом канале. "
            "Назовите максимальную целую длительность записи в секундах. Служебных данных нет."
        )
        answer = speed * seconds // (2 * freq * bits)
        proof = (
            f"Канал передаст не более {speed * seconds} бит. Секунда двухканальной записи занимает "
            f"2 · {freq} · {bits} = {2 * freq * bits} бит. Берём целую часть отношения."
        )
        family, skills = "Длительность звука", sound + ["передача данных"]
    if mode != 1:
        text += " В ответе запишите только число без единиц измерения."
    return _task(
        "Хранение и передача данных",
        family,
        skills,
        text,
        answer,
        proof,
        [1, 2, 2, 1, 3][mode],
    )


def _words(r, i):
    mode, j = (i - 1) % 5, (i - 1) // 5
    alphabet = "".join(sorted(r.sample("АБВГДЕКЛМНОПРСТУФШЯ", r.randint(4, 7))))
    mark = r.choice(alphabet)
    n = len(alphabet)
    length = r.randint(5, 8)
    if mode in (0, 1):
        lead = (
            f"Все слова длины {length} из букв **{', '.join(alphabet)}** выписаны "
            "в алфавитном порядке и пронумерованы начиная с 1. Буквы могут повторяться. "
        )
        number = r.randint(2, n**length - 1)
        digits = _base(number - 1, n).zfill(length)
        word = "".join(alphabet[int(d)] for d in digits)
        proof = (
            f"Сопоставим буквам по порядку цифры от 0 до {n - 1}. Слову `{word}` соответствует "
            f"запись `{digits}` по основанию {n}. В десятичной системе это {number - 1}, "
            f"а номер в списке на единицу больше, то есть {number}."
        )
        if mode == 0:
            text = lead + f"Какой порядковый номер у слова **{word}**?"
            answer, family = number, "Номер заданного слова"
        else:
            text = (
                lead
                + f"Запишите слово на позиции **{number}**. В ответе используйте заглавные русские буквы без пробелов и разделителей."
            )
            answer, family = word, "Слово по номеру"
        skills = ["лексикографическая нумерация"]
    elif mode == 2:
        count = r.randint(2, (length + 1) // 2)
        text = (
            f"Сколько слов длины {length} можно составить из набора **{', '.join(alphabet)}**, "
            f"если буква **{mark}** входит ровно {count} раза и две такие буквы не стоят рядом? "
            "Остальные буквы могут повторяться без ограничений."
        )
        choices = comb(length - count + 1, count)
        answer = choices * (n - 1) ** (length - count)
        proof = (
            f"Сначала составим последовательность из {length - count} прочих букв. Это "
            f"{n - 1}^{length - count} вариантов. Вокруг них и между ними есть {_qty(length - count + 1, 'место', 'места', 'мест')}. "
            f"Выбираем {count} из них для буквы {mark}. Число способов — {choices}. "
            f"Умножаем {choices} на {(n - 1) ** (length - count)}."
        )
        family = "Разнесённые повторы"
        skills = ["подсчёт слов", "повторения символов", "ограничения на соседей"]
    elif mode == 3:
        length = n - r.randint(0, 1)
        forbidden = r.sample(alphabet, 2)
        text = (
            f"Код состоит из {length} различных букв алфавита **{', '.join(alphabet)}**. "
            f"Первой не может быть ни **{forbidden[0]}**, ни **{forbidden[1]}**. Сколько существует кодов?"
        )
        factors = [n - 2, *range(n - 1, n - length, -1)]
        answer = 1
        for x in factors:
            answer *= x
        proof = (
            f"Для первого знака доступны {_qty(n - 2, 'вариант', 'варианта', 'вариантов')}. Для следующих позиций "
            "все ещё не использованные буквы разрешены. Получаем "
            + " · ".join(map(str, factors))
            + "."
        )
        family = "Без повторений"
        skills = ["подсчёт слов", "повторения символов"]
    else:
        radix, length = 5 + j % 4, 4 + j // 4
        count = r.randint(1, length // 2)
        text = (
            f"Сколько существует {length}-значных чисел в системе счисления с основанием {radix}, "
            f"в записи которых ровно {_qty(count, 'нуль', 'нуля', 'нулей')} и никакие два нуля не соседствуют? "
            "Другие цифры повторять можно. В ответе укажите количество в десятичной системе."
        )
        answer = comb(length - count, count) * (radix - 1) ** (length - count)
        proof = (
            f"Число ненулевых позиций равно {length - count}. На каждой выбираем одну из {radix - 1} цифр. "
            f"Вставлять нуль можно только после ненулевой цифры. Выберем {count} из {length - count} "
            f"мест. Число способов — {comb(length - count, count)}. Умножаем на {(radix - 1) ** (length - count)}."
        )
        family = "Нули между цифрами"
        skills = ["подсчёт чисел", "ограничения на соседей"]
    return _task(
        "Перебор и нумерация записей",
        family,
        skills,
        text,
        answer,
        proof,
        [1, 2, 3, 1, 3][mode],
    )


def _rows(r, i):
    mode = (i - 1) % 5
    size = 430 + i
    count = 3 if mode == 4 else 6
    factor = r.randint(3, 9)
    threshold = r.randint(35, 75)
    even = r.randint(2, 4)

    def sample():
        numbers = r.sample(range(1, 101), count)
        if count == 6:
            # В данных встречаются и близкие, но неподходящие частотные профили.
            sizes = r.choice(
                [
                    [1] * 6,
                    [1] * 6,
                    [2, 1, 1, 1, 1],
                    [2, 2, 1, 1],
                    [3, 1, 1, 1],
                    [3, 2, 1],
                    [2, 2, 2],
                ]
            )
            numbers = [x for x, m in zip(numbers, sizes) for _ in range(m)]
            r.shuffle(numbers)
        return numbers

    rows = [sample() for _ in range(size)]
    if mode == 0:
        family, skills = (
            "Одна пара и среднее",
            ["повторяющиеся значения", "среднее арифметическое"],
        )
        rule = "одно число встречается дважды, четыре других по одному разу, и повторяющееся число больше среднего арифметического четырёх одиночных"
        script = "len(pairs) == 1 and len(single) == 4 and 4 * pairs[0] > sum(single)"
    elif mode == 1:
        family, skills = (
            "Две пары и сумма",
            ["повторяющиеся значения", "сравнение сумм"],
        )
        rule = "два разных значения встречаются по два раза, ещё два значения по одному, и сумма всех четырёх повторяющихся элементов меньше суммы двух одиночных"
        script = "len(pairs) == 2 and len(single) == 2 and 2 * sum(pairs) < sum(single)"
    elif mode == 2:
        family, skills = (
            "Крайние значения",
            ["все числа различны", "минимум и максимум", "делимость"],
        )
        rule = f"все шесть чисел различны и сумма наименьшего и наибольшего кратна {factor}"
        script = f"len(single) == 6 and (min(row) + max(row)) % {factor} == 0"
    elif mode == 3:
        family, skills = "Чётность и среднее", ["чётность", "среднее арифметическое"]
        rule = f"количество чётных чисел с учётом повторений равно {even}, а среднее арифметическое всех чисел строки строго больше {threshold}"
        script = (
            f"sum(x % 2 == 0 for x in row) == {even} and sum(row) > 6 * {threshold}"
        )
    else:
        family, skills = (
            "Стороны треугольника",
            ["неравенство треугольника", "делимость"],
        )
        rule = f"числа могут быть длинами сторон невырожденного треугольника, периметр которого делится на {factor}"
        script = f"2 * max(row) < sum(row) and sum(row) % {factor} == 0"

    def accepted(line):
        counts = Counter(line)
        single = [x for x in counts if counts[x] == 1]
        pairs = [x for x in counts if counts[x] == 2]
        if mode == 0:
            return len(single) == 4 and len(pairs) == 1 and pairs[0] > sum(single) / 4
        if mode == 1:
            return len(pairs) == len(single) == 2 and 2 * sum(pairs) < sum(single)
        if mode == 2:
            return len(counts) == 6 and (min(line) + max(line)) % factor == 0
        if mode == 3:
            return sum(x % 2 for x in line) == 6 - even and sum(line) / 6 > threshold
        a, b, c = sorted(line)
        return a + b > c and (a + b + c) % factor == 0

    hits = [j for j, line in enumerate(rows, 1) if accepted(line)]
    assert 0 < len(hits) < size
    text = (
        f"В приложенной электронной таблице нет заголовка. Число строк — {size}. В каждой строке "
        f"{'шесть натуральных чисел' if count == 6 else 'три натуральных числа'} от 1 до 100.\n\nНайдите количество строк, в которых **{rule}**. "
        "Проверяйте каждую строку отдельно. В ответе укажите только количество."
    )
    prefix = (
        "    single = [x for x in row if row.count(x) == 1]\n"
        "    pairs = [x for x in set(row) if row.count(x) == 2]\n"
        if mode < 2
        else "    single = [x for x in row if row.count(x) == 1]\n"
        if mode == 2
        else ""
    )
    proof = (
        f"Пример подходящей строки — №{hits[0]}: {', '.join(map(str, rows[hits[0] - 1]))}. "
        "Данные можно скопировать в текстовый файл без заголовка, по одной строке на запись.\n\n"
        f"```python\ncount = 0\nfor line in open('rows.txt'):\n    row = list(map(int, line.split()))\n"
        f"{prefix}    if {script}:\n        count += 1\nprint(count)\n```"
    )
    data = _xlsx([("Значения", [], [12] * count, rows)])
    return _task(
        "Отбор строк электронной таблицы",
        family,
        skills,
        text,
        len(hits),
        proof,
        [2, 3, 2, 1, 2][mode],
        {f"rows-{i:03}.xlsx": data},
    )


_TERMS = (
    ("маяк", "маяка", "маяки", "радиомаяк"),
    ("мост", "моста", "мосты", "помост"),
    ("парк", "парка", "парки", "технопарк"),
    ("порт", "порта", "порты", "аэропорт"),
    ("план", "плана", "планы", "генплан"),
    ("зал", "зала", "залы", "вокзал"),
    ("канал", "канала", "каналы", "радиоканал"),
    ("рынок", "рынка", "рынки", "авторынок"),
    ("этаж", "этажа", "этажи", "полуэтаж"),
    ("экран", "экрана", "экраны", "киноэкран"),
    ("склад", "склада", "склады", "расклад"),
    ("график", "графика", "графики", "инфографика"),
    ("архив", "архива", "архивы", "фотоархив"),
    ("проект", "проекта", "проекты", "кинопроект"),
    ("вагон", "вагона", "вагоны", "электровагон"),
    ("метр", "метра", "метры", "километр"),
    ("ход", "хода", "ходы", "переход"),
    ("вид", "вида", "виды", "подвид"),
    ("поезд", "поезда", "поездами", "электропоезд"),
    ("город", "города", "городами", "пригород"),
)


def _search(r, i):
    from docx import Document
    from docx.shared import Pt

    mode, j = (i - 1) % 5, (i - 1) // 5
    word, gen, plural, extended = _TERMS[j]
    document = Document()
    document.core_properties.author = "ТестМатика"
    document.core_properties.last_modified_by = "ТестМатика"
    document.styles["Normal"].font.size = Pt(11)
    document.add_heading("Из записей редактора словаря", 0)
    sections = []
    beginnings = [
        "Утром",
        "Перед обедом",
        "После перерыва",
        "На планёрке",
        "Вечером",
        "В середине дня",
    ]
    actors = [
        "художник",
        "практикант",
        "редактор",
        "автор заметки",
        "корректор",
        "составитель указателя",
    ]
    actions = [
        "сверил с оригиналом",
        "включил в подборку",
        "занёс в список",
        "перенёс в примечания",
        "оставил без изменений",
        "пометил карандашом",
        "выделил курсивом",
        "написал на полях",
    ]
    notes = [
        "На соседней карточке написано",
        "В черновике встречается",
        "Выше стоит",
        "На обороте читается",
        "На нижней строке повторяется",
        "Рядом вписано",
        "На сгибе листа можно разобрать",
        "На другом листе осталось",
    ]
    for chapter in range(1, 5):
        if chapter != 1:
            document.add_page_break()
        document.add_heading(f"Раздел {chapter}", level=1)
        paragraphs = []
        for _ in range(r.randint(17, 24)):
            terms = [word, word, word.title(), word.upper(), gen, plural, extended]
            x, y = r.sample(terms, 2)
            line = (
                f"{r.choice(beginnings)} {r.choice(actors)} {r.choice(actions)} слово «{x}». "
                f"{r.choice(notes)} «{y}»."
            )
            paragraphs.append(line)
            document.add_paragraph(line)
        sections.append(" ".join(paragraphs))
    first, last = r.choice([(1, 2), (2, 3), (3, 4), (1, 3), (2, 4)])
    insensitive = mode not in (1, 3)
    target = word.title() if mode == 1 else word
    conditions = [
        f"отдельное слово «{word}» без учёта регистра",
        f"отдельное слово «{word.title()}» с указанным регистром букв",
        f"сочетание «{word}» только внутри более длинных слов без учёта регистра",
        f"последовательность «{word}» строчными буквами как отдельно, так и в составе других слов",
        f"любое из трёх отдельных слов «{word}», «{gen}», «{plural}» без учёта регистра",
    ]
    text = (
        f"В файле с записями редактора рассмотрите разделы с **{first} по {last} включительно**. "
        f"Сколько раз в основном тексте этих разделов встречается {conditions[mode]}? "
        "Словом считайте непрерывную последовательность русских букв. Заголовки исключите. "
        "Укажите общее число совпадений."
    )

    def amount(section):
        tokens = re.findall("[А-Яа-яЁё]+", section.lower() if insensitive else section)
        if mode in (0, 1):
            return tokens.count(target)
        if mode == 2:
            return sum(s.count(target) for s in tokens if s != target)
        if mode == 3:
            return sum(s.count(target) for s in tokens)
        return sum(s in (word, gen, plural) for s in tokens)

    hits = [amount(section) for section in sections[first - 1 : last]]
    assert min(hits) > 0
    family = (
        "Слово без регистра",
        "Слово с регистром",
        "Часть других слов",
        "Подстрока с регистром",
        "Несколько словоформ",
    )[mode]
    skills = ["границы поиска", "поиск подстроки" if mode in (2, 3) else "поиск слова"]
    if not insensitive:
        skills.append("учёт регистра")
    if mode == 4:
        skills.append("поиск словоформ")
    method = [
        "Включите поиск целых слов, отключите учёт регистра.",
        "Выберите поиск целых слов с учётом регистра и введите форму с прописной буквы.",
        "Из числа всех вхождений подстроки вычтите число совпадений целого слова. Регистр игнорируйте.",
        "Включите учёт регистра и отключите поиск только целых слов.",
        "Трижды выполните поиск целых слов с отключённым учётом регистра. Сложите результаты.",
    ][mode]
    proof = (
        method
        + " Подсчитывайте отдельно по разделам. "
        + ", ".join(f"Раздел {first + k} — {v}" for k, v in enumerate(hits))
        + ". Складываем: "
        + " + ".join(map(str, hits))
        + "."
    )
    return _task(
        "Наблюдения редактора словаря",
        family,
        skills,
        text,
        sum(hits),
        proof,
        [1, 1, 3, 2, 2][mode],
        {f"notes-{i:03}.docx": _office(document)},
    )


def _identifiers(r, i):
    mode, j = (i - 1) % 5, (i - 1) // 5
    length, count, meta = 13 + j, r.randint(12, 72) * 64, r.randint(3, 38)
    bits = r.randint(5, 11)
    alphabet = r.randint(2 ** (bits - 1) + 1, 2**bits)
    size = _ceil(length * bits, 8)
    intro = (
        "Каталог приборов хранит идентификаторы одинаковой длины. В пределах каждого алфавита знаки кодируются "
        "одинаковым и минимально возможным целым числом бит. "
    )
    header = f"Длина идентификатора — {_qty(length, 'символ', 'символа', 'символов')}, мощность алфавита — {alphabet}. "
    single = "На каждый идентификатор отводится минимальное целое число байт. "
    skills = ["кодирование идентификаторов", "объём памяти", "мощность алфавита"]
    proof = (
        f"Для одного знака нужно {bits} бит, поскольку 2^{bits - 1} < {alphabet} ≤ 2^{bits}. "
        f"Идентификатор занимает {length} · {bits} = {_bits(length * bits)}, после округления — {_bytes(size)}. "
    )
    if mode == 0:
        family = "Память на записи"
        text = (
            intro
            + header
            + single
            + f"К каждой записи добавляют {_bytes(meta)} служебных данных. "
            f"Найдите объём в байтах для {count} записей."
        )
        answer = count * (size + meta)
        proof += f"Вместе со служебным полем получаем {_bytes(size + meta)} на запись. Умножим на {count}."
    elif mode == 1:
        family = "Размер служебного поля"
        total = count * (size + meta)
        text = (
            intro
            + header
            + single
            + f"Для {count} записей выделили ровно {_bytes(total)}. "
            "Каждая запись состоит из идентификатора и служебного поля одинакового для всех записей размера. "
            "Вся память использована. Сколько байт занимает служебное поле одной записи?"
        )
        answer = meta
        proof += f"На запись приходится {total} / {count} = {_bytes(size + meta)}. Вычитаем {size}."
    elif mode == 2:
        family = "Максимальный алфавит"
        budget = size * count + r.randrange(count)
        text = (
            intro
            + f"Длина идентификатора — {_qty(length, 'символ', 'символа', 'символов')}. "
            + single
            + f"Для {count} идентификаторов есть {_bytes(budget)}. Других данных нет. "
            "Определите максимальную мощность алфавита."
        )
        k = 8 * size // length
        answer = 2**k
        proof = (
            f"Целая часть отношения {budget} к {count} даёт {_bytes(size)} на идентификатор. "
            f"Делим {size * 8} на {length} с округлением вниз. Лимит на знак — {_bits(k)}. "
            f"Максимальный алфавит содержит 2^{k} знаков."
        )
    elif mode == 3:
        family = "Длина идентификатора"
        budget = (size + meta) * count + r.randrange(count)
        text = (
            intro
            + f"Мощность алфавита — {alphabet}. "
            + single
            + f"Каждая запись дополнительно содержит {_bytes(meta)} описания. Для {count} записей "
            f"выделили {_bytes(budget)}. Какова максимальная длина идентификатора в символах?"
        )
        answer = 8 * size // bits
        proof = (
            f"На символ нужно {bits} бит. На одну запись приходится не более {size + meta} байт, "
            f"из них под идентификатор остаётся {size}. Целая часть отношения {8 * size} к {bits} даёт длину."
        )
    else:
        family = "Разные алфавиты блоков"
        extra = r.randint(3, 11)
        text = (
            intro
            + f"Первый блок содержит {_qty(length, 'знак', 'знака', 'знаков')} из алфавита мощности {alphabet}, "
            f"а второй — {_qty(extra, 'десятичную цифру', 'десятичные цифры', 'десятичных цифр')}. Кодирование для каждого блока выбирают отдельно. "
            f"Блоки записывают подряд без промежуточного выравнивания, затем весь идентификатор "
            f"округляют вверх до целого числа байт. Сколько байт необходимо для {count} идентификаторов?"
        )
        skills.append("структура записи")
        size = _ceil(length * bits + 4 * extra, 8)
        answer = count * size
        proof = (
            f"В первом блоке каждый знак занимает {bits} бит, во втором каждая цифра занимает 4 бита. "
            f"Делим сумму {length * bits} + {extra * 4} на 8, округляем вверх до целого ({size}) и умножаем на {count}."
        )
    text += " В ответе запишите только целое число без единиц измерения."
    return _task(
        "Идентификаторы приборов",
        family,
        skills,
        text,
        answer,
        proof,
        [1, 2, 3, 2, 3][mode],
    )


# Каждая строка задаёт действия на 0, 1 и пустой клетке соответственно.
_MACHINES = (
    {"A": ("0RA", "1RA", "λLB"), "B": ("1SH", "0LB", "1SH")},
    {"A": ("0RB", "1RB", "λSH"), "B": ("1RA", "0RA", "λSH")},
    {"A": ("0RA", "1RB", "λSH"), "B": ("1RA", "0RB", "λSH")},
    {"A": ("0RA", "1RB", "λSH"), "B": ("1RB", "0RA", "λSH")},
    {"A": ("1RA", "0RB", "λSH"), "B": ("0RA", "1RB", "λSH")},
)


def _run_machine(machine, source):
    tape = dict(enumerate(source))
    position, state = 0, "A"
    trace = []
    for _ in range(2 * len(source) + 4):
        symbol = tape.get(position, "λ")
        word = machine[state]["01λ".index(symbol)]
        if len(trace) < 4:
            trace.append(f"{state}({symbol}) → {word}")
        tape[position], move, state = word
        position += {"S": 0, "R": 1, "L": -1}[move]
        if state == "H":
            return "".join(
                tape[key] for key in sorted(tape) if tape[key] != "λ"
            ), ", ".join(trace)
    raise AssertionError("Превышено число шагов машины")


def _machine(r, i):
    mode, j = (i - 1) % 5, (i - 1) // 5
    machine = _MACHINES[mode]
    table = _table(
        ["Состояние", "0", "1", "λ"], [[state, *row] for state, row in machine.items()]
    )
    intro = (
        "Машина Тьюринга начинает в состоянии A над крайним левым битом непустой двоичной "
        "записи числа без ведущих нулей. Все остальные клетки за пределами записи содержат λ. "
        "Сначала машина записывает первый знак команды, затем сдвигает головку "
        "(L — влево, R — вправо, S — без сдвига) и переходит в состояние, заданное третьим знаком. "
        "Состояние H означает остановку.\n\n"
        f"{table}\n\nРезультат — все непустые клетки слева направо, включая возможные начальные нули. "
    )
    number = r.randint(32 + 40 * j, 61 + 40 * j) * 8 + (
        7 if mode == 0 else r.randrange(8)
    )
    source = f"{number:b}"
    result, trace = _run_machine(machine, source)
    skills = ["таблица переходов", "состояние головки"]
    if mode < 2:
        family = ("Перенос справа налево", "Замена через позицию")[mode]
        skills.append("результат на ленте")
        question = (
            f"Исходная запись — `{source}`. Какое число записано на ленте после остановки машины? "
            "В ответе запишите только его десятичное значение."
        )
        answer = int(result, 2)
        method = (
            "Состояние A проводит головку до правой границы. В B конечные единицы заменяются "
            "нулями до первого нуля или пустой клетки, куда записывается единица. Это прибавление единицы."
            if mode == 0
            else "На нечётных позициях работает A и сохраняет бит, на чётных B меняет его на противоположный. "
            "Нумеруем позиции с единицы слева направо."
        )
        proof = f"{method}\n\nПервые переходы: {trace}. Получается `{result}` в двоичной системе."
    elif mode < 4:
        family = ("Восстановление битов", "Обратная трассировка")[mode - 2]
        skills.append("исходная лента")
        goal = (
            "Сколько единиц было в исходной записи? В ответе укажите только их количество."
            if mode == 2
            else "Каково исходное число? Укажите его десятичное значение."
        )
        question = f"После остановки на ленте осталось `{result}`. {goal}"
        # В каждом состоянии символы, записываемые вместо 0 и 1, различны.
        recovered = ""
        state = "A"
        for bit in result:
            digit, command = next(
                (x, cmd) for x, cmd in enumerate(machine[state][:2]) if cmd[0] == bit
            )
            recovered += str(digit)
            state = command[2]
        assert recovered == source
        answer = source.count("1") if mode == 2 else number
        meaning = (
            "Состояние хранит предыдущий входной бит."
            if mode == 2
            else "Состояние хранит чётность количества уже прочитанных единиц."
        )
        proof = (
            f"{meaning} Для каждого выходного бита, начиная в A, ищем в текущей строке таблицы "
            "единственную команду, записывающую этот бит при чтении 0 или 1. Заголовок её столбца "
            "даёт исходный бит. Продолжим в состоянии из третьего знака команды. "
            f"Восстановим `{source}`. Для проверки первые переходы: {trace}."
        )
    else:
        family = "Экстремум по входам"
        skills.append("исходная лента")
        lo, hi = 800 + 109 * j, 1090 + 109 * j
        target = _run_machine(machine, f"{r.randint(lo, hi):b}")[0].count("1")
        question = (
            f"Исходное число N удовлетворяет условию `{lo} ≤ N ≤ {hi}`. После остановки количество "
            f"единиц на ленте равно {target}. Найдите наибольшее возможное N в десятичной системе."
        )
        answer = next(
            n
            for n in range(hi, lo - 1, -1)
            if _run_machine(machine, f"{n:b}")[0].count("1") == target
        )
        source = f"{answer:b}"
        result, trace = _run_machine(machine, source)
        proof = (
            f"Проверим входы по убыванию от {hi} до {lo}. В A инвертируем входной бит, в B сохраняем. "
            "После нуля переходим в A, после единицы в B.\n\n"
            f"```python\nfor n in range({hi}, {lo - 1}, -1):\n"
            "    prev = '0'\n    ones = 0\n    for bit in bin(n)[2:]:\n"
            "        ones += bit == prev\n        prev = bit\n"
            f"    if ones == {target}:\n        print(n)\n        break\n```\n\n"
            f"Первое совпадение: `{source}` → `{result}`."
        )
    return _task(
        "Машина Тьюринга · двоичная лента",
        family,
        skills,
        intro + question,
        answer,
        proof,
        [2, 1, 2, 3, 3][mode],
    )


def _network(r, i):
    mode = (i - 1) % 5
    ip = IPv4Address(f"10.{i + 30}.{r.randrange(3, 254)}.{r.randrange(4, 254)}")
    prefix = r.randint(17, 23) if mode in (0, 1, 2) else r.randint(21, 27)
    net = IPv4Network((ip, prefix), strict=False)
    head = f"В сети IPv4 адресу узла `{ip}` соответствует маска `{net.netmask}`. "
    base = ["маска подсети"]
    if mode == 0:
        family = "Адрес сети"
        base.append("адрес сети")
        text = (
            head
            + "Найдите адрес сети. В ответе укажите только третий слева байт этого адреса в десятичной системе без ведущих нулей."
        )
        num, mask = ip.packed[2], net.netmask.packed[2]
        answer = net.network_address.packed[2]
        proof = (
            f"Сопоставляем байты поразрядной конъюнкцией: `{num:08b} AND {mask:08b} = {answer:08b}`. "
            "Переводим результат в десятичную систему."
        )
    elif mode == 1:
        family = "Номер узла"
        base.append("номер узла")
        text = head + (
            "Найдите номер узла как значение младших битов за пределами префикса сети. "
            "Самому адресу сети соответствует номер 0. Ответ запишите десятичным числом."
        )
        answer = int(ip) - int(net.network_address)
        proof = (
            f"Длина префикса равна {prefix}, поэтому для узла остаётся {_bits(32 - prefix)}. "
            f"Адрес сети — `{net.network_address}`. Вычитаем его из адреса узла как 32-битное число. "
            f"В младших двух байтах разность равна ({ip.packed[2]} − {net.network_address.packed[2]}) "
            f"· 256 + {ip.packed[3]}."
        )
    elif mode == 2:
        base.append("адрес сети")
        choose_max = i % 2 == 0
        family = "Восстановление маски"
        prefixes = [
            p
            for p in range(33)
            if IPv4Network((ip, p), strict=False).network_address == net.network_address
        ]
        answer = max(prefixes) if choose_max else min(prefixes)
        text = (
            f"Известно, что адрес узла `{ip}` и адрес сети `{net.network_address}` связаны "
            "поразрядной конъюнкцией адреса узла с маской. В маске сначала идут единицы, затем нули. "
            f"Определите {'наибольшее' if choose_max else 'наименьшее'} возможное количество единиц в маске."
        )
        proof = (
            f"Для каждой длины префикса от 0 до 32 оставляем соответствующее число старших битов "
            f"адреса `{ip}`, а прочие заменяем нулями. Значение `{net.network_address}` "
            f"получается при следующих длинах: {', '.join(map(str, prefixes))}. Выбираем нужную границу."
        )
    elif mode == 3:
        family = "Кратность числа единиц"
        base += ["подсчёт адресов", "двоичная запись"]
        divisor = r.choice([3, 4, 5])
        fixed = int(net.network_address).bit_count()
        free = 32 - prefix
        ks = [k for k in range(free + 1) if (fixed + k) % divisor == 0]
        answer = sum(comb(free, k) for k in ks)
        text = (
            f"Задана сеть IPv4 `{net.network_address}` с маской `{net.netmask}`. Сколько в этой сети "
            f"адресов, в 32-битной двоичной записи которых число единиц кратно {divisor}? "
            "Учитывайте все адреса, в том числе адрес сети и широковещательный адрес."
        )
        proof = (
            f"В неизменной части {_qty(fixed, 'единица', 'единицы', 'единиц')}, свободных битов {free}. "
            f"Число единиц в свободной части может равняться {', '.join(map(str, ks))}. "
            f"Суммируем количества способов выбрать эти позиции из {free}: "
            f"{' + '.join(str(comb(free, k)) for k in ks)}."
        )
    else:
        family = "Допустимые адреса узлов"
        base += ["подсчёт адресов", "двоичная запись"]
        free = 32 - prefix
        k = r.randint(1, free - 1)
        answer = sum(comb(free, a) for a in range(1, k + 1))
        text = (
            f"Сеть IPv4 имеет адрес `{net.network_address}` и маску `{net.netmask}`. "
            f"В части адреса, отведённой узлу, допускается не более {k} единиц в двоичной записи. "
            "Сколько адресов подходит? Исключите адрес сети и широковещательный адрес."
        )
        proof = (
            f"В части узла {_bits(free)}. Нулевое число единиц даёт запрещённый адрес сети, "
            "все единицы уже исключены ограничением. Суммируем числа сочетаний "
            f"для количества единиц от 1 до {k}: {' + '.join(str(comb(free, a)) for a in range(1, k + 1))}."
        )
    return _task(
        "Адресация IPv4", family, base, text, answer, proof, [1, 1, 2, 3, 2][mode]
    )


def _arithmetic(r, i):
    mode, j = (i - 1) % 5, (i - 1) // 5
    radix = r.randint(3, 9)
    if mode in (0, 1):
        a, b = 90 + j * 7, r.randint(35, 83)
        c = r.randint(43, 320)
        expression = f"{radix**2}^{a} + {radix}^{b} − {c}"
        value = (radix**2) ** a + radix**b - c
        numeral = _base(value, radix)
        if mode == 0:
            family, skills = "Количество цифр", ["подсчёт цифр"]
            digit = r.choice([0, radix - 1])
            answer = numeral.count(str(digit))
            question = f"Сколько раз цифра {digit} встречается"
            line = f"total += (d == {digit})"
        else:
            family, skills = "Сумма цифр", ["сумма цифр"]
            answer = sum(map(int, numeral))
            question = "Чему равна сумма цифр"
            line = "total += d"
        text = (
            f"{question} в записи значения выражения `{expression}` в системе счисления с основанием "
            f"{radix}? Символ ^ обозначает возведение в степень. Запишите ответ десятичным числом."
        )
        proof = (
            f"Последовательно делим число на {radix}. Каждый остаток даёт очередную цифру, "
            f"начиная с младшей. Число цифр в записи — {len(numeral)}.\n\n"
            f"```python\nn = {radix**2}**{a} + {radix}**{b} - {c}\ntotal = 0\n"
            f"while n:\n    n, d = divmod(n, {radix})\n    {line}\nprint(total)\n```"
        )
    elif mode == 2:
        family, skills = (
            "Неизвестное основание",
            ["неизвестное основание", "перевод между системами"],
        )
        answer = 7 + j
        a, b, c, d = r.randint(1, 6), r.randint(0, 6), r.randint(1, 6), r.randint(0, 6)
        total = a * answer**2 + (b + c) * answer + d
        text = (
            f"Числа `{a}{b}0` и `{c}{d}` записаны в одной позиционной системе с неизвестным целым "
            f"основанием p. Их сумма равна {total} в десятичной системе. Найдите p. В ответе запишите основание десятичным числом."
        )
        proof = (
            f"Основание должно быть больше {max(a, b, c, d)}. По весам разрядов составим уравнение "
            f"`{a}·p² + {b + c}·p + {d} = {total}`. Левая часть строго возрастает при положительных p. "
            f"Подстановка p = {answer} даёт {a * answer**2} + {(b + c) * answer} + {d} = {total}."
        )
    else:
        family = "Общая цифра" if mode == 3 else "Две неизвестные цифры"
        skills = ["неизвестная цифра", "делимость", "перевод между системами"]
        p, q = 8 + j % 5, 13 + j // 5
        a, b = r.randint(1, 7), r.randint(1, 7)
        divisor = r.choice([7, 9, 11, 13, 17])
        # Последний разряд подбираем так, чтобы проверка всегда имела решение.
        sx, sy = r.randrange(p), r.randrange(p)
        if mode == 3:
            sy = sx
        else:
            sy = (sx + r.randrange(1, p)) % p
        while True:
            tail = (
                -(a * p**3 + sx * p**2 + b * p + sy + b * q**3 + sy * q**2 + sx * q)
                % divisor
            )
            if tail < q:
                break
            divisor -= 1
        tail_digit = _base(tail, q)
        formula = f"{a}x{b}{'x' if mode == 3 else 'y'} + {b}{'x' if mode == 3 else 'y'}x{tail_digit}"
        valid = []
        for x, y in product(range(p), repeat=2):
            if (x == y) != (mode == 3):
                continue
            result = (
                a * p**3 + x * p**2 + b * p + y + b * q**3 + y * q**2 + x * q + tail
            )
            if result % divisor == 0:
                valid.append((result, x, y))
        val, x, y = (min if mode == 3 else max)(valid)
        answer = val // divisor
        condition = (
            "Символ x во всех позициях обозначает одну и ту же неизвестную цифру."
            if mode == 3
            else "Символы x и y обозначают разные цифры. Одинаковые буквы задают одну и ту же цифру."
        )
        target = "наименьшую" if mode == 3 else "наибольшую"
        text = (
            f"В сумме `{formula}` первое число записано по основанию {p}, второе — по основанию {q}. "
            f"{condition} Прописные A, B, C, D, E, F обозначают значения от 10 до 15. "
            f"Выберите {target} возможную сумму, кратную {divisor}. "
            f"В ответе укажите частное от деления этой суммы на {divisor} в десятичной системе."
        )
        proof = (
            f"Введём для последнего разряда первого числа обозначение y, {'положив y = x' if mode == 3 else 'требуя y ≠ x'}. "
            f"Обе цифры должны быть допустимы в каждом основании, то есть лежат между 0 и {p - 1}. "
            f"Сумма по разрядам равна `{a * p**3 + b * p + b * q**3 + tail} + {p**2 + q}·x + {q**2 + 1}·y`. "
            f"Переберём пары и отберём суммы с нулевым остатком по модулю {divisor}. "
            f"Подходящих пар: {len(valid)}. Искомая граница при x = {x}, y = {y} даёт "
            f"{val}. Делим на {divisor}."
        )
    return _task(
        "Числа в позиционных системах",
        family,
        skills,
        text,
        answer,
        proof,
        [1, 1, 2, 2, 3][mode],
    )


_GENERATORS = (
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


def generate(n: int, i: int) -> dict:
    """Номер экзамена и порядковый номер варианта начинаются с единицы."""
    if type(n) is not int or type(i) is not int or not (1 <= n <= 14 and 1 <= i <= 100):
        raise ValueError("Ожидается номер ЕГЭ от 1 до 14 и вариант от 1 до 100")
    return _GENERATORS[n - 1](Random(1000 * n + i), i)
