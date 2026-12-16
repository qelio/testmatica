"""Интерпретатор школьного языка Кумир для Исполнителя Робот.

Выполняет программу на списке тестовых полей (обстановок) без запуска произвольного Python-кода,
с жёстким лимитом шагов (защита от бесконечных циклов) и понятными сообщениями об ошибках на русском."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


class KumirSyntaxError(Exception):
    def __init__(self, message: str, line: int) -> None:
        super().__init__(message)
        self.message = message
        self.line = line


class KumirRuntimeError(Exception):
    def __init__(self, message: str, line: int, status: str = "runtime_error") -> None:
        super().__init__(message)
        self.message = message
        self.line = line
        self.status = status


# ---------- AST ----------


@dataclass
class CmdNode:
    cmd: str  # right | left | up | down | paint
    line: int


@dataclass
class IfNode:
    cond: CondNode
    then_body: list[StmtNode]
    else_body: list[StmtNode]
    line: int


@dataclass
class WhileNode:
    cond: CondNode
    body: list[StmtNode]
    line: int


@dataclass
class RepeatNode:
    times: int
    body: list[StmtNode]
    line: int


StmtNode = CmdNode | IfNode | WhileNode | RepeatNode


@dataclass
class SensorNode:
    sensor: str  # free_right, free_left, free_up, free_down, wall_*, painted, clean


@dataclass
class NotNode:
    expr: CondNode


@dataclass
class BinOpNode:
    op: str  # and | or
    left: CondNode
    right: CondNode


CondNode = SensorNode | NotNode | BinOpNode


# ---------- парсер выражений-условий ----------

_SENSOR_PATTERNS: list[tuple[str, str]] = [
    (r"справа\s+свободно|свободно\s+справа", "free_right"),
    (r"слева\s+свободно|свободно\s+слева", "free_left"),
    (r"сверху\s+свободно|свободно\s+сверху", "free_up"),
    (r"снизу\s+свободно|свободно\s+снизу", "free_down"),
    (r"справа\s+стена|стена\s+справа", "wall_right"),
    (r"слева\s+стена|стена\s+слева", "wall_left"),
    (r"сверху\s+стена|стена\s+сверху", "wall_up"),
    (r"снизу\s+стена|стена\s+снизу", "wall_down"),
    (r"клетка\s+не\s+закрашена", "clean"),
    (r"клетка\s+закрашена|закрашена", "painted"),
    (r"клетка\s+чистая|чистая", "clean"),
]

_COND_TOKEN_RE = re.compile(
    r"\s*(?:"
    + "|".join(f"(?P<S{i}>{pat})" for i, (pat, _) in enumerate(_SENSOR_PATTERNS))
    + r"|(?P<LPAREN>\()"
    + r"|(?P<RPAREN>\))"
    + r"|(?P<NOT>\bне\b)"
    + r"|(?P<AND>\bи\b)"
    + r"|(?P<OR>\bили\b)"
    + r"|(?P<BAD>\S+)"
    + r")",
    re.IGNORECASE,
)


def _tokenize_cond(text: str, line: int) -> list[tuple[str, str]]:
    tokens: list[tuple[str, str]] = []
    pos = 0
    while pos < len(text):
        m = _COND_TOKEN_RE.match(text, pos)
        if not m:
            break
        pos = m.end()
        kind = m.lastgroup
        if kind is None:
            continue
        if kind == "BAD":
            raise KumirSyntaxError(f"Неизвестное условие «{m.group(kind)}»", line)
        if kind.startswith("S"):
            idx = int(kind[1:])
            tokens.append(("SENSOR", _SENSOR_PATTERNS[idx][1]))
        else:
            tokens.append((kind, m.group(kind).lower()))
    if not tokens:
        raise KumirSyntaxError("Пустое условие", line)
    return tokens


def _parse_cond(text: str, line: int) -> CondNode:
    tokens = _tokenize_cond(text, line)
    pos = 0

    def peek() -> tuple[str, str] | None:
        return tokens[pos] if pos < len(tokens) else None

    def parse_or() -> CondNode:
        nonlocal pos
        node = parse_and()
        while (t := peek()) and t[0] == "OR":
            pos += 1
            node = BinOpNode("or", node, parse_and())
        return node

    def parse_and() -> CondNode:
        nonlocal pos
        node = parse_not()
        while (t := peek()) and t[0] == "AND":
            pos += 1
            node = BinOpNode("and", node, parse_not())
        return node

    def parse_not() -> CondNode:
        nonlocal pos
        if (t := peek()) and t[0] == "NOT":
            pos += 1
            return NotNode(parse_not())
        return parse_primary()

    def parse_primary() -> CondNode:
        nonlocal pos
        t = peek()
        if t is None:
            raise KumirSyntaxError("Ожидалось условие", line)
        if t[0] == "SENSOR":
            pos += 1
            return SensorNode(t[1])
        if t[0] == "LPAREN":
            pos += 1
            expr = parse_or()
            nxt = peek()
            if nxt is None or nxt[0] != "RPAREN":
                raise KumirSyntaxError("Не закрыта скобка в условии", line)
            pos += 1
            return expr
        raise KumirSyntaxError(f"Неожиданное слово «{t[1]}» в условии", line)

    expr = parse_or()
    if pos != len(tokens):
        raise KumirSyntaxError(f"Лишнее слово «{tokens[pos][1]}» в условии", line)
    return expr


# ---------- парсер программы ----------

_COMMANDS = {
    "вправо": "right",
    "влево": "left",
    "вверх": "up",
    "вниз": "down",
    "закрасить": "paint",
}


def _split_lines(source: str) -> list[tuple[int, str]]:
    """Убираем комментарии `| ...`, режем по `;` с сохранением номера строки (1-based)."""
    out: list[tuple[int, str]] = []
    for line_no, raw in enumerate(source.splitlines(), start=1):
        no_comment = raw.split("|", 1)[0]
        for part in no_comment.split(";"):
            cleaned = " ".join(part.strip().split())
            if cleaned:
                out.append((line_no, cleaned))
    return out


def parse_program(source: str) -> list[StmtNode]:
    lines = _split_lines(source)
    idx = 0
    n = len(lines)

    # Необязательная шапка: `использовать Робот`, `алг ...`, `нач`.
    has_nach = False
    while idx < n:
        line_no, text = lines[idx]
        low = text.lower()
        if low.startswith("использовать "):
            idx += 1
            continue
        if low == "алг" or low.startswith("алг "):
            idx += 1
            continue
        if low == "нач":
            has_nach = True
            idx += 1
            break
        break

    def parse_block(stop_words: set[str]) -> tuple[list[StmtNode], str | None]:
        nonlocal idx
        stmts: list[StmtNode] = []
        while idx < n:
            line_no, text = lines[idx]
            low = text.lower()

            if low in stop_words:
                idx += 1
                return stmts, low

            if low in ("кон", "кц", "все", "иначе"):
                raise KumirSyntaxError(f"Неожиданное «{text}»", line_no)

            if low in _COMMANDS:
                stmts.append(CmdNode(_COMMANDS[low], line_no))
                idx += 1
                continue

            # Однострочный или многострочный `если <усл> то [команда] ...`
            if low.startswith("если "):
                m = re.match(r"^если\s+(.+?)\s+то(?:\s+(.*))?$", text, re.IGNORECASE)
                if not m:
                    raise KumirSyntaxError("После «если <условие>» должно идти «то»", line_no)
                cond = _parse_cond(m.group(1), line_no)
                rest = (m.group(2) or "").strip()
                idx += 1
                if rest:
                    # Поддержка однострочной формы `если ... то <команда> все`
                    if re.search(r"\bвсе$", rest, re.IGNORECASE):
                        body_str = re.sub(r"\s*\bвсе$", "", rest, flags=re.IGNORECASE).strip()
                        then_body = _parse_inline(body_str, line_no)
                        stmts.append(IfNode(cond, then_body, [], line_no))
                        continue
                    lines.insert(idx, (line_no, rest))
                    nonlocal_n_update = len(lines)
                    # Учитываем вставку
                    return _raise_or_continue_if(cond, line_no, stmts, nonlocal_n_update)

                then_body, stopped = parse_block({"иначе", "все"})
                if stopped is None:
                    raise KumirSyntaxError("Не найдено «все» для «если»", line_no)
                else_body: list[StmtNode] = []
                if stopped == "иначе":
                    else_body, stopped2 = parse_block({"все"})
                    if stopped2 is None:
                        raise KumirSyntaxError("Не найдено «все» после «иначе»", line_no)
                stmts.append(IfNode(cond, then_body, else_body, line_no))
                continue

            # Цикл `нц пока <усл>`
            if low.startswith("нц пока "):
                cond_text = text[len("нц пока ") :].strip()
                cond = _parse_cond(cond_text, line_no)
                idx += 1
                body, stopped = parse_block({"кц"})
                if stopped is None:
                    raise KumirSyntaxError("Не найдено «кц» для цикла «нц пока»", line_no)
                stmts.append(WhileNode(cond, body, line_no))
                continue

            # Цикл `нц <N> раз`
            m_rep = re.match(r"^нц\s+(\d+)\s+раз$", low)
            if m_rep:
                times = int(m_rep.group(1))
                idx += 1
                body, stopped = parse_block({"кц"})
                if stopped is None:
                    raise KumirSyntaxError("Не найдено «кц» для цикла «нц ... раз»", line_no)
                stmts.append(RepeatNode(times, body, line_no))
                continue

            raise KumirSyntaxError(f"Неизвестная команда «{text}»", line_no)
        return stmts, None

    def _parse_inline(body_str: str, line_no: int) -> list[StmtNode]:
        if not body_str:
            return []
        out: list[StmtNode] = []
        for part in body_str.split(";"):
            p = " ".join(part.strip().split()).lower()
            if not p:
                continue
            if p not in _COMMANDS:
                raise KumirSyntaxError(f"Неизвестная команда «{p}»", line_no)
            out.append(CmdNode(_COMMANDS[p], line_no))
        return out

    def _raise_or_continue_if(cond: CondNode, line_no: int, stmts: list[StmtNode], new_n: int) -> tuple[list[StmtNode], str | None]:
        nonlocal n
        n = new_n
        then_body, stopped = parse_block({"иначе", "все"})
        if stopped is None:
            raise KumirSyntaxError("Не найдено «все» для «если»", line_no)
        else_body: list[StmtNode] = []
        if stopped == "иначе":
            else_body, stopped2 = parse_block({"все"})
            if stopped2 is None:
                raise KumirSyntaxError("Не найдено «все» после «иначе»", line_no)
        stmts.append(IfNode(cond, then_body, else_body, line_no))
        return parse_block({"кон"} if has_nach else set())

    body, stopped = parse_block({"кон"} if has_nach else set())
    if has_nach and stopped != "кон":
        raise KumirSyntaxError("Не найдено «кон» в конце алгоритма", lines[-1][0] if lines else 1)
    if idx < n:
        raise KumirSyntaxError(f"Лишняя команда после «кон»: «{lines[idx][1]}»", lines[idx][0])
    return body


# ---------- исполнение на одном поле ----------


def _can_move(x: int, y: int, direction: str, width: int, height: int, walls: set[str]) -> bool:
    if direction == "right":
        return x + 1 < width and f"v:{x + 1},{y}" not in walls
    if direction == "left":
        return x - 1 >= 0 and f"v:{x},{y}" not in walls
    if direction == "up":
        return y - 1 >= 0 and f"h:{x},{y}" not in walls
    if direction == "down":
        return y + 1 < height and f"h:{x},{y + 1}" not in walls
    return False


def _eval_cond(node: CondNode, x: int, y: int, width: int, height: int, walls: set[str], painted: set[tuple[int, int]]) -> bool:
    if isinstance(node, NotNode):
        return not _eval_cond(node.expr, x, y, width, height, walls, painted)
    if isinstance(node, BinOpNode):
        left = _eval_cond(node.left, x, y, width, height, walls, painted)
        if node.op == "and":
            return left and _eval_cond(node.right, x, y, width, height, walls, painted)
        return left or _eval_cond(node.right, x, y, width, height, walls, painted)
    s = node.sensor
    if s == "free_right":
        return _can_move(x, y, "right", width, height, walls)
    if s == "free_left":
        return _can_move(x, y, "left", width, height, walls)
    if s == "free_up":
        return _can_move(x, y, "up", width, height, walls)
    if s == "free_down":
        return _can_move(x, y, "down", width, height, walls)
    if s == "wall_right":
        return not _can_move(x, y, "right", width, height, walls)
    if s == "wall_left":
        return not _can_move(x, y, "left", width, height, walls)
    if s == "wall_up":
        return not _can_move(x, y, "up", width, height, walls)
    if s == "wall_down":
        return not _can_move(x, y, "down", width, height, walls)
    if s == "painted":
        return (x, y) in painted
    if s == "clean":
        return (x, y) not in painted
    return False


def run_on_field(stmts: list[StmtNode], field: dict[str, Any], max_steps: int = 1000) -> dict[str, Any]:
    width = int(field.get("width", 6))
    height = int(field.get("height", 6))
    sx, sy = field.get("start", [0, 0])
    x, y = int(sx), int(sy)
    walls = set(field.get("walls") or [])
    painted: set[tuple[int, int]] = {(int(p[0]), int(p[1])) for p in (field.get("initial_painted") or [])}
    steps = 0

    def exec_list(nodes: list[StmtNode]) -> None:
        nonlocal x, y, steps
        for node in nodes:
            if isinstance(node, CmdNode):
                steps += 1
                if steps > max_steps:
                    raise KumirRuntimeError(f"Превышен лимит шагов ({max_steps}) — возможен бесконечный цикл", node.line, "timeout")
                if node.cmd == "paint":
                    painted.add((x, y))
                else:
                    if not _can_move(x, y, node.cmd, width, height, walls):
                        raise KumirRuntimeError(f"Строка {node.line}: робот разбился о стену", node.line, "runtime_error")
                    if node.cmd == "right":
                        x += 1
                    elif node.cmd == "left":
                        x -= 1
                    elif node.cmd == "up":
                        y -= 1
                    elif node.cmd == "down":
                        y += 1
            elif isinstance(node, IfNode):
                if _eval_cond(node.cond, x, y, width, height, walls, painted):
                    exec_list(node.then_body)
                else:
                    exec_list(node.else_body)
            elif isinstance(node, WhileNode):
                guard = 0
                while _eval_cond(node.cond, x, y, width, height, walls, painted):
                    guard += 1
                    if guard > max_steps:
                        raise KumirRuntimeError(f"Превышен лимит шагов ({max_steps}) в цикле «нц пока»", node.line, "timeout")
                    exec_list(node.body)
            elif isinstance(node, RepeatNode):
                for _ in range(node.times):
                    exec_list(node.body)

    try:
        exec_list(stmts)
    except KumirRuntimeError as e:
        return {"status": e.status, "time_ms": 0, "stderr": e.message, "steps": steps}

    # Проверяем цели: финишная база (target) и закрашенные клетки (paint_targets).
    target = field.get("target")
    if target is not None:
        tx, ty = int(target[0]), int(target[1])
        if (x, y) != (tx, ty):
            return {
                "status": "wrong_answer",
                "time_ms": 0,
                "stderr": f"Робот остановился в клетке ({x + 1}, {y + 1}), а должен прийти на базу ({tx + 1}, {ty + 1})",
                "steps": steps,
            }

    paint_targets = field.get("paint_targets") or []
    if paint_targets:
        expected = {(int(p[0]), int(p[1])) for p in paint_targets}
        if painted != expected:
            missing = len(expected - painted)
            extra = len(painted - expected)
            parts = []
            if missing:
                parts.append(f"не закрашено клеток: {missing}")
            if extra:
                parts.append(f"лишних закрашенных: {extra}")
            return {
                "status": "wrong_answer",
                "time_ms": 0,
                "stderr": "Неверная закраска: " + ", ".join(parts),
                "steps": steps,
            }

    return {"status": "ok", "time_ms": 0, "stderr": "", "steps": steps}


def evaluate_robot(source: str, robot_config: dict[str, Any]) -> tuple[bool, list[dict[str, Any]]]:
    """Прогнать программу Кумир по всем полям задачи. Возвращает (all_ok, run_log)."""
    fields = robot_config.get("fields") or []
    max_steps = int(robot_config.get("max_steps") or 1000)

    try:
        stmts = parse_program(source)
    except KumirSyntaxError as e:
        msg = f"Строка {e.line}: {e.message}"
        log = [{"index": i, "status": "runtime_error", "time_ms": 0, "stderr": msg} for i in range(max(1, len(fields)))]
        return False, log

    run_log: list[dict[str, Any]] = []
    all_ok = True
    for i, field in enumerate(fields):
        res = run_on_field(stmts, field, max_steps=max_steps)
        if res["status"] != "ok":
            all_ok = False
        run_log.append({"index": i, "name": field.get("name") or f"Поле {i + 1}", **res})
    return all_ok, run_log
