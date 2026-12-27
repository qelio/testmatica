// Проверяет подбор по готовым меткам. Успех и ошибка смоделированы, ответы учеников не используются.
// Из корня проекта: TESTMATICA_ATLAS=/путь/к/bank.csv node --test web/tests/practice-atlas.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankPractice } from "../src/components/learning/practice-data.ts";
import { preparePractice } from "../src/components/learning/practice-support.ts";

const source = process.env.TESTMATICA_ATLAS;
const guide = JSON.parse(
  readFileSync(new URL("../src/components/learning/practice-guide.json", import.meta.url), "utf8"),
);

function load(path) {
  // Формат выгрузки атласа от 27.12.2026. Смена формата требует пересмотра проверки.
  const [header, ...lines] = readFileSync(path, "utf8")
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split(/\r?\n/);
  const fields = header.split(";");
  assert.equal(fields[6], "Гипотезы по условию");
  assert.equal(fields[10], "Код каркаса");
  const groups = new Map();
  for (const line of lines) {
    const row = line.split(";");
    assert.equal(row.length, fields.length);
    if (row[1] !== "Основная") continue;
    const [exam, n] = row[0].split(" №");
    const kind = exam === "ЕГЭ" ? "ege" : "oge";
    const key = kind[0] + n;
    assert.ok(guide.numbers[key]);
    if (!groups.has(key)) groups.set(key, { kind, number: +n, tasks: [] });
    groups.get(key).tasks.push({
      id: row[2],
      code: +row[2],
      number: +n,
      family: row[10],
      exact: row[2],
      skills: row[6] ? row[6].split(", ") : [],
      tags: [],
      topic: null,
      source: "rules",
    });
  }
  assert.equal(groups.size, 43);
  return [...groups.values()];
}

function check(groups, credit, varied) {
  const count = {
    total: 0,
    archived: 0,
    unknown: 0,
    unlabeled: 0,
    adjacent: 0,
    matched: 0,
    fresh: 0,
    easier: 0,
  };
  for (const group of groups) {
    const { kind, number } = group;
    // В выгрузке нет измеренной сложности. Второй прогон моделирует три уровня.
    const tasks = group.tasks.map((t) => ({ ...t, level: varied ? 1 + (t.code % 3) : 1 }));
    const students = tasks.map((t) => ({ id: "s" + t.id, seen: [t.id] }));
    const bank = { tasks, known: Object.fromEntries(tasks.map((t) => [t.id, t])), students };
    const rows = tasks.map((t, i) => ({
      assignment: "вариант",
      student: students[i].id,
      number: 1,
      at: "2026-12-10",
      tasks: [
        { id: t.id, number, exam_id: kind, passport: t, credit, correct: Boolean(credit), answered: true },
      ],
    }));
    const data = preparePractice(guide, { id: kind, kind, subject_name: "Информатика" }, bank, { rows });
    const results = rankPractice(data.history, kind, data.bank, {
      now: Date.UTC(2026, 11, 15),
      allowed: [number],
      count: 1,
      seed: 0,
      goal: 80,
      strategy: "balanced",
    });
    count.total += tasks.length;
    count.archived += data.archived;
    count.unknown += data.unknown;
    for (const [i, result] of results.entries()) {
      const t = data.bank.tasks[i];
      if (t.legacy) continue;
      const slot = result.assigned[0];
      const picked = slot.candidates[0];
      assert.notEqual(picked.task.id, t.id);
      assert.ok(!picked.task.legacy);
      if (!t.skills.length) {
        count.unlabeled++;
        continue;
      }
      const specific = t.skills.filter((x) => !t.common.includes(x));
      const keys = specific.length ? specific : t.skills;
      const alternatives = data.bank.tasks.filter(
        (other) => other.id !== t.id && !other.legacy && other.skills.some((x) => keys.includes(x)),
      );
      if (!alternatives.length) {
        count.adjacent++;
        assert.equal(picked.stage, "Смежная задача");
        continue;
      }
      assert.ok(keys.includes(slot.focus) && picked.task.skills.includes(slot.focus), kind + " " + t.id);
      count.matched++;
      const fresh = alternatives.filter((x) => x.family !== t.family && x.skills.includes(slot.focus));
      if (!fresh.length) continue;
      if (picked.task.family !== t.family) {
        count.fresh++;
        continue;
      }
      assert.ok(varied && !credit && fresh.every((x) => x.level > picked.task.level), kind + " " + t.id);
      count.easier++;
    }
  }
  return count;
}

test(
  "Атлас 2026 · после ошибки и успеха проверяем целевое действие и смену шаблона",
  { skip: source ? false : "Укажите путь к bank.csv в TESTMATICA_ATLAS" },
  (t) => {
    const groups = load(source);
    for (const varied of [false, true])
      for (const credit of [0, 1]) {
        const counts = check(groups, credit, varied);
        t.diagnostic(JSON.stringify({ varied, credit, ...counts }));
        assert.equal(counts.total, 3033);
        assert.equal(counts.archived + counts.unknown, 39);
        assert.equal(counts.matched, 2950);
        assert.equal(counts.fresh + counts.easier, 2946);
        assert.equal(
          counts.unlabeled + counts.adjacent + counts.matched + counts.archived + counts.unknown,
          counts.total,
        );
      }
  },
);
