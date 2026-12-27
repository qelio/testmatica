import test from "node:test";
import assert from "node:assert/strict";
import {
  series,
  summary,
  compare,
  peerComparison,
  paceChange,
  middle,
} from "../src/components/learning/profile-data.ts";
const row = (index, ms = 120000, task = {}, extra = {}) => ({
  id: String(index),
  assignment: String(index),
  kind: "test",
  number: 1,
  visits: [["a", 0, ms]],
  tasks: [{ id: "a", number: 9, answered: true, correct: true, duration: ms, ...task }],
  ...extra,
});
test("Время отсутствует или усечено, скрытые результаты не попадают в знаменатель", () => {
  const { entries } = series([
    row(0, 0, { correct: null }),
    row(1, 1111, {}, { truncated: true }),
    row(2, null, { correct: false }),
  ]);
  const r = summary(entries);
  assert.equal(r.timed, 0);
  assert.equal(r.typical, null);
  assert.equal(r.rate, 50);
  assert.equal(r.graded, 2);
  assert.equal(entries[1].returns, null);
  assert.equal(summary([]).returns, null);
  assert.equal(middle([null, 2, 5, undefined]), 3.5);
});
test("Разрыв одного посещения не считается возвратом, задания одного номера сохраняются отдельно", () => {
  const a = row(1);
  a.tasks.push({ ...a.tasks[0], id: "b" });
  a.visits = [
    ["a", 0, 2],
    ["a", 4, 6],
    ["b", 6, 9],
    ["a", 9, 13],
  ];
  const { entries, routes, grouped } = series([a]);
  assert.deepEqual(
    entries.map((e) => e.returns),
    [1, 0],
  );
  assert.deepEqual(
    entries.map((e) => e.position),
    [1, 2],
  );
  assert.deepEqual(
    routes[0].order.map((t) => t.id),
    ["a", "b", "a"],
  );
  assert.equal(grouped.get("9").length, 2);
});
test("Равные соседние периоды не включают лишнее раннее решение", () => {
  const { entries } = series([row(0, 10000), row(1, 120000, { correct: false }), row(2, 60000)]);
  const c = compare(entries, 3, 5);
  assert.equal(c.span, 1);
  assert.equal(c.delta, 100);
  assert.equal(c.speed, -50);
  assert.equal(compare([entries[2]], 3, 5).delta, null);
  assert.equal(compare([entries[2]], 3, 5).speed, null);
  assert.equal(summary(series([row(0, 1000), row(1, 3000), row(2, 120000)]).entries).spread, 2000);
});
test("Сравнение с классом только по полным парам", () => {
  const { entries } = series([
    row(0),
    row(1, 50000, { peers: { duration: 100000, timed: 7 } }),
    row(2, 0, { peers: { graded: 5, correct: 2 } }),
  ]);
  assert.deepEqual(peerComparison(entries), { graded: 1, timed: 1, delta: 60, speed: -50 });
  assert.equal(peerComparison([]).speed, null);
});
test("Смена темпа требует четырёх предыдущих назначений одного вида", () => {
  const a = [row(0), row(1), row(2), row(3), row(4, 240000)];
  assert.equal(paceChange(series(a).entries).diff, 120000);
  for (const extra of [{ kind: "homework" }, { assignment: "3" }, { truncated: true }]) {
    assert.equal(
      paceChange(
        series([...a.slice(0, 3), row(3, 120000, {}, extra.assignment ? { assignment: "2" } : extra), a[4]])
          .entries,
      ),
      null,
    );
  }
  assert.equal(paceChange(series([...a.slice(0, 4), row(4, 145000)]).entries), null);
});
test("Пропуск прерывает серию, ошибки не увеличивают лучший результат", () => {
  const entries = series(
    [true, true, null, true, false, false, false].map((correct, i) => row(i, 1000, { correct })),
  ).entries;
  const stats = summary(entries);
  assert.equal(stats.best, 2);
  assert.equal(stats.streak, 3);
  assert.equal(summary(entries.slice(0, 3)).streak, 0);
});
