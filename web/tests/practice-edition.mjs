// Проверяем весь редакционный комплект в памяти. API и его постраничный отбор проверяются отдельно.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  createBuilder,
  preparePractice,
  variant,
  variantProblem,
} from "../src/components/learning/practice-support.ts";
import { rankPractice } from "../src/components/learning/practice-data.ts";
import guide from "../src/components/learning/practice-guide.json" with { type: "json" };
const path = process.env.TESTMATICA_EDITION_MANIFEST;
// Можно подать манифест из архива через стандартный ввод в одном процессе Node.
const manifest = path ? JSON.parse(readFileSync(path, "utf8")).rows : [];
function key(s) {
  return createHash("sha256").update(s).digest("hex");
}

for (const [kind, count] of [
  ["ege", 27],
  ["oge", 16],
]) {
  test(
    kind + " · 25 учеников получают 100 полных вариантов без повторов, сто первый не формируется",
    { skip: !path },
    () => {
      const rows = manifest.filter((r) => r.key.startsWith(kind + "-"));
      const tasks = rows.map(({ key: id, task, skills, family }, i) => ({
        id,
        number: Number(id.split("-")[1]),
        code: i + 1,
        kind: task.type,
        level: task.difficulty,
        family: key(family),
        subtype: family,
        exact: key(task.statement.normalize("NFC").trim().replace(/\s+/gu, " ")),
        skills,
        tags: [],
        topic: null,
        source: "author",
        title: task.title,
        mine: false,
      }));
      const students = Array.from({ length: 25 }, (_, i) => ({
        id: String(i),
        name: "Ученик " + (i + 1),
        seen: [],
      }));
      const exam = { id: kind, kind, subject_name: "Информатика" };
      const { bank, history, available, unknown, archived } = preparePractice(
        guide,
        exam,
        { students, tasks, known: {} },
        { rows: [] },
      );
      assert.equal(available.length, count);
      assert.equal(unknown + archived, 0);
      const settings = createBuilder(available, Date.UTC(2026, 11, 27));
      const firstSubtype = tasks[0].subtype;
      const selection = { ...settings, count: 30, minutes: 1, subtypes: { 1: [firstSubtype] } };
      for (const plan of rankPractice(history, kind, bank, selection)) {
        const v = variant(plan);
        assert.equal(variantProblem(v, selection), "");
        assert.equal(v.tasks.length, 30);
        assert.ok(v.tasks.some((t) => t.number === 1));
        assert.ok(v.tasks.every((t) => t.number !== 1 || t.subtype === firstSubtype));
        assert.ok(v.minutes > selection.minutes);
      }
      const unique = students.map(() => new Set());
      for (let step = 0; step <= 100; step++) {
        const plans = rankPractice(history, kind, bank, {
          ...settings,
          distribution: "common",
          seed: step,
        });
        assert.equal(plans.length, 25);
        for (const { person, assigned } of plans) {
          assert.equal(assigned.length, step === 100 ? 0 : count);
          assert.equal(new Set(assigned.map((s) => s.n)).size, assigned.length);
          for (const s of assigned) {
            const t = s.candidates[0].task;
            const set = unique[Number(person.id)];
            assert.ok(!set.has(t.exact));
            set.add(t.exact);
            person.seen.push(t.id);
          }
        }
      }
      assert.ok(unique.every((s) => s.size === 100 * count));
    },
  );
}
