import test from "node:test";
import assert from "node:assert/strict";
import { readFields, writeFields, pasteFields } from "../src/lib/answer-fields.ts";

test("Пустые ячейки внутри таблицы не сдвигают значения после загрузки", () => {
  const values = ["", "0012", "", "", "-18", "0", "3", ""];
  assert.deepEqual(readFields(writeFields(values.concat("", ""), 2)), values);
  assert.equal(writeFields(["", "", "", ""], 2), "");
  assert.deepEqual(readFields("1 2\n3 4"), ["1", "2", "3", "4"]);
});

test("Вставка столбца, строки и прямоугольника без потери данных", () => {
  const cells = ["1", "2", "3", "4"];
  assert.deepEqual(pasteFields("01\r\n20\r\n", cells, 1, 2), ["1", "01", "3", "20"]);
  assert.deepEqual(pasteFields("10\t20\n30\t−40\n", cells, 0, 2), ["10", "20", "30", "-40"]);
  assert.deepEqual(pasteFields("10 20 30 40", cells, 0, 2), ["10", "20", "30", "40"]);
  assert.deepEqual(pasteFields("10\t\n\t40", cells, 0, 2), ["10", "", "", "40"]);
  assert.equal(pasteFields("10\t20", cells, 1, 2), null);
  assert.equal(pasteFields("a 2", cells, 1, 2), null);
  assert.equal(pasteFields("10 20 30", cells, 2, 2), null);
  assert.deepEqual(cells, ["1", "2", "3", "4"]);
});
