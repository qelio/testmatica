import test from "node:test";
import assert from "node:assert/strict";
import { measure } from "../src/components/learning/control-metrics.ts";
test("Подмена чата поиском меняет две категории, но сохраняет общий сигнал", () => {
  const cases = [
    { label: "ai_chat", predicted: "search" },
    { label: "normal", predicted: "ai_chat" },
    { label: "ai_chat", predicted: "uncertain" },
    { label: "normal", predicted: "normal" },
  ];
  const m = measure(cases);
  assert.deepEqual([m.tp, m.fp, m.fn, m.tn, m.exact, m.abstained], [1, 1, 1, 1, 1, 1]);
  assert.equal(m.f1, 0.5);
  assert.equal(m.fpr, 0.5);
  assert.equal(measure(cases, "ai_chat").fn, 2);
  assert.equal(measure(cases, "search").fp, 1);
});
test("Разметка без эталона и незаконченная серия не дают процентов", () => {
  const m = measure([
    { label: "unreadable", predicted: "normal" },
    { label: "uncertain", predicted: "solutions" },
    { label: null },
    { label: "normal" },
  ]);
  assert.equal(m.excluded, 4);
  assert.deepEqual([m.precision, m.recall, m.fpr, m.f1], [null, null, null, null]);
});
