import test from "node:test";
import assert from "node:assert/strict";
import guide from "../src/components/learning/practice-guide.json" with { type: "json" };
import { createPracticeDemo } from "../src/app/demo-learning/practice/fixtures.ts";
import { rankPractice } from "../src/components/learning/practice-data.ts";
import { preparePractice, variant, commonNeeds } from "../src/components/learning/practice-support.ts";

test("Справочник покрывает 27 и 16 позиций, все связи основ разрешимы и нет циклов", () => {
  const keys = ["e", "o"].flatMap((key, i) => Array.from({ length: i ? 16 : 27 }, (_, j) => key + (j + 1)));
  assert.deepEqual(Object.keys(guide.numbers).sort(), keys.sort());
  function walk(id, visited = []) {
    assert.ok(!visited.includes(id), id);
    const skill = guide.skills[id];
    assert.ok(skill?.probe && skill.name, id);
    for (const parent of skill.parents) walk(parent, [...visited, id]);
  }
  for (const id in guide.skills) walk(id);
  for (const item of Object.values(guide.numbers)) {
    assert.ok(item.minutes > 0 && item.base.length && item.transfer && item.error);
    for (const id of item.base) walk(id);
  }
});

test("Защита от смешения старых форматов и от переноса справочника в другие предметы", () => {
  const { exam, bank, history } = createPracticeDemo("ege");
  const make = (number, kind, skills) => ({
    ...bank.tasks[0],
    number,
    kind,
    skills,
    id: kind + number + skills.join(),
  });
  const tasks = [
    make(12, "text", ["замена подстрок"]),
    make(27, "text", ["отбор пар"]),
    make(27, "text", []),
    make(27, "text", ["кластеризация"]),
  ];
  const source = { ...bank, tasks, known: {} };
  const row = {
    ...history.rows[0],
    student: bank.students[0].id,
    number: 1,
    tasks: [{ id: "old", number: 27, exam_id: exam.id }],
  };
  const result = preparePractice(guide, exam, source, { ...history, rows: [row] });
  assert.equal(result.archived, 2);
  assert.equal(result.unknown, 1);
  assert.deepEqual(result.available, [27]);
  assert.deepEqual(result.learned, []);
  assert.equal(preparePractice(guide, { ...exam, subject_name: "Математика" }, source, history).bank, source);
  const oge = preparePractice(
    guide,
    { ...exam, kind: "oge" },
    {
      ...bank,
      tasks: [make(15, "code", []), make(16, "robot", []), make(15, "robot", []), make(16, "code", [])],
    },
    history,
  );
  assert.equal(oge.archived, 2);
  assert.deepEqual(oge.available, [15, 16]);
});

for (const kind of ["ege", "oge"])
  test(kind + " · все ученики, пять бюджетов времени, проверка повтора и групп", () => {
    const demo = createPracticeDemo(kind);
    const { bank, history, learned } = preparePractice(guide, demo.exam, demo.bank, demo.history);
    assert.ok(learned.length > 1);
    for (const minutes of [10, 15, 45, 90, 235]) {
      const options = {
        count: learned.length,
        goal: 80,
        allowed: learned,
        seed: 1,
        now: Date.UTC(2026, 10, 7),
        minutes,
        strategy: "balanced",
      };
      const plans = rankPractice(history, demo.exam.id, bank, options);
      assert.equal(plans.length, kind === "ege" ? 25 : 21);
      for (const plan of plans) {
        const v = variant(plan);
        assert.ok(v.minutes <= minutes);
        assert.ok(v.tasks.length);
        assert.equal(new Set(v.tasks.map((t) => t.number)).size, v.tasks.length);
        assert.equal(new Set(v.tasks.map((t) => t.exact)).size, v.tasks.length);
        assert.ok(
          v.tasks.every((t) => learned.includes(t.number) && !plan.person.seen.includes(t.id) && !t.legacy),
        );
        assert.equal(
          variant(
            plan,
            v.tasks.map((t) => t.id),
          ).changes,
          0,
        );
        assert.throws(() => variant(plan, ["unknown"]), /устарел/);
      }
      if (minutes === 45) {
        const groups = commonNeeds(plans);
        assert.ok(groups.length);
        for (const g of groups)
          for (const id of g.people) {
            const slot = plans.find((p) => p.person.id === id).ranked.find((s) => s.n === g.n);
            assert.ok(
              slot.wrong && slot.last.answered && slot.candidates.some((c) => c.shared.includes(g.focus)),
            );
          }
      }
    }
  });
