import test from "node:test";
import assert from "node:assert/strict";
import { passportStats, route } from "../src/components/learning/passport-data.ts";
import { rankPractice } from "../src/components/learning/practice-data.ts";
function row(student, correct, id = "t", exam_id = "e", ms = 1000) {
  return {
    number: 1,
    at: "2026-04-01",
    student,
    tasks: [
      {
        number: 9,
        exam_id,
        id,
        correct,
        answered: true,
        ms,
        tools: ["Excel", "Excel"],
        methods: ["filter"],
        correction: "formula",
      },
    ],
  };
}
test("Паспорт считает первый результат, отдельно хранит пропуск и непроверенную работу", () => {
  const rows = [
    row(1, false),
    row(1, true),
    row(2, true),
    row(3, true),
    row(4, true),
    row(5, true),
    row(6, null),
    row(7, true, "t", "o"),
    { ...row(8, true), number: 2 },
  ];
  const stats = passportStats({ rows }, "e")("t", 9);
  assert.equal(stats.count, 6);
  assert.equal(stats.graded, 5);
  assert.equal(stats.correct, 4);
  assert.equal(stats.difficulty, "Базовая");
  assert.equal(stats.time, 1000);
  assert.deepEqual(stats.tools, [["Excel", 6]]);
  assert.deepEqual(stats.methods, [["formula", 6]]);
  const skip = row(9, null);
  Object.assign(skip.tasks[0], { answered: false, credit: 0 });
  const missed = passportStats({ rows: [skip] }, "e")("t", 9);
  assert.equal(missed.omitted, 1);
  assert.equal(missed.graded, 1);
  assert.equal(missed.timed, 0);
});
test("При малой выборке используем время номера без переноса оценок", () => {
  const rows = Array.from({ length: 5 }, (_, i) => row(i, true, "x" + i, "e", (i + 1) * 1000));
  const s = passportStats({ rows }, "e")("x0", 9);
  assert.equal(s.exact, false);
  assert.equal(s.time, 3000);
  assert.equal(s.difficulty, "Мало данных");
  assert.equal(passportStats({ rows: rows.slice(0, 4) }, "e")("y", 9).time, null);
  assert.equal(route({ kind: "ege", subject_name: "Математика" }, 9), undefined);
});
test("После ошибки подбираем новое условие по автоматически определённым навыкам без тегов", () => {
  const t = { number: 9, level: 1, skills: ["чётность"], source: "model", tags: [] };
  const bank = {
    known: { t: { ...t, id: "t", exact: "a", family: "a" } },
    students: [{ id: 1, seen: ["t"] }],
    tasks: [
      { ...t, id: "b", code: 1, exact: "b", family: "b", skills: ["среднее арифметическое"] },
      { ...t, id: "c", code: 2, exact: "c", family: "c" },
    ],
  };
  const [plan] = rankPractice({ rows: [row(1, false)] }, "e", bank, {
    count: 1,
    goal: 80,
    allowed: [9],
    seed: 0,
    now: Date.UTC(2026, 3, 2),
    strategy: "errors",
  });
  assert.equal(plan.assigned[0].candidates[0].task.id, "c");
});
