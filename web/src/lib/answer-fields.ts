export type AnswerLayout = "pair" | "files" | "pairs" | "column";

export const columns = (layout: AnswerLayout) => (layout === "column" ? 1 : 2);
export const variable = (layout: AnswerLayout) => layout === "column" || layout === "pairs";

// Пропуск внутри заполненной таблицы не должен сдвигать следующие значения.
export function readFields(value: string) {
  return value
    .trim()
    .split(/\s+/)
    .map((v) => (v === "—" ? "" : v));
}

export function writeFields(fields: string[], width: number) {
  const values = fields.slice();
  while (values.length && !values.at(-1)) values.pop();
  if (!values.length) return "";
  while (values.length % width) values.push("");
  return values.map((v, i) => (i ? (i % width ? "\t" : "\n") : "") + (v || "—")).join("");
}

export function pasteFields(text: string, cells: string[], start: number, width: number) {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  const matrix = lines.map((line) =>
    line.includes("\t") ? line.split("\t").map((s) => s.trim()) : line.trim().split(/[ ,;&]+/),
  );
  const result = cells.slice();
  for (const [r, row] of matrix.entries()) {
    if ((matrix.length > 1 || text.includes("\t")) && row.length + (start % width) > width) return null;
    for (const [c, value] of row.entries()) {
      const index = start + r * width + c;
      const clean = value.replace(/^−/, "-");
      if (index >= result.length || (clean && !/^[+-]?\d+$/.test(clean))) return null;
      result[index] = clean;
    }
  }
  return result;
}
