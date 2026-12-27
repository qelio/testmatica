"""Авторские варианты ОГЭ по информатике. Генератор не обращается к сети и к базе."""

from __future__ import annotations

from collections import Counter
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
from itertools import pairwise, permutations, product
from random import Random
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def _task(title, family, skills, level, statement, explanation, answer=None, **extra):
    result = dict(
        title=title,
        family=family,
        skills=skills,
        difficulty=level,
        statement=statement,
        explanation=explanation,
        **extra,
    )
    if answer is not None:
        result.update(type="short", answers=[{"mode": "exact", "value": str(answer)}])
    return result


def _table(header, rows):
    def line(values):
        return "| " + " | ".join(str(x) for x in values) + " |"

    return "\n".join([line(header), line(["---"] * len(header)), *map(line, rows)])


def _words(text):
    return text.split()


_THEMES = {
    "Города": "Уфа Омск Томск Москва Саратов Вологда Кострома Краснодар Красноярск Новосибирск Владивосток Казань Пермь Елец Ижевск",
    "Растения": "дуб ель липа сосна клён берёза рябина бузина можжевельник лиственница кедр подорожник василёк тысячелистник",
    "Животные": "як ёж зубр лось лиса зебра оленёнок медведь росомаха дикобраз бегемот белка леопард шимпанзе носорог броненосец",
    "Спорт": "бег бокс регби хоккей футбол биатлон теннис гимнастика плавание волейбол велоспорт фехтование сноуборд гандбол",
    "Музыка": "бас альт скрипка рояль гитара гобой контрабас фортепиано виолончель труба барабан флейта аккордеон кларнет",
    "Птицы": "сыч утка чиж грач дрозд ворона снегирь воробей ласточка жаворонок трясогузка зимородок пеликан фламинго",
}


def _o1(i, r):
    subject = r.choice(list(_THEMES))
    lengths = {}
    for word in r.sample(_words(_THEMES[subject]), len(_words(_THEMES[subject]))):
        lengths[len(word)] = word
    words = r.sample(list(lengths.values()), 6)
    word = r.choice(words)
    bits = 8 if i % 2 else 16
    remove = i % 4 < 2
    unit = "бит" if i % 8 < 4 else "байт"
    sep = r.choice([", ", " — ", " / "])
    units = bits if unit == "бит" else bits // 8
    change = (len(word) + len(sep)) * units
    change_unit = unit + (
        "а" if change % 10 in (2, 3, 4) and change % 100 not in (12, 13, 14) else ""
    )
    action, sign = (
        ("удалили", "уменьшился") if remove else ("продублировали", "увеличился")
    )
    rule = (
        "запятая и пробел" if sep == ", " else f"пробел, знак «{sep.strip()}» и пробел"
    )
    return _task(
        f"{subject}. Изменение размера строки",
        f"{'Удаление' if remove else 'Повтор'} · {bits} бит",
        ["размер символа", "подсчёт символов", "объём памяти"],
        1 + (unit == "бит"),
        f"В электронном справочнике «{subject}» каждый символ, включая пробел, занимает {bits} бит. "
        f"Исходная строка выглядит так.\n\n> {sep.join(words)}\n\n"
        f"Одно слово {action}. Между соседними словами по-прежнему стоят {rule}. "
        f"В начале и в конце строки разделителей нет. Объём строки {sign} ровно на **{change} {change_unit}**. "
        f"Какое слово {action}? Запишите его без знаков препинания.",
        f"На один символ приходится {units} {'байта' if units == 2 else unit}. Число изменившихся символов равно "
        f"{change} ÷ {units} = {len(word) + len(sep)}. Один разделитель занимает {len(sep)} симв. "
        f"Значит, длина слова равна {len(word)}. Подходит только **{word}**.",
        word,
    )


_MESSAGES = _words(
    "ЗВЕЗДА ПЛАНЕТА МЕТЕОР ОРБИТА ТЕЛЕСКОП КОМЕТА СПУТНИК ГАЛАКТИКА "
    "РАДУГА ГРОЗА МОЛНИЯ СНЕГИРЬ ОБЛАКО УРАГАН РАССВЕТ ЗАКАТ "
    "МОРОЗ БЕРЁЗА СОСНА ДОЛИНА ОСТРОВ ПОЛЯНА ТАЙГА МОРЕ ДЕРЕВО "
    "ТЕТРАДЬ ШКОЛА УРОК КАРАНДАШ УЧЕНИК ЗАДАЧА КНИГА СЛОВАРЬ "
    "КАПИТАН ПАРУС КОРАБЛЬ КОМПАС СЕВЕР ЮНГА МАЯК ПРИБОЙ РАССКАЗ "
    "РАДАР БАРАБАН КОЛОКОЛ КАНИКУЛЫ ПУТЕШЕСТВИЕ РОБОТ КЛАВИША ТАБЛИЦА"
)


def _o2(i, r):
    word = r.choice(_MESSAGES)
    symbols = ("0", "1") if i % 2 else ("●", "▲")
    backward = i % 4 < 2
    letters = sorted(set(word))
    letters.extend(r.sample(sorted(set("АБВГДИКЛМНОПРСТУЯ") - set(letters)), 2))
    r.shuffle(letters)
    leaves = [""]
    while len(leaves) < len(letters):
        leaf = r.choice([s for s in leaves if len(s) <= min(map(len, leaves)) + 1])
        leaves.remove(leaf)
        leaves.extend(leaf + x for x in symbols)
    code = dict(zip(letters, [x[::-1] if backward else x for x in leaves]))
    text = "".join(code[c] for c in word)
    count = i % 5 == 0
    question = (
        "Сколько букв в сообщении? Запишите число."
        if count
        else "Запишите расшифрованное слово."
    )
    skills = ["декодирование", "однозначность кода"]
    if count:
        skills.append("длина сообщения")
    answer = len(word) if count else word
    edge = "справа налево" if backward else "слева направо"
    return _task(
        "Сигналы экспедиции",
        ("Длина" if count else "Слово") + (" с конца" if backward else " с начала"),
        skills,
        2 if backward else 1,
        "Связист передал слово без пауз между буквами. Каждой букве соответствует ровно один "
        "сигнал из таблицы.\n\n"
        + _table(letters, [[code[c] for c in letters]])
        + f"\n\nПолучена цепочка `{text}`.\n\n{question}",
        f"Удобно читать {edge}. Ни один сигнал не является "
        f"{'концом' if backward else 'началом'} другого. После разделения в исходном порядке получим "
        f"`{' '.join(code[c] for c in word)}`. Это слово **{word}**, в нём {len(word)} букв.",
        answer,
    )


def _o3(i, r):
    lo = r.randint(5, 76)
    hi = lo + r.randint(5, 17)
    m = r.randint(2, 6)
    rem = r.randrange(m)
    mode = i % 5
    cond = [
        f"НЕ (x < {lo}) И (x < {hi})",
        f"НЕ ((x ≤ {lo}) ИЛИ (x > {hi}))",
        f"НЕ (x ≥ {hi}) И НЕ (x < {lo}) И (остаток от деления x на {m} равен {rem})",
        f"НЕ ((x < {lo}) ИЛИ (x > {hi})) И НЕ (x делится на {m})",
        f"НЕ (x < {lo}) И НЕ (x > {lo})",
    ][mode]
    check = [
        lambda x: lo <= x < hi,
        lambda x: lo < x <= hi,
        lambda x: lo <= x < hi and x % m == rem,
        lambda x: lo <= x <= hi and x % m != 0,
        lambda x: x == lo,
    ][mode]
    values = [x for x in range(1, 101) if check(x)]
    if not values:
        return _o3(i, r)
    target = "единственное" if mode == 4 else "наименьшее" if i % 2 else "наибольшее"
    answer = max(values) if target == "наибольшее" else min(values)
    skills = ["отрицание", "проверка условия", "конъюнкция"]
    if "ИЛИ" in cond:
        skills.append("дизъюнкция")
    bounds = [
        f"{lo} ≤ x < {hi}",
        f"{lo} < x ≤ {hi}",
        f"{lo} ≤ x < {hi}, остаток от деления на {m} равен {rem}",
        f"{lo} ≤ x ≤ {hi}, исключая числа, кратные {m}",
        f"x ≥ {lo} и x ≤ {lo}",
    ][mode]
    return _task(
        "Границы множества решений",
        f"{target.capitalize()} значение",
        skills,
        (1, 2, 3, 3, 1)[mode],
        f"Найдите **{target}** целое число x от 1 до 100 включительно, "
        f"для которого истинно высказывание\n\n`{cond}`.\n\nВ ответе укажите только число.",
        "Замените отрицания сравнений на противоположные с учётом равенства. "
        f"Получаем ограничение {bounds}. "
        f"После проверки всех ограничений остаются значения {', '.join(map(str, values))}. "
        f"Ответ — **{answer}**.",
        answer,
    )


def _o4(i, r):
    points = "АБВГДЕЖ"[: 6 + i % 2]
    end = points[-1]
    mode = i % 3
    middle = r.choice(points[2:-1])
    while True:
        edges = {}
        for j, a in enumerate(points):
            for k, b in enumerate(points[j + 1 :], j + 1):
                if k == j + 1 or (k - j <= 4 and r.random() < 0.6):
                    edges[a, b] = edges[b, a] = r.randint(2, 18)
        routes = []

        def walk(path, length, routes=routes, edges=edges):
            if path[-1] == end:
                routes.append((length, path))
                return
            for b in points:
                if b not in path and (path[-1], b) in edges:
                    walk(path + b, length + edges[path[-1], b])

        walk("А", 0)
        valid = [
            (d, path)
            for d, path in routes
            if mode == 0 or (middle in path) == (mode == 1)
        ]
        if len(valid) >= 2 and (mode == 0 or min(valid)[0] > min(routes)[0]):
            break
    length, path = min(valid)
    restriction = [
        "",
        f" с обязательным посещением пункта {middle}",
        f" без посещения пункта {middle}",
    ][mode]
    rows = [[p, *[edges.get((p, q), "—") for q in points]] for p in points]
    parts = [edges[p, q] for p, q in pairwise(path)]
    skills = ["граф по таблице", "кратчайший путь"]
    if mode == 1:
        skills.append("маршрут через вершину")
    return _task(
        "Дороги между посёлками",
        ["Без ограничений", "Обязательный пункт", "Закрытый пункт"][mode],
        skills,
        1 if not mode else 2,
        "В таблице приведены расстояния в километрах между посёлками. Дороги двусторонние, "
        "прочерк означает отсутствие прямой дороги.\n\n"
        + _table(["Пункт", *points], rows)
        + f"\n\nНайдите длину кратчайшего пути из А в {end}{restriction}. "
        "Повторно посещать посёлок нельзя. Запишите число километров.",
        f"Переберите пути без возврата в уже посещённую вершину. Число допустимых маршрутов — "
        f"{len(valid)}. Оптимальный путь — {' → '.join(path)}. "
        f"Его длина равна {' + '.join(map(str, parts))} = **{length}** км. "
        f"Второй по длине маршрут в порядке от коротких к длинным имеет длину {sorted(valid)[1][0]} км.",
        length,
    )


def _o5(i, r):
    mode = i % 4
    down = mode in (1, 3)
    factor = r.randint(2, 4)
    program = r.choice(["12112", "21121", "11221", "22111", "12212", "21211", "12121"])
    k = r.randint(2, 13)
    start = r.randint(2, 30)

    def trace(begin, amount, cmds):
        state = [begin]
        for c in cmds:
            prior = state[-1]
            if c == "1":
                nxt = prior - amount if down else prior + amount
            elif down:
                if prior % factor:
                    return []
                nxt = prior // factor
            else:
                nxt = prior * factor
            if nxt <= 0:
                return []
            state.append(nxt)
        return state

    if down:
        for c in reversed(program):
            start = start + k if c == "1" else start * factor
    values = trace(start, k, program)
    finish = values[-1]
    unknown = mode in (0, 1)
    if unknown:
        solutions = [
            n for n in range(1, 21) if trace(start, n, program)[-1:] == [finish]
        ]
        if solutions != [k]:
            return _o5(i, r)
        ask = (
            f"Программа `{program}` превращает число {start} в число {finish}. "
            "Найдите целое значение b от 1 до 20 включительно."
        )
        answer = k
        skills = ["восстановление команды", "трассировка программы"]
        principle = (
            "Подставьте по очереди допустимые значения b. Все пять шагов и итог подходят только при b = "
            + str(k)
        )
    elif i % 8 < 4:
        sequences = [
            "".join(v)
            for v in product("12", repeat=5)
            if trace(start, k, v)[-1:] == [finish]
        ]
        if sequences != [program]:
            return _o5(i, r)
        ask = (
            f"Составьте программу ровно из пяти команд, переводящую {start} в {finish}. "
            "Запишите подряд пять номеров команд без пробелов."
        )
        answer = program
        skills = ["составление программы", "трассировка программы"]
        principle = (
            "Постройте дерево из пяти уровней, отбрасывая недопустимые состояния"
        )
    else:
        ask = f"После выполнения программы `{program}` получено {finish}. Введите исходное число."
        answer = start
        skills = ["исходное значение", "трассировка программы"]
        principle = "Прочитайте программу с конца и замените каждую операцию обратной"
    p = "b" if unknown else str(k)
    ops = (
        (f"вычти {p}", f"раздели на {factor}")
        if down
        else (f"прибавь {p}", f"умножь на {factor}")
    )
    return _task(
        "Команды вычислителя",
        skills[0].capitalize(),
        skills,
        3 if unknown else 2,
        f"Исполнитель работает с натуральными числами. Номера команд обозначают операции.\n\n"
        f"1. {ops[0]}.\n2. {ops[1]}.\n\nПосле каждого шага должно получиться целое положительное число. {ask}",
        f"{principle}. Проверка программы `{program}` даёт {' → '.join(map(str, values))}. "
        f"Ответ — **{answer}**.",
        answer,
    )


def _o6(i, r):
    # Две пары специально лежат на границе сравнения.
    x, y = r.randint(-5, 11), r.randint(-6, 12)
    pairs = [(x, y), (x, y + 1), (x - 1, y), (x + 2, y - 2)]
    while len(pairs) < 9:
        pair = r.randint(-10, 15), r.randint(-10, 15)
        if pair not in pairs:
            pairs.append(pair)
    r.shuffle(pairs)
    inclusive = bool(i % 2)
    both = i % 4 < 2
    param = i % 5 in (0, 1)
    yes = i % 7 in (1, 3, 5, 6)
    result = "YES" if yes else "NO"

    def indexes(bound):
        found = []
        for j, (s, t) in enumerate(pairs, 1):
            a = s >= bound if inclusive else s > bound
            b = t < y if inclusive else t <= y
            ok = a and b if both else a or b
            if ok == yes:
                found.append(j)
        return found

    if param:
        options = [a for a in range(-10, 16) if 1 <= len(indexes(a)) <= 8]
        if not options:
            return _o6(i, r)
        total = len(indexes(r.choice(options)))
        choices = [a for a in options if len(indexes(a)) == total]
        smallest = i % 3 != 0
        answer = min(choices) if smallest else max(choices)
        if answer in (-10, 15):
            return _o6(i, r)
        selected = indexes(answer)
        question = (
            f"Параметр a во всех запусках одинаков. Найдите его "
            f"{'наименьшее' if smallest else 'наибольшее'} целое значение от −10 до 15 включительно, "
            f"при котором строка `{result}` появляется ровно {total} {'раза' if total in (2, 3, 4) else 'раз'}."
        )
        note = f"При переборе a по условию подходят значения {', '.join(map(str, choices))}. Берём a = {answer}. "
    else:
        selected = indexes(x)
        if not 1 <= len(selected) <= 8:
            return _o6(i, r)
        answer = len(selected)
        question = f"Сколько раз программа вывела `{result}`?"
        note = ""
    expr = f"s {'>=' if inclusive else '>'} {'a' if param else x} {'and' if both else 'or'} t {'<' if inclusive else '<='} {y}"
    inputs = ", ".join(f"({a}, {b})" for a, b in pairs)
    return _task(
        "Серия запусков",
        "Поиск порога" if param else "Срабатывание ветки " + result,
        ["условный оператор", "логическое выражение", "подсчёт запусков"],
        3 if param else 1 + inclusive,
        f"Для каждого набора значений s и t выполнили фрагмент на Python.\n\n"
        f'```python\nif {expr}:\n    print("YES")\nelse:\n    print("NO")\n```\n\n'
        f"Пары (s, t) в порядке запуска\n\n{inputs}.\n\n{question} Запишите одно число.",
        f"Проверьте {'оба условия одновременно' if both else 'истинность хотя бы одного из условий'}. "
        f"{note}Если считать от единицы, строку `{result}` дают запуски "
        f"{', '.join(map(str, selected))}. Ответ — **{answer}**.",
        answer,
    )


def _ipv4(text):
    parts = text.split(".")
    return len(parts) == 4 and all(
        s.isdigit() and str(int(s)) == s and 0 <= int(s) <= 255 for s in parts
    )


def _o7(i, r):
    mode = i % 3
    if mode == 0:
        family = "Восстановление IPv4"
        skills = ["восстановление ip-адреса"]
        # Проверяем все перестановки, в том числе те, где фрагменты стыкуются внутри октета.
        while True:
            ip = ".".join(str(r.randint(1, 254)) for _ in range(4))
            k = 4 + i % 2
            cuts = [0, *sorted(r.sample(range(1, len(ip)), k - 1)), len(ip)]
            pieces = [ip[a:b] for a, b in pairwise(cuts)]
            if (
                len(set(pieces)) == k
                and sum(_ipv4("".join(p)) for p in permutations(pieces)) == 1
            ):
                break
        intro = (
            "Восстановите IPv4-адрес из фрагментов. Он состоит из четырёх десятичных чисел "
            "от 0 до 255 без ведущих нулей, разделённых тремя точками."
        )
        rule = "Отбрасываем записи с пустыми частями, с ведущими нулями или с числом больше 255"
    else:
        server = r.choice(
            _words(
                "atlas forest archive library space school spring north river lab campus"
            )
        )
        zone = r.choice(_words("test example"))
        if mode == 1:
            family = "Путь к документу"
            skills = ["сборка адреса файла"]
            folder = r.choice(_words("data files notes study photo art media"))
            filename = r.choice(_words("lake map star camp route routebook"))
            extension = r.choice(_words("pdf png txt csv"))
            proto = r.choice(["http", "https"])
            pieces = [
                proto,
                "://",
                server,
                "." + zone,
                "/" + folder,
                "/" + filename,
                "." + extension,
            ]
            intro = (
                f"На сервере `{server}.{zone}` в каталоге `{folder}` лежит файл `{filename}.{extension}`. "
                f"Соберите его адрес для доступа по протоколу {proto.upper()}."
            )
            rule = "За протоколом пишем `://`, затем домен сервера, каталог и имя файла с расширением"
        else:
            family = "Электронная почта"
            skills = ["электронная почта"]
            user = r.choice(_words("rita max oleg lida dana nikita petr marina"))
            account = r.choice(_words("math art sport club class radio geo"))
            pieces = [user, "." + account, "@", "mail.", server, "." + zone]
            intro = (
                f"У пользователя логин `{user}.{account}`, а почтовый домен — `mail.{server}.{zone}`. "
                "Соберите электронный адрес."
            )
            rule = "Слева от `@` располагаем логин, справа — почтовый домен"
    shuffled = pieces.copy()
    while shuffled == pieces:
        r.shuffle(shuffled)
    answer = "".join(str(shuffled.index(x) + 1) for x in pieces)
    return _task(
        "Адрес из фрагментов",
        family,
        skills,
        3 if mode == 0 else 1,
        f"{intro} Каждый фрагмент используйте ровно один раз.\n\n"
        + _table(range(1, len(shuffled) + 1), [[f"`{p}`" for p in shuffled]])
        + "\n\nВ ответе укажите последовательность номеров без пробелов.",
        f"{rule}. Получаем `{''.join(pieces)}`. Номера фрагментов — **{answer}**.",
        answer,
    )


def _o8(i, r):
    a, b, c = r.sample(
        _words(
            "река лёд облако ветер снег океан гора ветерок дождь солнце радуга море туман"
        ),
        3,
    )
    # Семь непересекающихся областей диаграммы Венна. Единица измерения — одна страница.
    only_a, only_b, only_c, ab, ac, bc, abc = r.sample(range(50, 900), 7)
    A, B, AB = only_a + ab + ac + abc, only_b + ab + bc + abc, ab + abc
    union = A + B - AB
    q_or, q_and = f"{a} ИЛИ {b}", f"{a} И {b}"
    mode = i % 5
    if mode == 0:
        known = [(a, A), (b, B), (q_and, AB)]
        find, answer, formula = q_or, union, f"{A} + {B} − {AB}"
    elif mode == 1:
        known = [(q_or, union), (a, A), (b, B)]
        find, answer, formula = q_and, AB, f"{A} + {B} − {union}"
    elif mode == 2:
        known = [(q_or, union), (b, B), (q_and, AB)]
        find, answer, formula = a, A, f"{union} − {B} + {AB}"
    elif mode == 3:
        known = [
            (f"{a} И {c}", ac + abc),
            (f"{b} И {c}", bc + abc),
            (f"{a} И {b} И {c}", abc),
        ]
        find = f"({a} ИЛИ {b}) И {c}"
        answer, formula = ac + bc + abc, f"{ac + abc} + {bc + abc} − {abc}"
    else:
        known = [(q_and, AB), (c, only_c + ac + bc + abc), (f"{a} И {b} И {c}", abc)]
        find = f"({a} И {b}) ИЛИ {c}"
        answer, formula = (
            AB + only_c + ac + bc,
            f"{AB} + {only_c + ac + bc + abc} − {abc}",
        )
    r.shuffle(known)
    return _task(
        "Результаты поиска",
        [
            "Объединение",
            "Пересечение",
            "Один термин",
            "Общий фильтр",
            "Вложенный запрос",
        ][mode],
        ["объединение множеств", "пересечение множеств", "включения и исключения"],
        1 + (mode >= 2) + (mode >= 3),
        "Поиск выполняли по неизменной коллекции страниц. Учитывайте только целые слова. И требует выполнения обоих условий, "
        "ИЛИ — хотя бы одного. Каждую страницу в результате учитывают один раз.\n\n"
        + _table(["Запрос", "Число страниц"], known)
        + f"\n\nСколько страниц найдёт запрос **{find}**?",
        "Число страниц в объединении равно сумме размеров двух множеств за вычетом их пересечения. "
        + ("Рассматриваем два множества внутри общего фильтра. " if mode == 3 else "")
        + f"Выражаем искомую величину и подставляем данные. {formula} = **{answer}**.",
        answer,
    )


def _o9(i, r):
    vertices = "АБВГДЕЖЗИКЛМ"[: r.randint(8, 12)]
    mode = i % 4
    mandatory = r.choice(vertices[2:-2]) if mode in (1, 3) else ""
    banned = (
        r.choice([x for x in vertices[1:-1] if x != mandatory])
        if mode in (2, 3)
        else ""
    )
    while True:
        links = {
            a: [
                b
                for distance, b in enumerate(vertices[j + 1 :], 1)
                if distance == 1 or (distance <= 5 and r.random() < 0.47)
            ]
            for j, a in enumerate(vertices)
        }

        def counts(start, exclude, links=links):
            result = dict.fromkeys(vertices, 0)
            result[start] = 1
            for source in vertices:
                for dest in links[source]:
                    if dest != exclude:
                        result[dest] += result[source]
            return result

        total = counts(vertices[0], banned)
        via = counts(mandatory, banned) if mandatory else None
        answer = (
            total[mandatory] * via[vertices[-1]] if mandatory else total[vertices[-1]]
        )
        if answer > 1 and (not mandatory or answer < total[vertices[-1]]):
            break
    restriction = (
        " Обязательно посетите пункт " + mandatory + "." if mandatory else ""
    ) + (f" Через пункт {banned} проходить нельзя." if banned else "")
    table = _table(
        ["Пункт", "Прямые выходы"], [(k, ", ".join(v)) for k, v in links.items() if v]
    )
    explanation = (
        "Начальному пункту приписываем 1. В каждую следующую вершину переносим сумму "
        "счётчиков её предшественников. "
        + (f"В {banned} оставляем 0. " if banned else "")
        + "По порядку получаем "
        + ", ".join(f"{k} — {v}" for k, v in total.items())
        + ". "
    )
    if mandatory:
        explanation += (
            f"Отдельно считаем пути от {mandatory} до {vertices[-1]} и перемножаем количества "
            f"на двух участках. {total[mandatory]} × {via[vertices[-1]]} = {answer}. "
        )
    return _task(
        "Односторонние дороги",
        ["Все пути", "Через пункт", "Исключение пункта", "Два ограничения"][mode],
        ["подсчёт путей"]
        + (["обязательная вершина"] if mandatory else [])
        + (["запрещённая вершина"] if banned else []),
        (1, 2, 2, 3)[mode],
        f"Из каждого пункта можно двигаться только по перечисленным в его строке дорогам. "
        f"Обратного движения нет.\n\n{table}\n\nСколько разных путей ведёт из А в {vertices[-1]}?"
        f"{restriction} Запишите число.",
        explanation + f"Ответ — **{answer}**.",
        answer,
    )


def _base(value, radix):
    digits = ""
    while value:
        value, digit = divmod(value, radix)
        digits = "0123456789ABCDEF"[digit] + digits
    return digits or "0"


def _o10(i, r):
    mode, radix = i % 5, r.choice([2, 8, 16])
    x, y, z = r.sample(range(37, 999), 3)
    level = 1
    if mode == 0:
        ask = f"Переведите число `{_base(x, radix)}` из системы с основанием {radix} в десятичную систему."
        answer = x
        parts = [
            f"{int(d, 16)} × {radix}^{j}" for j, d in enumerate(_base(x, radix)[::-1])
        ]
        note = "Сложите разрядные слагаемые. " + " + ".join(parts) + "."
        skills = ["перевод в десятичную систему"]
    elif mode == 1:
        ask = (
            f"Десятичное число {x} запишите в системе с основанием {radix}. "
            "Не пишите ведущие нули. Используйте заглавные латинские буквы при необходимости."
        )
        answer = _base(x, radix)
        note = f"Последовательные остатки при делении на {radix} — {', '.join(answer[::-1])}. Запишите их в обратном порядке."
        skills = ["перевод из десятичной системы"]
    elif mode == 2:
        goal = min if i % 2 else max
        ask = (
            f"Даны числа `{x:b}` в двоичной системе, `{y:o}` в восьмеричной и `{z:X}` в шестнадцатеричной. "
            f"Запишите {'наименьшее' if goal == min else 'наибольшее'} в десятичной системе."
        )
        answer = goal(x, y, z)
        note = f"Значения по порядку в десятичной системе — {x}, {y}, {z}."
        level = 2
        skills = ["сравнение чисел", "перевод в десятичную систему"]
    else:
        text = _base(x + y, radix)
        digit = r.choice(text)
        ask = f"Сумму десятичных чисел {x} и {y} записали в системе с основанием {radix}. "
        if mode == 3:
            ask += (
                f"Сколько раз в записи без ведущих нулей встречается цифра `{digit}`?"
            )
            answer = text.count(digit)
            skills = ["перевод из десятичной системы", "подсчёт цифр"]
        else:
            ask += "Чему равна сумма значений всех цифр полученной записи? Ответ дайте в десятичной системе."
            answer = sum(int(d, 16) for d in text)
            skills = ["перевод из десятичной системы", "сумма цифр"]
        level = 2
        note = (
            f"Сумма равна {x + y}. В системе с основанием {radix} получается `{text}`."
        )
    return _task(
        "Позиционная запись числа",
        ["В десятичную", "Из десятичной", "Сравнение", "Частота цифры", "Сумма цифр"][
            mode
        ],
        skills,
        level,
        ask + " В ответе укажите только результат без основания.",
        note + f" Ответ — **{answer}**.",
        answer,
    )


def _archive(entries):
    """Фиксированная дата ZIP нужна для воспроизводимости файлов и их контрольных сумм."""
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for name, value in entries:
            archive.writestr(
                ZipInfo(name, (2026, 1, 1, 0, 0, 0)), value, compress_type=ZIP_DEFLATED
            )
    return output.getvalue()


def _office(document):
    import re

    buffer = BytesIO()
    document.save(buffer)

    def clean(name, data):
        if name == "docProps/core.xml":
            data = re.sub(
                rb"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", b"2026-01-01T00:00:00Z", data
            )
        return name, data

    with ZipFile(buffer) as archive:
        return _archive(
            clean(name, archive.read(name)) for name in sorted(archive.namelist())
        )


def _document():
    from docx import Document
    from docx.shared import Cm, Pt

    doc = Document()
    doc.core_properties.author = "ТестМатика"
    doc.core_properties.last_modified_by = "ТестМатика"
    page = doc.sections[0]
    page.page_width = Cm(21)
    page.page_height = Cm(29.7)
    page.left_margin = page.right_margin = page.top_margin = page.bottom_margin = Cm(2)
    doc.styles["Normal"].font.name = "Arial"
    doc.styles["Normal"].font.size = Pt(11)
    doc.styles["Normal"].paragraph_format.space_after = Pt(6)
    return doc


_SCENES = [
    (
        "узкая тропинка",
        "За последней сосной показалась узкая тропинка. Её не было на старой схеме.",
    ),
    (
        "синяя лодка",
        "У причала дожидалась хозяина синяя лодка. Вёсла лежали на мокрых досках.",
    ),
    (
        "сизый туман",
        "Над рекой ещё держался сизый туман. За ним едва угадывался берег.",
    ),
    (
        "сухой ручей",
        "Под мостом обнаружился сухой ручей. Между камнями пробилась молодая трава.",
    ),
    (
        "лесное эхо",
        "На другом берегу кто-то свистнул, и лесное эхо ответило почти сразу.",
    ),
    ("дальний склон", "Из-за облаков вышло солнце. Первым осветился дальний склон."),
    (
        "каменная арка",
        "За поворотом нас встретила каменная арка. На её своде виднелись следы воды.",
    ),
    (
        "старый маяк",
        "На рисунке из блокнота был старый маяк. Теперь от него сохранилась только лестница.",
    ),
    (
        "медный колокол",
        "На высоком столбе висел медный колокол. Ветер раскачивал его верёвку.",
    ),
    ("песчаная коса", "Когда вода отступила, у острова показалась песчаная коса."),
    (
        "короткий ливень",
        "Нас накрыл короткий ливень. Переждали его под крышей пустого навеса.",
    ),
    (
        "зелёная крыша",
        "За деревьями мелькнула зелёная крыша. Рядом с домом сушились рыбацкие сети.",
    ),
    (
        "следы лисицы",
        "На светлом песке мы заметили следы лисицы. Цепочка тянулась к воде.",
    ),
    (
        "дощатый настил",
        "На заболоченном участке начинался дощатый настил. Доски чуть пружинили.",
    ),
    (
        "птичий хор",
        "Стоило выключить мотор, как стало слышно, насколько громок утренний птичий хор.",
    ),
    (
        "острый выступ",
        "Там, где берег образует острый выступ, течение заметно ускоряется.",
    ),
    (
        "речная галька",
        "Под ногами шуршала речная галька. На камнях виднелись тонкие белые полосы.",
    ),
    (
        "бумажный змей",
        "Над лугом плыл бумажный змей. Его длинный хвост касался верхушек берёз.",
    ),
    (
        "морской ветер",
        "К вечеру поднялся морской ветер. Ветки пригнулись почти до самой тропы.",
    ),
    ("белая цапля", "Из зарослей вышла белая цапля. Мы остановились и убрали вёсла."),
]
_PLACES = [
    "Речной порт",
    "Северный плёс",
    "Сосновая бухта",
    "Западный мыс",
    "Остров чаек",
]
_NAMES = _words(
    "Соколов Березин Артамонов Морозов Лукин Крылов Лавров Чайкин Новиков Усов Чижов Романов Беляев Зорин"
)
_BOATS = _words(
    "Искра Клевер Рассвет Шторм Ветер Бриз Фрегат Комета Гроза Восход Чайка Заря Сокол Тайфун"
)


def _o11(i, r):
    section, goal = divmod(i - 1, len(_SCENES))
    phrase = _SCENES[goal][0]
    mode = i % 3
    doc = _document()
    # Совпадение фразы в другом разделе всегда ведёт к другому ответу.
    targets = [r.sample(pool, len(_PLACES)) for pool in (_NAMES, _BOATS, range(3, 41))]
    for j, place in enumerate(_PLACES):
        if j:
            doc.add_page_break()
        doc.add_heading(place, level=1)
        doc.add_paragraph().add_run("Дневник речной экспедиции · июнь").italic = True
        subset = sorted([k for k in range(len(_SCENES)) if k != goal])
        chapters = [goal, *r.sample(subset, 7)]
        r.shuffle(chapters)
        people, boats, photos = [], [], []
        for data, pool, values in zip(
            (people, boats, photos), (_NAMES, _BOATS, range(3, 41)), targets
        ):
            data.extend(r.sample([v for v in pool if v != values[j]], 7))
            data.insert(chapters.index(goal), values[j])
        for pos, k in enumerate(chapters):
            day = 2 + 3 * pos
            p = doc.add_paragraph()
            p.add_run(f"{day} июня. ").bold = True
            p.add_run(
                f"Наблюдатель {people[pos]}. Катер «{boats[pos]}». {_SCENES[k][1]} "
            )
            p.add_run(f"Снимков сделано — {photos[pos]}.")
            if j == section and k == goal:
                answer = [people[pos], boats[pos], photos[pos]][mode]
                evidence = f"{day} июня, {people[pos]}, катер «{boats[pos]}», снимков — {photos[pos]}"
        doc.add_paragraph("Конец раздела")
    question = [
        "Назовите фамилию наблюдателя, указанного в этой записи.",
        "Как называется катер, упомянутый в той же записи? Напишите название без кавычек.",
        "Сколько снимков сделано по данным этой записи? Напишите число.",
    ][mode]
    return _task(
        "Дневник речной экспедиции",
        ["Поиск фамилии", "Поиск названия", "Число из контекста"][mode],
        ["поиск по содержимому", "поиск по фразе"],
        2,
        f"В приложенном дневнике откройте раздел «{_PLACES[section]}». Найдите в нём запись "
        f"со словами **«{phrase}»**. В других разделах те же слова встречаются снова. {question}",
        f"Ограничьте поиск разделом «{_PLACES[section]}» и найдите фразу «{phrase}». "
        f"В том же абзаце указано следующее. {evidence}. Ответ — **{answer}**.",
        answer,
        files={"journal.docx": _office(doc)},
    )


def _o12(i, r):
    root = _words("Порт Музей Обсерватория Экспедиция Заповедник")[(i - 1) // 20]
    folder = _words("Весна Лето Осень Зима")[((i - 1) // 5) % 4]
    mode = i % 5
    ext = r.choice(["txt", "log", "csv", "md"])
    prefix = r.choice(["data", "list", "post", "note"])
    bound = r.randint(3, 6)
    subtree = mode != 2
    sign, predicate = [
        ("не менее", lambda x: x >= bound * 1024),
        ("менее", lambda x: x < bound * 1024),
        ("не более", lambda x: x <= bound * 1024),
        ("более", lambda x: x > bound * 1024),
        ("ровно", lambda x: x == bound * 1024),
    ][mode]
    entries, counts = [], Counter()
    # Все размеры считаются по содержимому после распаковки, включая переводы строк.
    for season in _words("Весна Лето Осень Зима"):
        for sub in ("", "/Отчёты", "/Отчёты/Копии", "/Наблюдения"):
            directory = root + "/" + season + sub
            for suffix in ["txt", "log", "csv", "md"]:
                for head in ["data", "list", "post", "note"]:
                    # Не заполняем архив сотнями лишних файлов вне области поиска.
                    if season != folder and r.random() < 0.75:
                        continue
                    # Включаем пограничные размеры для проверки строгих сравнений.
                    sizes = [
                        bound * 1024,
                        r.randint(800, 9000),
                        r.randint(800, 9000),
                        bound * 1024 + r.choice([-1, 0, 1]),
                    ]
                    r.shuffle(sizes)
                    for index, size in enumerate(sizes, 1):
                        filename = f"{directory}/{head}_{index:02}.{suffix}"
                        line = f"{index},{head},{r.randint(1, 1000)}\n".encode()
                        tail = size % len(line)
                        data = line * (size // len(line)) + b" " * tail
                        entries.append((filename, data))
                        if (
                            season == folder
                            and (subtree or not sub)
                            and suffix == ext
                            and (mode == 2 or head == prefix)
                            and predicate(size)
                        ):
                            counts[directory] += 1
    mask = f"*.{ext}" if mode == 2 else f"{prefix}_*.{ext}"
    where = (
        "включая все уровни вложенных папок"
        if subtree
        else "только на этом уровне, без вложенных папок"
    )
    answer = sum(counts.values())
    listing = ", ".join(f"`{name}` — {qty}" for name, qty in sorted(counts.items()))
    return _task(
        "Файловый архив",
        [
            "Нижняя граница",
            "Строгий максимум",
            "Только одна папка",
            "Строгий минимум",
            "Точный размер",
        ][mode],
        ["маска имени", "размер файла"] + (["вложенные каталоги"] if subtree else []),
        2 + (mode in (1, 3)),
        f"Распакуйте архив. В папке `{root}/{folder}` найдите файлы по маске `{mask}`, "
        f"{where}. Сколько из них имеют размер **{sign} {bound} Кбайт**? "
        "Считайте 1 Кбайт равным 1024 байтам. Используйте размер в байтах после распаковки, "
        "без округления и без учёта выделенного места на диске.",
        f"Переводим порог в байты. {bound} × 1024 = {bound * 1024}. После проверки имени и точного "
        f"размера файлов получаем по папкам {listing or '0 файлов'}. Всего **{answer}**.",
        answer,
        files={"archive.zip": _archive(entries)},
    )


_CLUBS = [
    (
        "Мастерская керамики",
        "Участники лепят фигуры из глины и осваивают роспись глазурью.",
    ),
    (
        "Студия анимации",
        "Участники создают раскадровки и снимают короткие мультфильмы.",
    ),
    (
        "Клуб робототехники",
        "Участники собирают шасси и программируют датчики движения.",
    ),
    (
        "Театральная студия",
        "Участники разучивают сценические этюды и готовят спектакль.",
    ),
    ("Школа фотографии", "Участники изучают композицию кадра и готовят выставку."),
    (
        "Мастерская моделей",
        "Участники проектируют макеты зданий и учатся работать с картоном.",
    ),
    (
        "Клуб астрономии",
        "Участники знакомятся с картой неба и ведут журнал наблюдений.",
    ),
    (
        "Лаборатория звука",
        "Участники записывают звуки города и монтируют радиопередачу.",
    ),
    (
        "Краеведческий клуб",
        "Участники исследуют историю улиц и составляют карту памятных мест.",
    ),
    (
        "Студия графики",
        "Участники рисуют эскизы с натуры и изучают разные виды штриховки.",
    ),
]
_CENTRES = _words("Горизонт Спектр Исток Смена Маяк Вектор Парус Искра Мозаика Луч")


def _illustration(values, chart):
    """Два исходных изображения для презентации. Размеры подходят и для печати."""
    from PIL import Image, ImageDraw, ImageFont

    image = Image.new("RGB", (880, 500), "#F1F6EF")
    draw = ImageDraw.Draw(image)
    ink, orange = "#164232", "#D88740"
    big = ImageFont.load_default(size=48)
    font = ImageFont.load_default(size=35)
    groups = "ABCD"
    for j, total in enumerate(values):
        if chart:
            x = 70 + 206 * j
            y = int(386 - 275 * total / max(values))
            draw.rounded_rectangle(
                (x, y, x + 126, 396),
                radius=12,
                fill=ink if total < max(values) else orange,
            )
            draw.text((x + 63, y - 15), str(total), font=big, fill=ink, anchor="ms")
            draw.text((x + 63, 450), groups[j], font=font, fill=ink, anchor="ms")
        else:
            x, y = 44 + 420 * (j % 2), 35 + 228 * (j // 2)
            draw.rounded_rectangle(
                (x, y, x + 370, y + 195), radius=18, fill=ink if j % 3 else orange
            )
            draw.text((x + 48, y + 96), groups[j], font=big, fill="white", anchor="mm")
            draw.line((x + 103, y + 35, x + 103, y + 160), fill="white", width=3)
            for k in range(total):
                px, py = x + 129 + (k % 7) * 34, y + 51 + (k // 7) * 32
                draw.ellipse((px, py, px + 17, py + 17), fill="white")
    stream = BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def _o13(i, r):
    from docx.shared import Cm

    index, c = divmod(i - 1, 10)
    name, intro = _CLUBS[index]
    centre = _CENTRES[c]
    periods = r.choice(
        [
            ("Сентябрь", "Октябрь", "Ноябрь"),
            ("Март", "Апрель", "Май"),
            ("Июнь", "Июль", "Август"),
            ("Январь", "Февраль", "Март"),
        ]
    )
    grid = [r.sample(range(8, 24), 3) for _ in range(4)]
    values = [sum(row) for row in grid]
    first = [row[0] for row in grid]
    headline = f"{name} в центре «{centre}»"
    note = (
        "На каждом занятии фиксируют посещаемость. В таблице приведено число участников "
        "первого занятия каждого месяца. Один человек может прийти и в другие месяцы."
    )
    doc = _document()
    doc.add_heading(headline, level=1)
    doc.add_paragraph(intro)
    doc.add_paragraph(note)
    matrix = doc.add_table(rows=5, cols=4)
    matrix.style = "Table Grid"
    for j, row in enumerate(
        [["Группа", *periods], *[[a, *row] for a, row in zip("ABCD", grid)]]
    ):
        for k, val in enumerate(row):
            cell = matrix.cell(j, k)
            cell.paragraphs[0].add_run(str(val)).bold = not j
            if j:
                cell.paragraphs[0].alignment = 1
    for data, caption, chart in [
        (first, f"{periods[0]}. Одна точка соответствует одному участнику.", False),
        (values, "Всего посещений за три занятия по группам.", True),
    ]:
        doc.add_picture(BytesIO(_illustration(data, chart)), width=Cm(9))
        doc.add_paragraph(caption)
    doc.add_paragraph("Материалы для школьного отчёта. Все данные учебные.")
    direction = "слева от" if i % 2 else "справа от"
    focus = r.randrange(3)
    style = ["полужирным шрифтом", "курсивом", "одинарным подчёркиванием"][i % 3]
    target = ", ".join(f"{letter} — {row[focus]}" for letter, row in zip("ABCD", grid))
    return _task(
        headline,
        ("Рисунок слева" if i % 2 else "Рисунок справа"),
        ["выбор формата документа"],
        3,
        f"Подготовьте отчёт **{headline}** по приложенному документу. В нём есть два вводных абзаца, "
        f"таблица и две иллюстрации с подписями. Выполните **только один** из вариантов и приложите "
        "один редактируемый файл.\n\n"
        "**13.1. Презентация** (.odp или .pptx)\n\n"
        "1. Создайте ровно три слайда формата 16:9 с общим светлым фоном и тёмными заголовками от 28 пт.\n"
        "2. На титульном слайде укажите название отчёта и подзаголовок «Программа занятий».\n"
        f"3. Озаглавьте второй слайд «Группы». Поместите первую иллюстрацию {direction} двух вводных "
        "абзацев. Основной текст от 18 пт.\n"
        "4. Озаглавьте третий слайд «Итоги». Разместите таблицу и вторую иллюстрацию рядом. "
        "Сохраните подписи иллюстраций, их пропорции и все значения таблицы.\n\n"
        "**13.2. Текстовый документ** (.odt или .docx)\n\n"
        "1. Используйте одну книжную страницу A4 с полями 2 см. Наберите название отчёта по центру "
        "полужирным шрифтом 18 пт.\n"
        "2. Оформите оба вводных абзаца шрифтом 14 пт, с отступом первой строки 1,25 см "
        "и выравниванием по ширине.\n"
        f"3. Воссоздайте редактируемую таблицу из образца. Выровняйте данные по центру, "
        f"заголовки выделите полужирным, а четыре значения столбца «{periods[focus]}» — {style}. "
        "Иллюстрации и подписи в текстовый документ не переносите.",
        f"Проверяйте только выбранный формат. В презентации проверьте число слайдов, положение иллюстраций, "
        f"читаемость и точность таблицы. Суммы посещений A–D равны {', '.join(map(str, values))}. "
        f"В текстовом документе проверьте страницу, абзацы, сетку из 5 строк и 4 столбцов. "
        f"Отдельное оформление нужно для данных столбца «{periods[focus]}» ({target}).",
        type="long",
        file_mode="required",
        files={"materials.docx": _office(doc)},
    )


def _o14(i, r):
    import openpyxl
    from openpyxl.styles import Font, PatternFill

    mode = i % 4
    wb = openpyxl.Workbook()
    wb.properties.creator = "ТестМатика"
    sheet = wb.active
    sheet.title = "Результаты"
    sheet.append(["Код", "Площадка", "Класс", "Направление", "Баллы"])
    for column, width in zip("ABCDE", [13, 20, 12, 24, 14]):
        sheet.column_dimensions[column].width = width
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill(fill_type="solid", fgColor="14563D")
    sheet.row_dimensions[1].height = 23
    sheet.freeze_panes = "A2"
    sites = r.sample(_CENTRES, 4)
    topics = r.sample(
        _words(
            "Шахматы Логика Физика Дизайн Алгоритмы Перевод Экология История Краеведение Право"
        ),
        4,
    )
    district, other, event = sites[0], sites[1], topics[0]
    minimum = r.choice([n for n in range(49, 89) if n % 10 not in (1, 2, 3, 4)])
    grade = r.randint(7, 11)
    data = [
        (j, r.choice(sites), r.randint(7, 11), r.choice(topics), r.randint(0, 100))
        for j in range(1, 1001)
    ]
    for record in data:
        sheet.append(record)
    positions = [v for _, site, cl, _, v in data if site == district and cl == grade]
    answer1 = sum(v >= minimum for v in positions)
    second = [v for _, site, _, t, v in data if site == other and t == event]

    def tenth(x, d):
        return str(
            (Decimal(x) / d).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        ).replace(".", ",")

    questions = [
        ("Каков средний балл", "среднее арифметическое", "Среднее по группе"),
        (
            "Какой процент участников набрал не менее " + str(minimum) + " баллов",
            "расчёт доли",
            "Доля участников",
        ),
        ("Чему равна сумма баллов", "агрегация по условию", "Сумма по группе"),
        ("Каков наибольший балл", "агрегация по условию", "Максимум в группе"),
    ]
    question, skill, family = questions[mode]
    population = len(second)
    passed = sum(v >= minimum for v in second)
    answer2, calculation = [
        (tenth(sum(second), population), f"{sum(second)} ÷ {population}"),
        (tenth(100 * passed, population), f"{passed} × 100 ÷ {population}"),
        (str(sum(second)), f"сумма по группе из {population} участников"),
        (str(max(second)), f"максимум среди {population} участников"),
    ][mode]
    clarification = (
        " Округлите до десятых по обычному правилу, 5 округляйте вверх."
        if mode < 2
        else ""
    )
    if mode == 1:
        clarification += " Запишите число от 0 до 100 без знака процента."
    chart = "столбчатую" if i % 3 else "круговую"
    counts = Counter(t for _, _, cl, t, _ in data if cl == grade)
    chart_data = ", ".join(f"{topic} — {counts[topic]}" for topic in sorted(topics))
    labels = ["фильтрация", "агрегация по условию", "построение диаграммы"]
    return _task(
        f"Фестиваль. Площадка «{district}»",
        family,
        list(dict.fromkeys([*labels, skill])),
        3,
        "Откройте приложенную электронную таблицу. Строки 2–1001 содержат по одному результату участника "
        "фестиваля. Исходные данные в A1:E1001 оставьте без изменений. Для ответов используйте формулы.\n\n"
        f"1. В G2 вычислите число участников {grade}-го класса с площадки «{district}», "
        f"набравших не менее {minimum} баллов.\n"
        f"2. В G3 обработайте всех участников направления «{event}» на площадке «{other}» независимо "
        f"от класса. {question} в этой группе?{clarification}\n"
        f"3. В I1:J5 подготовьте таблицу с заголовками и числом участников {grade}-го класса по каждому "
        f"из четырёх направлений на всех площадках. По этим данным постройте {chart} диаграмму. Укажите "
        f"название, подписи направлений и значения. Разместите её справа от таблицы, не закрывая данные.\n\n"
        "Прикрепите заполненный файл в формате .xlsx или .ods.",
        f"Для G2 примените три условия к столбцам B, C и E. До отбора по баллам подходят {len(positions)} чел., "
        f"после него — **{answer1}**. Для G3 снимите ограничение на класс, оставьте нужные значения "
        f"в B и D. Расчёт — {calculation}. Ответ **{answer2}**. Для диаграммы учитывайте только "
        f"класс и направление. Контрольные значения — {chart_data}. Всего {sum(counts.values())} чел. "
        "Проверьте формулы, диапазон диаграммы и подписи.",
        type="long",
        file_mode="required",
        files={"festival.xlsx": _office(wb)},
    )


# Полосы длины n со свободным переходом в конце. Перестановка осей и отражения
# меняют расположение старта, движения и стен во всех проверочных обстановках.
_RULE_PAIRS = [
    (0, 1),
    (1, 0),
    (0, 0),
    (1, 1),
    (0, 2),
    (2, 0),
    (3, 1),
    (1, 3),
    (0, 3),
    (3, 0),
    (4, 1),
    (1, 4),
    (0, 5),
]
_PAINT = [
    "клетки у перегородки, где прохода нет",
    "клетки у проходов, включая крайний проход",
    "все клетки полосы",
    "все клетки полосы, кроме двух крайних",
    "клетки у перегородки без прохода, кроме клетки на уровне старта",
    "клетки у проходов, кроме прохода для поворота",
]
_MOVES = {
    "вправо": ("справа", "влево"),
    "влево": ("слева", "вправо"),
    "вверх": ("сверху", "вниз"),
    "вниз": ("снизу", "вверх"),
}


def _o15(i, r):
    orientation, pair = divmod(i - 1, len(_RULE_PAIRS))
    vertical, reverse, flip = (
        bool(orientation & 4),
        bool(orientation & 2),
        bool(orientation & 1),
    )
    first, second = _RULE_PAIRS[pair]
    along = (
        ("вверх" if reverse else "вниз")
        if vertical
        else ("влево" if reverse else "вправо")
    )
    across = (
        ("влево" if flip else "вправо") if vertical else ("вверх" if flip else "вниз")
    )
    back, other = _MOVES[along][1], _MOVES[across][1]
    fields = []
    for case, length in enumerate(r.sample(list(range(5, 17)), 7)):

        def point(x, lane, length=length):
            x = length - 1 - x if reverse else x
            lane = 1 - lane if flip else lane
            return [lane, x] if vertical else [x, lane]

        gaps = {length - 1}
        if case == 1:
            gaps.add(1)
        elif case == 2:
            gaps.update(range(1, length - 1))
        elif case != 3:
            gaps.update(r.sample(range(1, length - 1), r.randint(1, length - 3)))
        walls, paints = [], []
        for j in range(length):
            passage = j in gaps
            axis = length - 1 - j if reverse else j
            if not passage:
                walls.append(f"v:1,{axis}" if vertical else f"h:{axis},1")
            matches = [
                not passage,
                passage,
                True,
                0 < j < length - 1,
                not passage and j != 0,
                passage and j != length - 1,
            ]
            for lane, rule in enumerate([first, second]):
                if matches[rule]:
                    paints.append(point(j, lane))
        fields.append(
            {
                "name": "Пример" if not case else f"Проверка {case}",
                "hidden": case > 0,
                "width": 2 if vertical else length,
                "height": length if vertical else 2,
                "start": point(0, 0),
                "target": point(0, 1),
                "walls": walls,
                "paint_targets": paints,
                "initial_painted": [],
            }
        )

    def paint(rule, side):
        between = _MOVES[side][0]
        front, rear = _MOVES[along][0], _MOVES[back][0]
        conditions = [
            f"{between} стена",
            f"{between} свободно",
            None,
            f"{front} свободно и {rear} свободно",
            f"{between} стена и {rear} свободно",
            f"{between} свободно и {front} свободно",
        ]
        cond = conditions[rule]
        return [f"если {cond} то", "  закрасить", "все"] if cond else ["закрасить"]

    def sweep(direction, side, rule):
        step = paint(rule, side)
        return [
            f"нц пока {_MOVES[direction][0]} свободно",
            *["  " + c for c in step],
            "  " + direction,
            "кц",
            *step,
        ]

    program = "\n".join(
        [
            "использовать Робот",
            "алг обход",
            "нач",
            *sweep(along, across, first),
            across,
            *sweep(back, other, second),
            "кон",
        ]
    )
    axis_name = "столбцов" if vertical else "строк"
    return _task(
        "Робот. Две полосы",
        ["Стены и проходы", "Составное условие", "Исключение края"][
            min(2, max(first, second) // 2)
        ],
        ["маршрут робота", "цикл с условием", "закрашивание клеток", "ветвление"],
        2 + (max(first, second) >= 3),
        f"Поле состоит из двух соседних {axis_name} одинаковой неизвестной длины. Это две полосы. "
        "Вдоль каждой можно двигаться без препятствий. Между полосами стоит перегородка с проходами. "
        "Робот находится в углу первой полосы. На уровне старта прохода нет, а на противоположном "
        "конце есть проход для поворота. Между концами проходы могут идти подряд или отсутствовать.\n\n"
        f"Пройдите по первой полосе **{along}** до конца, перейдите **{across}** на вторую полосу "
        f"и двигайтесь **{back}** до её конца. Остановитесь напротив стартовой клетки. "
        "Изначально поле чистое. Закрасьте только указанные клетки.\n\n"
        f"- На первой полосе — {_PAINT[first]}.\n- На второй полосе — {_PAINT[second]}.\n\n"
        "Напишите алгоритм для исполнителя Робот на языке КуМир. Он должен работать на всех полях.",
        "Цикл заканчивается у внешней границы, поэтому последнюю клетку проверяем ещё раз после цикла. "
        "На обратном пути датчик перегородки меняется на противоположный. Один из вариантов решения\n\n"
        f"```\n{program}\n```",
        type="robot",
        robot_config={"fields": fields, "max_steps": 500},
    )


def _o16(i, r):
    goal, variant = divmod(i - 1, 10)
    predicate, sentinel = divmod(variant, 2)
    d = r.randrange(3, 20, 2) if predicate == 4 else r.randint(3, 19)
    rem = r.randint(1, d - 1)
    digit = r.randrange(10)
    lo, hi = r.randint(51, 250), r.randint(510, 940)
    description, check, source, tag = [
        (
            f"делятся на {d} без остатка",
            lambda x: x % d == 0,
            f"x % {d} == 0",
            "делимость",
        ),
        (
            f"при делении на {d} дают остаток {rem}",
            lambda x: x % d == rem,
            f"x % {d} == {rem}",
            "делимость",
        ),
        (
            f"оканчиваются цифрой {digit} и не меньше {lo}",
            lambda x: x % 10 == digit and x >= lo,
            f"x % 10 == {digit} and x >= {lo}",
            "последняя цифра",
        ),
        (
            f"принадлежат отрезку [{lo}, {hi}]",
            lambda x: lo <= x <= hi,
            f"{lo} <= x <= {hi}",
            None,
        ),
        (
            f"нечётны и не делятся на {d}",
            lambda x: x % 2 == 1 and x % d != 0,
            f"x % 2 == 1 and x % {d} != 0",
            "чётность",
        ),
    ][predicate]
    title, task, expression, skill = [
        ("Количество", "количество отобранных чисел", "len(a)", "подсчёт значений"),
        ("Сумма", "сумму отобранных чисел", "sum(a)", "сумма по условию"),
        ("Максимум", "наибольшее из отобранных чисел", "max(a)", "поиск экстремума"),
        ("Минимум", "наименьшее из отобранных чисел", "min(a)", "поиск экстремума"),
        (
            "Среднее",
            "целую часть среднего арифметического отобранных чисел",
            "sum(a) // len(a)",
            "среднее по условию",
        ),
        (
            "Размах",
            "разность наибольшего и наименьшего отобранных чисел",
            "max(a) - min(a)",
            "поиск экстремума",
        ),
        (
            "Количество и сумма",
            "количество и сумму отобранных чисел",
            "len(a), sum(a)",
            "сумма по условию",
        ),
        (
            "Количество и максимум",
            "количество и максимум отобранных чисел",
            "len(a), max(a)",
            "поиск экстремума",
        ),
        (
            "Минимум и максимум",
            "сначала наименьшее, затем наибольшее отобранное число",
            "min(a), max(a)",
            "поиск экстремума",
        ),
        (
            "Количество и среднее",
            "количество отобранных чисел и целую часть их среднего арифметического",
            "len(a), sum(a) // len(a)",
            "среднее по условию",
        ),
    ][goal]
    two = goal >= 6
    empty = "0 0" if two else "0"
    if sentinel:
        fmt = (
            "Каждое число записано на отдельной строке. После последнего числа введён ноль — "
            "признак конца, который не входит в последовательность."
        )
        read = "while True:\n    x = int(input())\n    if x == 0:\n        break"
    else:
        fmt = "Сначала задано количество чисел N. В следующих N строках записано по одному числу."
        read = "n = int(input())\nfor _ in range(n):\n    x = int(input())"

    def testcase(xs):
        a = list(filter(check, xs))
        if a:
            y = [
                len(a),
                sum(a),
                max(a),
                min(a),
                sum(a) // len(a),
                max(a) - min(a),
                (len(a), sum(a)),
                (len(a), max(a)),
                (min(a), max(a)),
                (len(a), sum(a) // len(a)),
            ][goal]
            answer = " ".join(map(str, y)) if two else str(y)
        else:
            answer = empty
        values = [*xs, 0] if sentinel else [len(xs), *xs]
        return {"input": "\n".join(map(str, values)) + "\n", "expected": answer + "\n"}

    good = [x for x in range(1, 10001) if check(x)]
    bad = [x for x in range(1, 10001) if not check(x)]
    sample = r.sample(good[:20], 3) + r.sample(bad[:30], 2)
    r.shuffle(sample)
    demo = testcase(sample)
    tests = [
        testcase(xs)
        for xs in [
            sample,
            [good[0]],
            [bad[0]],
            [good[-1]] * 4,
            [bad[-1], good[0], bad[0]],
            [lo - 1, lo, lo + 1, hi - 1, hi, hi + 1],
            [1, d, d + rem, 2 * d, 9999, 10000],
            [good[0], good[-1], good[0], good[1]],
            r.sample(bad, 11),
            r.sample(good, 15),
            [r.randint(1, 10000) for _ in range(50)],
            [r.randint(1, 10000) for _ in range(1000)],
        ]
    ]
    answer_format = (
        "Выведите два целых числа в указанном порядке через один пробел."
        if two
        else "Выведите одно целое число."
    )
    no_data = "0, 0" if two else "0"
    program = f"a = []\n{read}\n    if {source}:\n        a.append(x)\nif a:\n    print({expression})\nelse:\n    print({no_data})"
    skills = ["цикл с условием" if sentinel else "обработка последовательности", skill]
    if tag:
        skills.append(tag)
    if two:
        skills.append("несколько результатов")
    elif predicate == 4:
        skills.append("делимость")
    return _task(
        f"Последовательность. {title}",
        title + (" до нуля" if sentinel else " по N"),
        skills,
        3 if two else (2 if sentinel or goal in (4, 5) else 1),
        f"Напишите программу на Python. Из последовательности натуральных чисел отберите те, которые "
        f"{description}. Требуется найти {task}. Одинаковые элементы учитываются столько раз, сколько "
        f"они встречаются.\n\n**Входные данные**\n\n{fmt} Длина последовательности от 1 до 1000, "
        "каждый элемент от 1 до 10 000 включительно.\n\n"
        f"**Выходные данные**\n\n{answer_format} Если подходящих чисел нет, выведите `{empty}`.\n\n"
        f"**Пример ввода**\n\n```\n{demo['input']}```\n\n**Пример вывода**\n\n```\n{demo['expected']}```",
        f"Сначала определяем конец ввода. Проверку `{source}` применяем только к элементам последовательности. "
        "Пустую выборку обрабатываем отдельно до вычисления результата.\n\n"
        f"```python\n{program}\n```",
        type="code",
        tests=tests,
        time_limit_s=2,
        memory_limit_mb=64,
    )


_GENERATORS = (
    _o1,
    _o2,
    _o3,
    _o4,
    _o5,
    _o6,
    _o7,
    _o8,
    _o9,
    _o10,
    _o11,
    _o12,
    _o13,
    _o14,
    _o15,
    _o16,
)


def generate(n: int, i: int) -> dict:
    """Номер экзамена и порядковый номер авторского варианта, оба с единицы."""
    if type(n) is not int or type(i) is not int or not (1 <= n <= 16 and 1 <= i <= 100):
        raise ValueError("Номер ОГЭ от 1 до 16, вариант от 1 до 100")
    return _GENERATORS[n - 1](i, Random(n * 10000 + i))
