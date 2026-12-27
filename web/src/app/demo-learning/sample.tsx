"use client";
import { useState } from "react";
import { HistoryView } from "@/components/learning/history";
import type { Item, Row } from "@/components/learning/types";

function fixture(large: boolean): Row[] {
  return Array.from({ length: large ? 300 : 14 }, (_, i) => {
    const oge = !large && i >= 10;
    const numbers = large
      ? Array.from({ length: 27 }, (_, j) => j + 1)
      : oge
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
        : [1, 2, 3, 4, 5, 7, 9, 11, 14, 18, 22];
    const visits: Row["visits"] = [];
    let at = 0;
    const tasks: Item[] = numbers.map((n, j) => {
      const seconds =
        n === 9 && !large
          ? [872, 761, 712, 561, 463, 342, 360, 318, 351, 295, 390, 362, 288, 251][i]
          : Math.floor((102 + ((n * 63 + i * 37) % 233) + n * 11) * (1.22 - (i % 10) * 0.042));
      const id = i + "-" + j,
        duration = (i === 9 && n === 18 ? 924 : seconds) * 1000;
      const sheet = [3, 9, 18, 22].includes(n) && !(n === 9 && i > 2);
      const tool =
        large && (i + j) % 3 === 0
          ? "PyCharm"
          : sheet
            ? "Excel"
            : n === 1
              ? "Paint"
              : n === 7
                ? "Калькулятор"
                : i < 3
                  ? "IDLE"
                  : "VS Code";
      const method = sheet
        ? "formula"
        : n === 1
          ? "graph"
          : n === 7
            ? "calculation"
            : n === 9
              ? "sets"
              : "loop";
      const frames = 12 + ((j * 13 + i) % 58);
      return {
        id,
        pos: j + 1,
        number: n,
        exam: oge ? "oge" : "ege",
        exam_id: oge ? "o" : "e",
        subject: "Информатика",
        title: n === 9 ? "Обработка строк таблицы" : "Задание №" + n,
        duration,
        peers: {
          timed: 17 + (j % 4),
          duration: (120 + n * 12 + ((j * 33 + i * 19) % 205)) * 1000,
          graded: 21,
          correct: 10 + ((n * 7 + i * 3) % 11),
        },
        intervals: [],
        answered: true,
        correct: n === 18 && i >= 8 ? false : n === 9 ? ![0, 3].includes(i) : (i * 7 + j * 3) % 11 > 1,
        changes: 1 + ((i + j) % 3),
        saves: 2 + ((i + j) % 3),
        files: 0,
        correction: null,
        visual: {
          frames,
          readable: frames - 1,
          observations: [
            {
              tool,
              method,
              at: 0,
              snippet: sheet ? "=СЧЁТЕСЛИ(A1:F1;A1)" : n === 9 ? "values = set(row)" : "",
            },
          ],
        },
      };
    });
    const order = [...tasks];
    if (i > 2) [order[2], order[5]] = [order[5], order[2]];
    for (const [j, t] of order.entries()) {
      const end = at + t.duration! - ((i + j) % 4 === 0 ? 24000 : 0);
      t.intervals.push([at, end]);
      visits.push([t.id, at, end]);
      t.first = end - 24000;
      t.last = end - 2000;
      t.visual!.observations[0].at = at + 30000;
      at = end;
    }
    for (const t of order)
      if (t.duration! > t.intervals[0][1] - t.intervals[0][0]) {
        t.intervals.push([at, at + 24000]);
        visits.push([t.id, at, at + 24000]);
        at += 24000;
        t.last = at - 1000;
      }
    if (i === 1 || i === 5) {
      for (const task of tasks) task.visual = null;
    }
    if (i === 4) {
      tasks[2].correction = "Разбор вручную";
      tasks[2].visual = null;
    }
    if (i === 1) {
      tasks[4].answered = false;
      tasks[4].correct = null;
      delete tasks[4].changes;
      delete tasks[4].saves;
      delete tasks[4].first;
      delete tasks[4].last;
    }
    for (const t of tasks) t.credit = t.correct ? 1 : 0;
    return {
      size: tasks.length,
      started: new Date(
        (large ? Date.UTC(2026, 0, i + 1, 10) : Date.UTC(oge ? 2025 : 2026, 8, 5 + (i % 10) * 10, 10)) - at,
      ).toISOString(),
      id: "r" + i,
      assignment: "a" + i,
      name: "Вариант " + ((large ? i : i % 10) + 1),
      kind: i % 3 === 0 && i !== 9 ? "homework" : "test",
      at: large
        ? new Date(Date.UTC(2026, 0, i + 1, 10)).toISOString()
        : new Date(Date.UTC(oge ? 2025 : 2026, 8, 5 + (i % 10) * 10, 10)).toISOString(),
      number: 1,
      variant: null,
      truncated: false,
      tasks,
      visits,
    };
  });
}
export function Sample({ large }: { large: boolean }) {
  const [rows] = useState(() => fixture(large));
  return <HistoryView staff student="demo" name="Александр Иванов" demo={rows} />;
}
