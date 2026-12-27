import { test } from "node:test";
import assert from "node:assert/strict";
import { subtypeStats } from "../src/components/learning/subtype-stats.ts";
import { examUrl, followUp, selectionFrom } from "../src/components/learning/exam-links.ts";

const fact = (student, i, correct, extra = {}) => ({
  student,
  correct,
  answered: true,
  ms: i * 1000,
  work: "work-" + i,
  at: new Date(i * 10000).toISOString(),
  number: 4,
  subtype: "кратчайший код",
  ...extra,
});
test("Различаем подтипы, пропуски и ответы на проверке, сохраняем все задания одного номера", () => {
  const rows = subtypeStats([
    fact("А", 1, false),
    fact("А", 2, true),
    fact("А", 2, true),
    fact("Б", 1, null),
    fact("В", 1, null, { answered: false, ms: null }),
    fact("Г", 1, true),
    fact("Г", 1, false),
    fact("Г", 1, false),
    fact("Д", 1, false, { subtype: "бюджет на передачу" }),
    fact("Е", 2, true, { subtype: null }),
    fact("Ж", 3, false, { number: 5 }),
  ]);
  assert.equal(rows.length, 4);
  const x = rows[0];
  assert.deepEqual(x.recipients, ["В", "Г"]);
  assert.deepEqual(
    [x.right, x.graded, x.pending, x.skipped, x.people, x.total, x.median],
    [3, 6, 1, 1, 4, 8, 1000],
  );
  assert.equal(x.delta, null);
});
test("Динамика сравнивает одних и тех же учеников, усредняет внутри работы, не считает пересдачу новой работой", () => {
  const [row] = subtypeStats([
    fact("А", 4, true),
    fact("А", 1, false),
    fact("А", 1, false),
    fact("А", 2, false),
    fact("А", 3, true),
    fact("А", 3, false),
    fact("Б", 1, true),
    fact("Б", 2, false),
    fact("Б", 3, false),
    fact("Б", 4, true, { work: "work-3" }),
  ]);
  assert.equal(row.delta, 75);
  assert.equal(row.pairs, 1);
  assert.deepEqual(row.recipients, []);
});
test("Переход сохраняет экзамен, группу, номер, подтип и уникальных получателей", () => {
  const link = followUp("g", "e", 4, ["s1", "s2", "s1"], "слова & цифры + %");
  const params = Object.fromEntries(new URL(link, "http://localhost").searchParams);
  assert.deepEqual(selectionFrom(params), {
    numbers: [4],
    students: ["s1", "s2"],
    subtypes: { 4: ["слова & цифры + %"] },
  });
  assert.equal(selectionFrom({ ...params, groupId: undefined }), null);
  assert.equal(selectionFrom({ ...params, recipients: "" }), null);
  assert.equal(selectionFrom({}), undefined);
  assert.equal(examUrl("class", "g", "e"), "/dashboard/exams?view=class&groupId=g&examId=e");
});
