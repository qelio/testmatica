/** Клиентский интерпретатор языка Кумир (Исполнитель Робот) с пошаговой трассой для анимации и отладки. */

export type RobotField = {
  name: string;
  width: number;
  height: number;
  start: [number, number];
  target?: [number, number] | null;
  walls: string[];
  paint_targets: [number, number][];
  initial_painted?: [number, number][];
  hidden?: boolean;
};

export type RobotConfig = {
  fields: RobotField[];
  max_steps?: number;
};

export type RobotDir = "right" | "left" | "up" | "down";

export type RobotTraceStep = {
  line: number;
  x: number;
  y: number;
  dir: RobotDir;
  painted: string[];
  action: "init" | "move" | "paint" | "crash";
};

export type RobotRunResult = {
  ok: boolean;
  steps: RobotTraceStep[];
  error?: string;
  errorLine?: number;
};

type CondNode =
  | { kind: "sensor"; sensor: string }
  | { kind: "not"; expr: CondNode }
  | { kind: "bin"; op: "and" | "or"; left: CondNode; right: CondNode };

type StmtNode =
  | { kind: "cmd"; cmd: "right" | "left" | "up" | "down" | "paint"; line: number }
  | { kind: "if"; cond: CondNode; thenBody: StmtNode[]; elseBody: StmtNode[]; line: number }
  | { kind: "while"; cond: CondNode; body: StmtNode[]; line: number }
  | { kind: "repeat"; times: number; body: StmtNode[]; line: number };

class SyntaxErr extends Error {
  constructor(message: string, public line: number) {
    super(message);
  }
}

class RuntimeErr extends Error {
  constructor(message: string, public line: number) {
    super(message);
  }
}

const SENSORS: [RegExp, string][] = [
  [/^(?:справа\s+свободно|свободно\s+справа)/i, "free_right"],
  [/^(?:слева\s+свободно|свободно\s+слева)/i, "free_left"],
  [/^(?:сверху\s+свободно|свободно\s+сверху)/i, "free_up"],
  [/^(?:снизу\s+свободно|свободно\s+снизу)/i, "free_down"],
  [/^(?:справа\s+стена|стена\s+справа)/i, "wall_right"],
  [/^(?:слева\s+стена|стена\s+слева)/i, "wall_left"],
  [/^(?:сверху\s+стена|стена\s+сверху)/i, "wall_up"],
  [/^(?:снизу\s+стена|стена\s+снизу)/i, "wall_down"],
  [/^клетка\s+не\s+закрашена/i, "clean"],
  [/^(?:клетка\s+закрашена|закрашена)/i, "painted"],
  [/^(?:клетка\s+чистая|чистая)/i, "clean"],
];

function tokenizeCond(input: string, line: number): { kind: string; value: string }[] {
  const tokens: { kind: string; value: string }[] = [];
  let s = input.trim();
  while (s.length > 0) {
    let matched = false;
    for (const [re, name] of SENSORS) {
      const m = s.match(re);
      if (m) {
        tokens.push({ kind: "SENSOR", value: name });
        s = s.slice(m[0].length).trimStart();
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (s[0] === "(") {
      tokens.push({ kind: "LPAREN", value: "(" });
      s = s.slice(1).trimStart();
      continue;
    }
    if (s[0] === ")") {
      tokens.push({ kind: "RPAREN", value: ")" });
      s = s.slice(1).trimStart();
      continue;
    }
    const kw = s.match(/^(не|и|или)(?=\s|\(|$)/i);
    if (kw) {
      const v = kw[1].toLowerCase();
      tokens.push({ kind: v === "не" ? "NOT" : v === "и" ? "AND" : "OR", value: v });
      s = s.slice(kw[0].length).trimStart();
      continue;
    }
    const bad = s.match(/^\S+/)?.[0] ?? s;
    throw new SyntaxErr(`Неизвестное условие «${bad}»`, line);
  }
  if (tokens.length === 0) throw new SyntaxErr("Пустое условие", line);
  return tokens;
}

function parseCond(text: string, line: number): CondNode {
  const tokens = tokenizeCond(text, line);
  let pos = 0;
  const peek = () => tokens[pos];

  function parseOr(): CondNode {
    let node = parseAnd();
    while (peek()?.kind === "OR") {
      pos += 1;
      node = { kind: "bin", op: "or", left: node, right: parseAnd() };
    }
    return node;
  }
  function parseAnd(): CondNode {
    let node = parseNot();
    while (peek()?.kind === "AND") {
      pos += 1;
      node = { kind: "bin", op: "and", left: node, right: parseNot() };
    }
    return node;
  }
  function parseNot(): CondNode {
    if (peek()?.kind === "NOT") {
      pos += 1;
      return { kind: "not", expr: parseNot() };
    }
    return parsePrimary();
  }
  function parsePrimary(): CondNode {
    const t = peek();
    if (!t) throw new SyntaxErr("Ожидалось условие", line);
    if (t.kind === "SENSOR") {
      pos += 1;
      return { kind: "sensor", sensor: t.value };
    }
    if (t.kind === "LPAREN") {
      pos += 1;
      const expr = parseOr();
      if (peek()?.kind !== "RPAREN") throw new SyntaxErr("Не закрыта скобка в условии", line);
      pos += 1;
      return expr;
    }
    throw new SyntaxErr(`Неожиданное слово «${t.value}» в условии`, line);
  }

  const expr = parseOr();
  if (pos !== tokens.length) throw new SyntaxErr(`Лишнее слово «${tokens[pos].value}» в условии`, line);
  return expr;
}

const COMMANDS: Record<string, "right" | "left" | "up" | "down" | "paint"> = {
  вправо: "right",
  влево: "left",
  вверх: "up",
  вниз: "down",
  закрасить: "paint",
};

export const ROBOT_COMMANDS = Object.keys(COMMANDS);

function parseProgram(source: string): StmtNode[] {
  const lines: { line: number; text: string }[] = [];
  source.split(/\r?\n/).forEach((raw, i) => {
    const noComment = raw.split("|")[0];
    for (const part of noComment.split(";")) {
      const cleaned = part.trim().replace(/\s+/g, " ");
      if (cleaned) lines.push({ line: i + 1, text: cleaned });
    }
  });

  let idx = 0;
  let hasNach = false;
  while (idx < lines.length) {
    const low = lines[idx].text.toLowerCase();
    if (low.startsWith("использовать ") || low === "алг" || low.startsWith("алг ")) {
      idx += 1;
      continue;
    }
    if (low === "нач") {
      hasNach = true;
      idx += 1;
      break;
    }
    break;
  }

  function parseBlock(stopWords: Set<string>): { stmts: StmtNode[]; stopped: string | null } {
    const stmts: StmtNode[] = [];
    while (idx < lines.length) {
      const { line, text } = lines[idx];
      const low = text.toLowerCase();
      if (stopWords.has(low)) {
        idx += 1;
        return { stmts, stopped: low };
      }
      if (["кон", "кц", "все", "иначе"].includes(low)) {
        throw new SyntaxErr(`Неожиданное «${text}»`, line);
      }
      if (low in COMMANDS) {
        stmts.push({ kind: "cmd", cmd: COMMANDS[low], line });
        idx += 1;
        continue;
      }
      if (low.startsWith("если ")) {
        const m = text.match(/^если\s+(.+?)\s+то(?:\s+(.*))?$/i);
        if (!m) throw new SyntaxErr("После «если <условие>» должно идти «то»", line);
        const cond = parseCond(m[1], line);
        const rest = (m[2] ?? "").trim();
        idx += 1;
        if (rest && /\bвсе$/i.test(rest)) {
          const inlineBody = rest.replace(/\s*\bвсе$/i, "").trim();
          const thenBody: StmtNode[] = [];
          if (inlineBody) {
            for (const p of inlineBody.split(";")) {
              const cmd = p.trim().toLowerCase();
              if (!cmd) continue;
              if (!(cmd in COMMANDS)) throw new SyntaxErr(`Неизвестная команда «${cmd}»`, line);
              thenBody.push({ kind: "cmd", cmd: COMMANDS[cmd], line });
            }
          }
          stmts.push({ kind: "if", cond, thenBody, elseBody: [], line });
          continue;
        }
        if (rest) lines.splice(idx, 0, { line, text: rest });
        const thenRes = parseBlock(new Set(["иначе", "все"]));
        if (!thenRes.stopped) throw new SyntaxErr("Не найдено «все» для «если»", line);
        let elseBody: StmtNode[] = [];
        if (thenRes.stopped === "иначе") {
          const elseRes = parseBlock(new Set(["все"]));
          if (!elseRes.stopped) throw new SyntaxErr("Не найдено «все» после «иначе»", line);
          elseBody = elseRes.stmts;
        }
        stmts.push({ kind: "if", cond, thenBody: thenRes.stmts, elseBody, line });
        continue;
      }
      if (low.startsWith("нц пока ")) {
        const cond = parseCond(text.slice("нц пока ".length).trim(), line);
        idx += 1;
        const bodyRes = parseBlock(new Set(["кц"]));
        if (!bodyRes.stopped) throw new SyntaxErr("Не найдено «кц» для цикла «нц пока»", line);
        stmts.push({ kind: "while", cond, body: bodyRes.stmts, line });
        continue;
      }
      const mRep = low.match(/^нц\s+(\d+)\s+раз$/);
      if (mRep) {
        const times = Number(mRep[1]);
        idx += 1;
        const bodyRes = parseBlock(new Set(["кц"]));
        if (!bodyRes.stopped) throw new SyntaxErr("Не найдено «кц» для цикла «нц ... раз»", line);
        stmts.push({ kind: "repeat", times, body: bodyRes.stmts, line });
        continue;
      }
      throw new SyntaxErr(`Неизвестная команда «${text}»`, line);
    }
    return { stmts, stopped: null };
  }

  const res = parseBlock(hasNach ? new Set(["кон"]) : new Set());
  if (hasNach && res.stopped !== "кон") {
    throw new SyntaxErr("Не найдено «кон» в конце алгоритма", lines[lines.length - 1]?.line ?? 1);
  }
  if (idx < lines.length) {
    throw new SyntaxErr(`Лишняя команда после «кон»: «${lines[idx].text}»`, lines[idx].line);
  }
  return res.stmts;
}

function canMove(x: number, y: number, dir: RobotDir, w: number, h: number, walls: Set<string>): boolean {
  if (dir === "right") return x + 1 < w && !walls.has(`v:${x + 1},${y}`);
  if (dir === "left") return x - 1 >= 0 && !walls.has(`v:${x},${y}`);
  if (dir === "up") return y - 1 >= 0 && !walls.has(`h:${x},${y}`);
  return y + 1 < h && !walls.has(`h:${x},${y + 1}`);
}

function evalCond(node: CondNode, x: number, y: number, w: number, h: number, walls: Set<string>, painted: Set<string>): boolean {
  if (node.kind === "not") return !evalCond(node.expr, x, y, w, h, walls, painted);
  if (node.kind === "bin") {
    const l = evalCond(node.left, x, y, w, h, walls, painted);
    return node.op === "and" ? l && evalCond(node.right, x, y, w, h, walls, painted) : l || evalCond(node.right, x, y, w, h, walls, painted);
  }
  switch (node.sensor) {
    case "free_right": return canMove(x, y, "right", w, h, walls);
    case "free_left": return canMove(x, y, "left", w, h, walls);
    case "free_up": return canMove(x, y, "up", w, h, walls);
    case "free_down": return canMove(x, y, "down", w, h, walls);
    case "wall_right": return !canMove(x, y, "right", w, h, walls);
    case "wall_left": return !canMove(x, y, "left", w, h, walls);
    case "wall_up": return !canMove(x, y, "up", w, h, walls);
    case "wall_down": return !canMove(x, y, "down", w, h, walls);
    case "painted": return painted.has(`${x},${y}`);
    case "clean": return !painted.has(`${x},${y}`);
    default: return false;
  }
}

export function runKumirField(source: string, field: RobotField, maxSteps = 1000): RobotRunResult {
  const w = field.width;
  const h = field.height;
  let x = field.start[0];
  let y = field.start[1];
  let dir: RobotDir = "right";
  const walls = new Set(field.walls);
  const painted = new Set((field.initial_painted ?? []).map(([px, py]) => `${px},${py}`));

  const steps: RobotTraceStep[] = [{ line: 0, x, y, dir, painted: Array.from(painted), action: "init" }];

  let ast: StmtNode[];
  try {
    ast = parseProgram(source);
  } catch (e) {
    const se = e as SyntaxErr;
    return { ok: false, steps, error: `Строка ${se.line}: ${se.message}`, errorLine: se.line };
  }

  let count = 0;

  function execList(nodes: StmtNode[]) {
    for (const node of nodes) {
      if (node.kind === "cmd") {
        count += 1;
        if (count > maxSteps) {
          throw new RuntimeErr(`Превышен лимит шагов (${maxSteps}) — возможен бесконечный цикл`, node.line);
        }
        if (node.cmd === "paint") {
          painted.add(`${x},${y}`);
          steps.push({ line: node.line, x, y, dir, painted: Array.from(painted), action: "paint" });
        } else {
          dir = node.cmd;
          if (!canMove(x, y, node.cmd, w, h, walls)) {
            steps.push({ line: node.line, x, y, dir, painted: Array.from(painted), action: "crash" });
            throw new RuntimeErr(`Строка ${node.line}: робот разбился о стену`, node.line);
          }
          if (node.cmd === "right") x += 1;
          else if (node.cmd === "left") x -= 1;
          else if (node.cmd === "up") y -= 1;
          else if (node.cmd === "down") y += 1;
          steps.push({ line: node.line, x, y, dir, painted: Array.from(painted), action: "move" });
        }
      } else if (node.kind === "if") {
        execList(evalCond(node.cond, x, y, w, h, walls, painted) ? node.thenBody : node.elseBody);
      } else if (node.kind === "while") {
        let guard = 0;
        while (evalCond(node.cond, x, y, w, h, walls, painted)) {
          guard += 1;
          if (guard > maxSteps) {
            throw new RuntimeErr(`Превышен лимит шагов (${maxSteps}) в цикле «нц пока»`, node.line);
          }
          execList(node.body);
        }
      } else if (node.kind === "repeat") {
        for (let i = 0; i < node.times; i += 1) {
          execList(node.body);
        }
      }
    }
  }

  try {
    execList(ast);
  } catch (e) {
    const re = e as RuntimeErr;
    return { ok: false, steps, error: re.message, errorLine: re.line };
  }

  if (field.target) {
    const [tx, ty] = field.target;
    if (x !== tx || y !== ty) {
      return {
        ok: false,
        steps,
        error: `Робот остановился в (${x + 1}, ${y + 1}), а должен прийти на базу (${tx + 1}, ${ty + 1})`,
      };
    }
  }

  if (field.paint_targets.length > 0) {
    const expected = new Set(field.paint_targets.map(([px, py]) => `${px},${py}`));
    let missing = 0;
    let extra = 0;
    for (const k of expected) if (!painted.has(k)) missing += 1;
    for (const k of painted) if (!expected.has(k)) extra += 1;
    if (missing > 0 || extra > 0) {
      const parts: string[] = [];
      if (missing) parts.push(`не закрашено клеток: ${missing}`);
      if (extra) parts.push(`лишних закрашенных: ${extra}`);
      return { ok: false, steps, error: `Неверная закраска: ${parts.join(", ")}` };
    }
  }

  return { ok: true, steps };
}

export const DEFAULT_KUMIR_STARTER = `алг робот
нач
  | напишите свою программу
кон`;
