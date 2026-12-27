import test from "node:test";
import assert from "node:assert/strict";
import { rankPractice } from "../src/components/learning/practice-data.ts";
const task = (id, skill = "чётность", number = 9) => ({
  id,
  code: id,
  exact: id,
  family: id,
  number,
  level: 1,
  tags: ["навык:" + skill],
});
const student = (id) => ({ id, seen: [1] });
const options = {
  count: 2,
  allowed: [9, 14],
  goal: 80,
  seed: 1,
  now: Date.UTC(2026, 1, 1),
  strategy: "errors",
};
const row = (student, correct = false) => ({
  student,
  number: 1,
  at: "2026-01-30",
  tasks: [{ exam_id: "e", number: 9, id: 1, correct, answered: true }],
});
test("При ошибке возвращаем навык, исключаем прежнее условие, распределяем равные варианты", () => {
  const bank = {
    tasks: [
      task(1),
      { ...task(2), exact: 1 },
      task(3, "среднее"),
      task(4),
      task(5),
      task(6, "числа", 14),
      task(7, "граф", 1),
    ],
    known: { 1: task(1) },
    students: [student("a"), student("b")],
  };
  const run = () => rankPractice({ rows: [row("a"), row("b")] }, "e", bank, options);
  const plans = run();
  assert.deepEqual(plans, run());
  assert.deepEqual(new Set(plans.map((p) => p.assigned[0].candidates[0].task.id)), new Set([4, 5]));
  for (const p of plans) {
    assert.deepEqual(
      p.assigned.map((x) => x.n),
      [9, 14],
    );
    assert.deepEqual(p.assigned[0].candidates[0].shared, ["чётность"]);
    assert.equal(p.assigned[1].reason, "Диагностика");
    assert.equal(p.assigned[0].candidates.length, 3);
  }
});
test("Без оценки нет ошибки, вторая попытка не учитывается, дубликат под другим номером исключается", () => {
  const bank = {
    students: [student("a")],
    known: {},
    tasks: [task(2), { ...task(3, "числа", 14), exact: 2 }],
  };
  const [p] = rankPractice({ rows: [row("a", null), { ...row("a"), number: 2 }] }, "e", bank, options);
  assert.equal(p.assigned.length, 1);
  assert.ok(p.ranked.every((x) => x.rate === null && !x.wrong));
});
