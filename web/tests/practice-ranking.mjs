import test from "node:test";
import { readFileSync } from "node:fs";
import { preparePractice } from "../src/components/learning/practice-support.ts";
import assert from "node:assert/strict";
import { rankPractice } from "../src/components/learning/practice-data.ts";

const day = 86400000;
const now = Date.UTC(2026, 11, 1);
const student = (id = "я") => ({ id, name: id, seen: [] });
const settings = { now, seed: 1, count: 10, goal: 80, strategy: "balanced" };
const task = (code, skills = ["таблица"], patch = {}) => ({
  id: String(code),
  number: 9,
  level: 1,
  family: "семейство-" + code,
  exact: "текст-" + code,
  code,
  skills,
  tags: [],
  topic: null,
  source: "rules",
  ...patch,
});
function row(passport, days, credit = 1, { fact, ...overrides } = {}) {
  const id = "р-" + days;
  return {
    id,
    assignment: id,
    number: 1,
    student: "я",
    at: new Date(now - days * day).toISOString(),
    tasks: [
      {
        id: passport.id,
        passport,
        exam_id: "егэ",
        number: passport.number,
        answered: true,
        credit,
        correct: credit == null ? null : credit === 1,
        ...fact,
      },
    ],
    ...overrides,
  };
}
function plan(rows, tasks, patch = {}, bank = {}) {
  return rankPractice(
    { rows },
    "егэ",
    { students: [student()], known: {}, tasks, ...bank },
    { ...settings, allowed: tasks.map((t) => t.number), ...patch },
  )[0];
}
function slot(rows, tasks, patch, bank) {
  return plan(rows, tasks, patch, bank).assigned[0];
}

test("Успех в другом подтипе не закрывает раннюю ошибку, даже за пределами последних пяти работ номера", () => {
  const first = task(1, ["частоты", "таблица"]);
  const rows = [row(first, 9, 0), ...Array.from({ length: 6 }, (_, i) => row(task(2 + i), 7 - i))];
  const result = slot(rows.reverse(), [task(10), task(11, ["частоты"]), task(12, ["таблица", "частоты"])]);
  assert.equal(result.focus, "частоты");
  assert.equal(result.stage, "Проверка основы");
  assert.equal(result.wrong, true);
  assert.equal(result.attempts, 1);
  assert.equal(result.independent, 0);
  assert.equal(result.rate, 0);
  assert.equal(result.gap, 9);
  assert.equal(result.candidates[0].task.id, "11");
  assert.deepEqual(
    result.recent.map((r) => r.id),
    ["3", "4", "5", "6", "7"],
  );
  assert.match(result.evidence, /причину/);
});

test("Паспорт выдачи имеет приоритет над текущими метками банка", () => {
  const initial = task(1, ["пары"], { exact: "было" });
  const changed = task(1, ["тройки"], { exact: "стало" });
  const before = row(initial, 1, 0);
  const candidates = [task(2, ["тройки"]), task(3, ["пары"]), task(4, ["пары"], { exact: "было" })];
  const result = slot(
    [before],
    candidates,
    {},
    { known: { 1: changed }, students: [{ ...student(), seen: ["1"] }] },
  );
  assert.equal(result.focus, "пары");
  assert.equal(result.candidates[0].task.id, "3");
  assert.deepEqual(
    result.candidates.map((c) => c.task.id),
    ["3", "2"],
  );
  assert.equal(result.candidates[1].stage, "Смежная задача");
  assert.match(result.candidates[1].rationale, /не подтверждено/);
});

test("Прежний номер, архив, другая работа, повторы, будущее и чужие решения не дают сигнал об ошибке", () => {
  const rows = [
    row(task(1), 5, 0, { fact: { exam_id: "огэ" } }),
    row(task(2), 5, 0, { number: 2 }),
    row(task(3), 5, 0, { student: "другой" }),
    row(task(4), 5, 0, { fact: { passport: task(4, [], { number: 16 }) } }),
    row(task(5, [], { legacy: true }), 5, 0),
    row(task(6), -1, 0),
    row(task(7), 6, 0, { at: "?" }),
    row(task(8), 6, 0, { fact: { passport: undefined } }),
  ];
  const result = slot(
    rows,
    [task(9), task(10, [], { legacy: true }), task(11)],
    {},
    { students: [{ ...student(), blocked: ["9"] }], known: { 8: task(8, [], { legacy: true }) } },
  );
  assert.equal(result.stage, "Диагностика");
  assert.deepEqual(result.recent, []);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].task.id, "11");
});

test("Пропуск, ожидающий оценки ответ и частичный результат различаются", () => {
  const skip = row(task(1), 3, 0, { fact: { answered: false, ms: 1 } });
  const pending = row(task(2), 2, null);
  const partial = row(task(3), 1, 0.5, { fact: { correct: true } });
  const result = slot([skip, pending], [task(11)]);
  assert.equal(result.reason, "Пропуск");
  assert.equal(result.attempts, 0);
  assert.equal(result.rate, null);
  assert.equal(result.ms, null);
  assert.deepEqual(
    result.recent.map((t) => t.score),
    [null, null],
  );
  assert.equal(slot([pending], [task(10)]).wrong, false);
  const current = slot([skip, pending, partial, partial], [task(10)]);
  assert.equal(current.reason, "Часть баллов");
  assert.equal(current.attempts, 1);
  assert.equal(current.rate, 0.5);
  assert.equal(current.independent, 0);
});

test("Повтор одного шаблона не подтверждает перенос, даже после трёх верных решений", () => {
  const rows = [1, 2, 3].map((i) => row(task(i, ["сумма"], { family: "один" }), i * 6));
  const result = slot(rows, [
    task(4, ["сумма"], { family: "один", level: 2 }),
    task(5, ["сумма"], { level: 3 }),
    task(6, ["экстремум"], { level: 2 }),
  ]);
  assert.equal(result.independent, 1);
  assert.equal(result.stage, "Проверка переноса");
  assert.equal(result.candidates[0].task.id, "5");
  assert.equal(result.candidates.find((c) => c.task.id === "4").stage, "Закрепление");
  assert.equal(result.candidates.find((c) => c.task.id === "6").stage, "Смежная задача");
});

test("Для устойчивости нужны разные шаблоны, первые предъявления и отдельные работы с паузой", () => {
  const a = task(1),
    b = task(2),
    c = task(3);
  const pool = [task(4), task(5, ["чётность"])];
  const same = slot([row(a, 1), row(b, 1), row(c, 1)], pool);
  assert.equal(same.independent, 1);
  assert.equal(same.spaced, false);
  const repeat = slot([row(a, 15), row({ ...b, exact: a.exact }, 7), row({ ...c, exact: a.exact }, 1)], pool);
  assert.equal(repeat.independent, 1);
  const close = slot([row(a, 7), row(b, 5), row(c, 1)], pool);
  assert.equal(close.independent, 3);
  assert.equal(close.spaced, false);
  assert.notEqual(close.stage, "Новый подтип");
  const ready = slot([row(a, 8), row(b, 5), row(c, 1)], pool);
  assert.equal(ready.independent, 3);
  assert.equal(ready.spaced, true);
  assert.equal(ready.stage, "Новый подтип");
  assert.equal(ready.candidates[0].task.id, "5");
  assert.equal(ready.candidates[1].stage, "Закрепление");
  assert.match(ready.candidates[0].rationale, /чётность/);
});

test("Одно успешное семейство из двух в одной работе не скрывает независимый успех в другой", () => {
  const rows = [row(task(1), 20), row(task(2), 20), row(task(3, ["таблица"], { family: task(1).family }), 1)];
  assert.equal(slot(rows, [task(4)]).independent, 2);
});

test("Уже выданный подтип не выдаётся за новый, даже если его ответ ещё не проверен", () => {
  const solved = [row(task(1), 24), row(task(2), 16), row(task(3), 6)];
  const unseen = task(5, ["среднее"]);
  const pool = [task(6, ["среднее"]), task(7)];
  const current = slot([...solved, row(unseen, 1, null)], pool);
  assert.notEqual(current.stage, "Новый подтип");
  const waiting = slot(solved, pool, {}, { students: [{ ...student(), seen: ["5"] }], known: { 5: unseen } });
  assert.notEqual(waiting.stage, "Новый подтип");
  assert.equal(waiting.candidates[0].task.id, "7");
});

test("Отсроченное повторение важнее нового подтипа", () => {
  const solved = [row(task(1), 51), row(task(2), 40), row(task(3), 21)];
  const result = slot(solved, [task(4), task(5, ["другая операция"])], { strategy: "repeat" });
  assert.equal(result.stage, "Повторение");
  assert.equal(result.candidates[0].task.id, "4");
});

test("Прогноз времени учитывает успешные решения разных работ, а не мгновенные ошибки и повторы", () => {
  const rows = [
    row(task(1), 10, 1, { fact: { ms: 120000 } }),
    row(task(2), 10, 1, { fact: { ms: 240000 } }),
    row(task(3), 6, 1, { fact: { ms: 360000 } }),
    row(task(4), 5, 0, { fact: { ms: 1 } }),
    row(task(3), 2, 1, { fact: { ms: 1 } }),
  ];
  const result = slot(rows, [task(6, ["таблица"], { minutes: 8 })]);
  assert.equal(result.ms, 270000);
  assert.equal(result.minutes, 7);
  assert.match(result.candidates[0].timing, /личная медиана/);
});

test("Для времени класса необходимы пять учеников, вес каждого одинаков", () => {
  const students = [student(), ...Array.from({ length: 5 }, (_, i) => student(String(i)))];
  const rows = students
    .slice(1)
    .map((s, i) => row(task(i + 1), 1, 1, { student: s.id, fact: { ms: (i + 2) * 60000 } }));
  const pool = [task(20, [], { minutes: 7 })];
  assert.equal(slot(rows.slice(1), pool, {}, { students }).base, null);
  const result = slot(rows, pool, {}, { students });
  assert.equal(result.base, 240000);
  assert.equal(result.minutes, 6);
  assert.match(result.candidates[0].timing, /медиана класса/);
  assert.equal(slot([], pool).minutes, 7);
  assert.equal(slot([], [task(3)]).minutes, 5);
});

test("Ограничение минут допускает разное количество задач и не жертвует двумя равноценными короткими ради одной", () => {
  const pool = [
    task(1, [], { number: 1, minutes: 15 }),
    task(2, [], { number: 2, minutes: 7 }),
    task(3, [], { number: 3, minutes: 8 }),
  ];
  const result = plan([], pool, { minutes: 15 });
  assert.deepEqual(
    result.assigned.map((t) => t.n),
    [2, 3],
  );
  assert.equal(plan([], pool, { minutes: 6 }).assigned.length, 0);
  assert.equal(plan([], pool, { minutes: 7 }).assigned.length, 1);
  assert.equal(plan([], pool, { minutes: 0 }).assigned.length, 0);
  assert.equal(plan([], pool, { count: 2 }).assigned.length, 2);
});

test("Ограничение времени сохраняет приоритет затруднения и допускает более короткую замену", () => {
  const pool = [
    task(10, [], { number: 1, minutes: 4 }),
    task(11, [], { number: 2, minutes: 4 }),
    task(12, ["таблица"], { minutes: 10 }),
    task(13, ["таблица"], { minutes: 8, level: 2 }),
  ];
  const result = plan([row(task(1), 1, 0)], pool, { minutes: 8 });
  assert.equal(result.assigned[0].n, 9);
  assert.equal(result.assigned[0].minutes, 8);
  assert.equal(result.assigned[0].candidates[0].task.id, "13");
});

test("При общем тексте под двумя номерами подбираем альтернативу, не превышая бюджет", () => {
  const pool = [
    task(1, [], { number: 1, minutes: 5 }),
    task(2, [], { number: 2, minutes: 5, exact: "текст-1" }),
    task(3, [], { number: 3, minutes: 30 }),
  ];
  const current = plan([], pool, { count: 2, minutes: 10 });
  assert.equal(current.assigned.length, 1);
  assert.equal(current.assigned[0].n, 1);
  pool.push(task(4, [], { number: 1, minutes: 5, level: 2 }));
  const filled = plan([], pool, { count: 2, minutes: 10 });
  assert.deepEqual(
    filled.assigned.map((s) => s.candidates[0].task.id),
    ["4", "2"],
  );
  assert.deepEqual(
    filled.assigned.map((s) => s.minutes),
    [5, 5],
  );
});

test("В режиме ошибок единственная подходящая длинная задача сохраняется перед несколькими диагностиками", () => {
  const pool = [
    task(1, ["таблица"], { minutes: 30 }),
    ...Array.from({ length: 6 }, (_, i) => task(i + 2, [], { number: i + 1, minutes: 5 })),
  ];
  const rows = [row(task(10), 1, 0)];
  assert.equal(plan(rows, pool, { minutes: 30, strategy: "errors" }).assigned[0].n, 9);
  assert.equal(plan(rows, pool, { minutes: 20, strategy: "errors" }).assigned.length, 4);
});

test("В карте информатики общие метки не делают разные подтипы взаимозаменяемыми", () => {
  const guide = JSON.parse(
    readFileSync(new URL("../src/components/learning/practice-guide.json", import.meta.url), "utf8"),
  );
  const exam = { id: "егэ", kind: "ege", subject_name: "Информатика" };
  for (const [number, common, focus, other] of [
    [12, "таблица переходов", "исходная лента", "результат на ленте"],
    [17, "поиск экстремума", "соседние пары", "произвольные пары"],
    [18, "маршрут робота", "выбор финиша", "препятствия"],
    [22, "зависимости процессов", "очередь процессов", "интервалы активности"],
    [23, "число программ", "ровно одна из точек", "альтернативные точки"],
  ]) {
    const rows = [
      row(task(1, [common, focus], { number }), 5, 0),
      row(task(2, [common, other], { number }), 2, 1),
    ];
    const related = task(3, [common, other], { number });
    const same = task(4, [common, focus], { number });
    for (const tasks of [[related], [related, same]]) {
      const prepared = preparePractice(guide, exam, { students: [student()], tasks, known: {} }, { rows });
      const result = slot(prepared.history.rows, prepared.bank.tasks);
      assert.equal(result.focus, focus);
      assert.equal(result.attempts, 1);
      assert.equal(result.wrong, true);
      assert.equal(result.minutes, guide.numbers["e" + number].minutes);
      assert.equal(result.candidates[0].task.id, tasks.length === 2 ? "4" : "3");
      assert.equal(result.stage, tasks.length === 2 ? "Проверка основы" : "Смежная задача");
    }
    const original = preparePractice(
      guide,
      exam,
      { students: [student()], tasks: [related], known: {} },
      { rows: rows.slice(0, 1) },
    );
    const first = slot(original.history.rows, original.bank.tasks);
    assert.equal(first.focus, focus);
    assert.equal(first.stage, "Смежная задача");
    const fresh = slot([...original.history.rows, row(task(5, [focus], { number }), 1)], original.bank.tasks);
    assert.equal(fresh.wrong, false);
  }
});

test("Повтор трудности на разных шаблонах сильнее разовой ошибки, дубликат не усиливает её", () => {
  const tasks = [task(4, ["частоты"]), task(5, ["сумма"])];
  const rows = [
    row(task(1, ["частоты"]), 6, 0),
    row(task(2, ["частоты"]), 4, 0),
    row(task(3, ["сумма"]), 1, 0),
  ];
  const result = slot(rows, tasks);
  assert.equal(result.focus, "частоты");
  assert.match(result.evidence, /шаблонах/);
  rows[1].tasks[0].passport.family = rows[0].tasks[0].passport.family;
  assert.equal(slot(rows, tasks).focus, "сумма");
});

test("Повторная сборка меняет доступное условие при равном соответствии, без изменения исходных данных", () => {
  const tasks = [task(1), task(2)];
  const copy = structuredClone(tasks);
  const a = slot([], tasks, { seed: 0 }),
    b = slot([], tasks, { seed: 1 });
  assert.notEqual(a.candidates[0].task.id, b.candidates[0].task.id);
  assert.deepEqual(tasks, copy);
});

test("Различные ограничения по времени, копиям и списку тем соблюдаются одновременно", () => {
  let seed = 9842;
  const choose = (max) => (seed = (seed * 16807) % 2147483647) % max;
  for (let trial = 0; trial < 100; trial++) {
    const minutes = 1 + choose(45),
      count = 1 + choose(5);
    const tasks = Array.from({ length: 24 }, (_, i) =>
      task(i + 1, ["навык" + choose(3)], {
        number: 1 + choose(6),
        minutes: 1 + choose(20),
        level: 1 + choose(3),
        exact: "текст" + choose(10),
        legacy: choose(7) === 0,
      }),
    );
    const rows = [row(task(25, ["навык1"], { number: 2 }), 2, 0)];
    const allowed = [1, 2, 2, 3, 4, 5];
    const p = plan(
      rows,
      tasks,
      { minutes, count, allowed, strategy: trial % 2 === 0 ? "balanced" : "errors" },
      { students: [{ ...student(), seen: ["1"], blocked: ["2"] }] },
    );
    const picks = p.assigned.map((s) => s.candidates[0]);
    assert.ok(picks.length <= count);
    assert.ok(picks.reduce((sum, c) => sum + c.minutes, 0) <= minutes);
    assert.equal(new Set(picks.map((c) => c.task.number)).size, picks.length);
    assert.equal(new Set(picks.map((c) => c.task.exact)).size, picks.length);
    for (const c of picks) {
      assert.ok(allowed.includes(c.task.number));
      assert.ok(!c.task.legacy);
      assert.notEqual(c.task.exact, tasks[0].exact);
      assert.notEqual(c.task.exact, tasks[1].exact);
    }
  }
});

test("Даже при высоких прошлых баллах режим ошибок сохраняет целевую проработку", () => {
  const rows = [
    row(task(10), 30),
    row(task(11), 14),
    row(task(12), 7),
    row(task(13), 3),
    row(task(14), 1, 0.5),
  ];
  const pool = [task(1, [], { number: 1, minutes: 3 }), task(2, ["таблица"], { minutes: 3 })];
  assert.equal(slot(rows, pool, { count: 1, strategy: "errors" }).n, 9);
  assert.equal(slot(rows, pool, { count: 1, minutes: 3, strategy: "errors" }).n, 9);
});
