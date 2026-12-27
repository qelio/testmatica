import test from "node:test";
import assert from "node:assert/strict";
import {
  forecast,
  estimate,
  threshold,
  formats,
  scenario,
  examOf,
} from "../src/components/learning/forecast.ts";
function variant(i, score = 20, exam = "ege") {
  const date = Date.UTC(2026, 1, i + 1);
  return {
    id: String(i),
    name: "Тест " + i,
    assignment: String(i),
    kind: "test",
    number: 1,
    started: new Date(date).toISOString(),
    at: new Date(date + 7200000).toISOString(),
    size: formats[exam].max.length,
    tasks: formats[exam].max.map((max, j) => {
      const credit = Math.min(max, score) / max;
      score -= max * credit;
      return { id: i + "t" + j, number: j + 1, credit, answered: true, duration: 120000 };
    }),
  };
}
const make = (...scores) => scores.map((score, i) => variant(i, score));
test("Шкалы и минимальный первичный балл для недостижимой ровно цели", () => {
  assert.equal(threshold("ege", 81), 22);
  assert.equal(threshold("ege", 100), 29);
  assert.deepEqual(
    [3, 4, 5].map((x) => threshold("oge", x)),
    [5, 11, 17],
  );
  assert.equal(examOf({ exam: "ege", subject: "Математика" }), null);
  assert.throws(() => threshold("oge", 6));
});
test("Частичные баллы и округление на границе", () => {
  const papers = [0, 1, 2].map((i) => variant(i, 15, "oge"));
  papers[0].tasks[13].credit = 0.33;
  assert.equal(forecast(papers, "oge", 5).model.point, 15);
  assert.equal(forecast(make(26, 26, 26), "ege", 80).model.point, 26);
  papers[1].tasks[13].credit = 0.5;
  assert.equal(forecast(papers, "oge", 4).model, null);
});
test("Не считаем повторы, дубли номеров, смешанные работы, ДЗ, скрытые оценки, работы сверх лимита", () => {
  const data = Array.from({ length: 9 }, (_, i) => variant(i));
  data[1].number = 2;
  data[2].tasks[0].number = 2;
  data[3].size = 28;
  data[4].kind = "homework";
  data[5].tasks[0].credit = null;
  data[6].started = data[0].started;
  data[7].tasks = data[0].tasks;
  const f = forecast(data, "ege", 80);
  assert.deepEqual(f.omitted, { practice: 2, structure: 2, grading: 1, time: 1, repeat: 1 });
  assert.equal(f.model, null);
});
test("Прогноз до старта не видит позднюю проверку, следующую работу или будущую оценку", () => {
  const data = make(8, 12, 16, 20, 24, 27);
  data[0].tasks[0].marked = data[4].at;
  const f = forecast(data.reverse(), "ege", 80);
  assert.equal(f.checks.length, 2);
  assert.equal(f.checks[0].n, 3);
  assert.equal(f.checks[0].predicted.point, 16);
  assert.equal(f.checks[0].actual, 24);
  assert.equal(f.checks[1].n, 5);
  assert.equal(f.probCount, 1);
});
test("Нет вероятности по трём вариантам, нулевой и идеальный результат не обещают 0 и 100 процентов", () => {
  assert.equal(estimate([1, 1, 1], 1).chance, null);
  assert.equal(estimate([1, 1, 1, 1, 1], 1).chance, 6 / 7);
  assert.equal(estimate([0, 0, 0, 0, 0], 1).chance, 1 / 7);
});
test("Сценарий корректно меняет только выбранные номера, не меняет прогноз и не превышает максимум", () => {
  const f = forecast(make(25, 26, 27, 28, 29), "ege", 100);
  assert.equal(scenario(f, [26, 27, 27]).point, 29);
  assert.equal(f.model.point, 27);
  assert.equal(f.model.hits, 1);
  assert.equal(f.mae, 2);
  assert.equal(f.baseline, 1);
});
test("Предел истории и неполные интервалы", () => {
  const data = Array.from({ length: 15 }, (_, i) => variant(i, i < 3 ? 1 : 24));
  data.forEach((p) => (p.truncated = true));
  const f = forecast(data, "ege", 80);
  assert.equal(f.model.point, 24);
  assert.equal(f.complete, 15);
  assert.equal(f.plan, null);
  assert.equal(f.recent.length, 12);
});
test("План в секундах ограничен бюджетом, короткие задания не теряются", () => {
  const data = make(21, 22, 23, 24, 25);
  for (const paper of data) for (const t of paper.tasks) t.duration = t.number === 1 ? 41000 : 600000;
  const f = forecast(data, "ege", 80);
  assert.ok(f.plan[0] > 0 && f.plan[0] < 41000);
  assert.ok(f.plan.reduce((a, b) => a + b, 0) <= 225 * 60000);
  assert.ok(f.model.interval[0] > 0.56 && f.model.interval[0] < 0.57);
  assert.ok(f.model.interval[1] > 0.9999);
});
test("Ориентир строится по ошибкам отдельно от разброса, ограничен шкалой", () => {
  assert.equal(forecast(make(0, 1, 2, 3, 4, 5, 6), "ege", 80).band, null);
  const f = forecast(make(...Array(8).fill(29)), "ege", 80);
  assert.deepEqual(f.band, [28, 29]);
  assert.equal(f.model.lo, 29);
  assert.deepEqual(forecast(make(...Array(8).fill(0)), "ege", 80).band, [0, 1]);
});
