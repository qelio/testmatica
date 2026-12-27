import test from "node:test";
import assert from "node:assert/strict";
import { summarize, examKey } from "../src/components/learning/class-data.ts";
const base = {
  number: 1,
  exam: "ege",
  exam_id: "e",
  subject: "Информатика",
  answered: true,
  ms: 100,
  correct: true,
  returns: 0,
};
const opts = { exam: examKey(base), first: true, count: 0, kind: "" };
function sample() {
  const works = ["w1", "w2", "w3", "w4"].map((id) => ({ id, kind: "test", members: ["a", "b", "c"] }));
  const rows = works.map(({ id }, i) => ({
    student: "a",
    assignment: id,
    number: 1,
    tasks: [{ ...base, correct: i >= 2 }],
  }));
  return { works, rows, students: ["a", "b", "c"].map((id) => ({ id, name: id })) };
}
test("Изменение считается по одинаковым ученикам и типам, без подмены состава", () => {
  const data = sample();
  data.rows.push({ student: "b", assignment: "w4", number: 1, tasks: [{ ...base, correct: false }] });
  data.rows[0].tasks.push({ ...base, number: 2 });
  const s = summarize(data, opts);
  assert.equal(s.summary.delta, 100);
  assert.equal(s.summary.pairs, 1);
  assert.equal(s.students[2].summary.rate, null);
  assert.equal(s.columns[0].eligible, 1);
  assert.equal(summarize(data, { ...opts, count: 1 }).summary.delta, null);
});
test("Не смешиваются экзамены, чужие работы, повторы и задания без оценки", () => {
  const data = sample();
  data.rows[0].tasks = [
    { ...base, correct: null, answered: false, ms: null, returns: null },
    { ...base, exam_id: "other" },
  ];
  data.rows.push({ ...data.rows[3], number: 2 }, { ...data.rows[2], student: "stranger" });
  const s = summarize(data, opts);
  assert.equal(s.summary.graded, 3);
  assert.equal(s.summary.skipped, 1);
  assert.equal(s.summary.timed, 3);
  assert.equal(summarize(data, { ...opts, first: false }).summary.graded, 4);
  assert.equal(summarize(data, { ...opts, kind: "live" }).students.length, 0);
});
test("Стабильность требует три разных оценённых работы, пропуски не дают фиктивный ноль", () => {
  const data = sample();
  data.rows = data.rows.slice(2);
  data.rows[0].tasks = Array(4).fill({ ...base, ms: null, returns: null });
  const s = summarize(data, opts);
  assert.equal(s.columns[0].eligible, 0);
  assert.equal(s.byWork[0].summary.typical, null);
  assert.equal(s.byWork[0].summary.returns, null);
  assert.equal(s.summary.typical, 100);
});

test("Нечётное окно сохраняет раннюю работу только в сводке, повторы не меняют вес типа", () => {
  const data = sample();
  data.rows[1].tasks = [
    { ...base, correct: false },
    { ...base, correct: false },
    { ...base, number: 2 },
  ];
  data.rows[2].tasks = [{ ...base }, { ...base, number: 2, correct: false }];
  data.rows = data.rows.slice(0, 3);
  const s = summarize(data, opts);
  assert.deepEqual(
    s.byWork.map((x) => x.period),
    ["—", "Раньше", "Сейчас"],
  );
  assert.equal(s.summary.graded, 6);
  assert.equal(s.summary.pairs, 2);
  assert.equal(s.summary.delta, 0);
});

test("Класс из 35 учеников, 60 работ, 27 типов и 56 700 решений", () => {
  const students = Array.from({ length: 35 }, (_, i) => ({ id: String(i), name: "Ученик " + i }));
  const works = Array.from({ length: 60 }, (_, i) => ({ id: String(i), members: students.map((s) => s.id) }));
  const rows = works.flatMap((w) =>
    students.map((s) => ({
      assignment: w.id,
      number: 1,
      student: s.id,
      tasks: Array.from({ length: 27 }, (_, j) => ({
        ...base,
        number: j + 1,
        correct: (+s.id + j + +w.id) % 5 !== 0,
        tools: ["Excel"],
        ms: 25000 + j * 3000,
        returns: j % 3,
        position: j + 1,
      })),
    })),
  );
  const view = summarize({ students, works, rows }, opts);
  assert.equal(view.summary.graded, 56700);
  assert.equal(view.summary.pairs, 945);
  assert.equal(view.summary.delta, 0);
  assert.equal(view.summary.rate, 80);
  assert.ok(view.columns.every((x) => x.stable === 35 && x.review === 0));
});
