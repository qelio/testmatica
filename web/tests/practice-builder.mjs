import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rankPractice,
  subtypeIndex,
  subtypeOf,
  requestedCount,
  builderError,
} from "../src/components/learning/practice-data.ts";
import {
  createBuilder,
  preparePractice,
  variant,
  replacements,
  variantProblem,
} from "../src/components/learning/practice-support.ts";
import { createPracticeDemo } from "../src/app/demo-learning/practice/fixtures.ts";
import guide from "../src/components/learning/practice-guide.json" with { type: "json" };

const now = Date.UTC(2026, 11, 7);
function task(code, n, subtype, patch = {}) {
  return {
    id: String(code),
    title: "Задание " + code,
    code,
    number: n,
    skills: ["таблица"],
    family: "образец-" + n + "-" + subtype,
    tags: [],
    subtype,
    exact: "условие-" + code,
    level: 1,
    minutes: 6,
    ...patch,
  };
}
const pupil = (id, seen = [], blocked = []) => ({ id, name: id, seen, blocked });
function outcome(student, passport, days, credit = 0, patch = {}) {
  return {
    at: new Date(now - days * 86400000).toISOString(),
    assignment: student + "-" + days,
    student,
    number: 1,
    tasks: [
      { exam_id: "e", number: passport.number, id: passport.id, passport, credit, answered: true, ...patch },
    ],
  };
}
const initial = createBuilder([1, 4], now);
const bankTasks = [
  task(1, 1, "Граф"),
  task(2, 1, "Граф"),
  task(3, 1, "Схема"),
  task(4, 4, "Код"),
  task(5, 4, "Код"),
  task(6, 4, "Сообщение"),
  task(7, 4, "Сообщение"),
];
function run(settings = initial, rows = [], students = [pupil("А")], tasks = bankTasks) {
  return rankPractice({ rows }, "e", { students, tasks, known: {} }, settings).map((plan) => variant(plan));
}
const common = { ...initial, distribution: "common", counts: { 1: 2, 4: 3 } };

test("Переход из аналитики сохраняет подтипы, таймер, номера и структуру", () => {
  const selected = { counts: { 4: 3, 1: 2 }, subtypes: { 1: ["Граф"] }, minutes: 37 };
  const settings = createBuilder([3, 5], now, selected);
  assert.deepEqual(settings.allowed, [1, 4]);
  assert.equal(settings.distribution, "common");
  assert.equal(requestedCount(settings), 5);
  assert.equal(settings.minutes, 37);
  assert.equal(builderError(settings, subtypeIndex(bankTasks)), "");
  const [v] = run(settings);
  assert.deepEqual(
    v.slots.map((s) => s.n),
    [1, 1, 4, 4, 4],
  );
  assert.deepEqual(
    v.slots.slice(0, 2).map((s) => s.subtype),
    ["Граф", "Граф"],
  );
  assert.equal(variantProblem(v, settings), "");
  assert.deepEqual(createBuilder([], now, {}, { number: 4 }).allowed, [4]);
  assert.equal(createBuilder([], now, {}, { number: 4 }).count, 1);
});

test("Границы таймера и количества проверяются отдельно, ноль не включает скрытый режим", () => {
  for (const minutes of [0, 1.25, 361, NaN]) assert.match(builderError({ ...initial, minutes }), /минут/);
  for (const count of [0, 0.5, 31, NaN]) assert.match(builderError({ ...initial, count }), /30/);
  for (const counts of [{ 1: 0 }, { 4: -1 }, { 1: 1.5 }, { 1: 20, 4: 11 }]) {
    const settings = { ...common, counts };
    assert.ok(builderError(settings));
    assert.deepEqual(run(settings)[0].tasks, []);
  }
  assert.equal(builderError({ ...initial, count: 1, minutes: 1 }), "");
  assert.equal(builderError({ ...initial, count: 30, minutes: 360 }), "");
  assert.ok(builderError({ ...initial, allowed: [] }));
  assert.match(builderError({ ...initial, allowed: [99] }, subtypeIndex(bankTasks)), /№99/);
  assert.match(
    builderError({ ...initial, subtypes: { 1: ["Нет такого"] } }, subtypeIndex(bankTasks)),
    /подтип/,
  );
});

test("Запрошенный размер сохраняется при прогнозе длиннее таймера и повторе единственного номера", () => {
  const settings = { ...initial, allowed: [4], count: 4, minutes: 1 };
  const [v] = run(settings);
  assert.equal(v.minutes, 24);
  assert.equal(variantProblem(v, settings), "");
  assert.deepEqual(
    v.tasks.map((t) => t.number),
    [4, 4, 4, 4],
  );
  assert.equal(new Set(v.tasks.map((t) => t.exact)).size, 4);
  assert.deepEqual(v.tasks, run({ ...settings, minutes: 360 })[0].tasks);
});

test("Квоты не заменяются задачами других номеров. Дефицит объясняется в разрезе номера", () => {
  const [v] = run(common, [], [pupil("А", ["1"], ["2"])]);
  assert.deepEqual(
    v.tasks.map((t) => t.number),
    [1, 4, 4, 4],
  );
  assert.match(variantProblem(v, common), /№1 × 1/);
  const [short] = run({ ...initial, count: 7 }, [], [pupil("А", ["1"], ["2"])]);
  assert.match(variantProblem(short, { ...initial, count: 7 }), /2/);
});

test("Словарь подтипов не считает копии, удалённая разметка и недоступный подтип не снимают фильтр", () => {
  const choices = [
    task(1, 1, null, { tags: ["шаблон:Условие Фано"] }),
    task(2, 1, "Условие Фано", { exact: "условие-1" }),
    task(3, 1, "Анализ", { legacy: true }),
    task(4, 1, null),
  ];
  const index = subtypeIndex(choices);
  assert.equal(subtypeOf(choices[0]), "Условие Фано");
  assert.deepEqual(
    [...index.get(1)],
    [
      ["Условие Фано", 1],
      ["", 1],
    ],
  );
  for (const [filters, size] of [
    [["Условие Фано"], 1],
    [["Анализ"], 0],
    [[""], 1],
    [[], 2],
  ]) {
    const settings = { ...initial, allowed: [1], subtypes: { 1: filters } };
    const [v] = run(settings, [], [pupil("А")], choices);
    assert.equal(v.tasks.length, size);
    assert.ok(v.tasks.every((t) => !t.legacy && (!filters.length || filters.includes(subtypeOf(t)))));
  }
});

test("Старая ошибка в подтипе не закрывается успехом в другом даже при общем навыке и скрытых тегах", () => {
  const old = task(111, 1, "Граф");
  const redacted = { ...old, subtype: undefined, tags: [] };
  const recent = task(112, 1, "Схема");
  const rows = [
    outcome("А", redacted, 8, 0),
    outcome("А", recent, 1, 1),
    outcome("Б", recent, 4, 0.5),
    outcome("Б", old, 1, 1),
  ];
  const students = [pupil("А"), pupil("Б")];
  const [a, b] = run({ ...initial, count: 2 }, rows, students);
  assert.deepEqual([a.slots[0].subtype, b.slots[0].subtype], ["Граф", "Схема"]);
  assert.deepEqual([a.slots[0].reason, b.slots[0].reason], ["Ошибка", "Часть баллов"]);
  assert.equal(a.slots[0].targeted, true);
  assert.equal(a.slots[0].last.id, old.id);
  assert.ok(a.slots[0].evidence && a.slots[0].candidates[0].rationale);
  assert.equal(a.tasks.filter((t) => t.number === 1).length, 2);
  assert.equal(b.tasks.length, 2);
});

test("Исключаются история, повторная попытка, заблокированная копия, незавершённая выдача и архив", () => {
  const pool = bankTasks.map((task, i) => (i === 6 ? { ...task, legacy: true } : task));
  pool.push(task(8, 4, "Сообщение", { exact: pool[0].exact }));
  const rows = [outcome("А", pool[0], 8), { ...outcome("А", pool[1], 5), number: 2 }];
  const [v] = run({ ...initial, count: 7 }, rows, [pupil("А", ["3"], ["4"])], pool);
  assert.deepEqual(new Set(v.tasks.map((t) => t.id)), new Set(["5", "6"]));
});

test("Перестановка освобождает общее условие для номера без другой доступной задачи", () => {
  const shared = [task(1, 1, "А"), task(2, 1, "А"), task(3, 4, "Б", { exact: "условие-1" })];
  const settings = { ...common, counts: { 1: 1, 4: 1 } };
  const [v] = run(settings, [], [pupil("А")], shared);
  assert.deepEqual(
    v.tasks.map((t) => t.id),
    ["2", "3"],
  );
  assert.equal(variantProblem(v, settings), "");
});

test("Ручная замена учитывает текущий номер, текст остальных позиций и личную историю", () => {
  const [v] = run(common);
  const alternatives = replacements(v, 0, common);
  const used = new Set(v.tasks.slice(1).map((t) => t.exact));
  for (const group of alternatives) {
    assert.equal(group.n, 1);
    assert.ok(group.candidates.every((c) => !used.has(c.task.exact)));
  }
  const replacement = alternatives.flatMap((g) => g.candidates).find((c) => c.task.id !== v.tasks[0].id);
  const edited = variant(v, [replacement.task.id, ...v.tasks.slice(1).map((t) => t.id)]);
  assert.equal(edited.changes, 1);
  assert.equal(edited.slots[0].stage, replacement.stage);
  assert.equal(edited.slots[0].subtype, subtypeOf(replacement.task));
  assert.equal(variantProblem(edited, common), "");
  assert.ok(replacements(v, 0, initial).some((g) => g.n === 4));
  const duplicate = variant(
    v,
    v.tasks.map((t, i) => (i === 1 ? v.tasks[0].id : t.id)),
  );
  assert.match(variantProblem(duplicate, common), /Повтор/);
  assert.ok(variantProblem(edited, { ...common, subtypes: { 1: ["отсутствует"] } }));
});

for (const kind of ["ege", "oge"]) {
  test("Новый подбор на всём демо-классе " + kind + " с таймером 37 минут и повторяющимися номерами", () => {
    const source = createPracticeDemo(kind);
    const { learned, history, bank } = preparePractice(guide, source.exam, source.bank, source.history, true);
    const index = subtypeIndex(bank.tasks);
    const numbers = learned.slice(0, 4);
    for (const mode of ["individual", "common"]) {
      const settings = {
        ...createBuilder(numbers, now),
        minutes: 37,
        distribution: mode,
        counts: Object.fromEntries(numbers.map((n, i) => [n, (i % 2) + 1])),
        count: 9,
      };
      const plans = rankPractice(history, source.exam.id, bank, settings);
      assert.equal(plans.length, kind === "ege" ? 25 : 21);
      assert.equal(builderError(settings, index), "");
      for (const plan of plans) {
        const v = variant(plan);
        assert.equal(variantProblem(v, settings), "");
        assert.equal(v.tasks.length, requestedCount(settings));
        assert.equal(new Set(v.tasks.map((t) => t.exact)).size, v.tasks.length);
        assert.ok(v.tasks.every((t) => numbers.includes(t.number) && !v.person.seen.includes(t.id)));
        assert.ok(v.slots.every((s) => s.subtype && s.evidence && s.candidates[0].rationale));
      }
    }
  });
}
