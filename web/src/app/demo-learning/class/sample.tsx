"use client";
import { useState } from "react";
import { formats } from "@/components/learning/forecast";
import { HistoryView } from "@/components/learning/history";
import { ClassPage } from "@/components/learning/class-profile";
import type { Classroom, Attempt } from "@/components/learning/class-data";
import type { Row, Item } from "@/components/learning/types";
const names = [
  "Алексеева Мария",
  "Баранов Кирилл",
  "Васильева Анна",
  "Волков Иван",
  "Горина Полина",
  "Данилов Артём",
  "Егорова Софья",
  "Жуков Максим",
  "Зайцева Ева",
  "Иванов Никита",
  "Козлова Ольга",
  "Котов Андрей",
  "Лебедев Пётр",
  "Миронова Вера",
  "Никитин Михаил",
  "Орлова Кира",
  "Павлова Анна",
  "Романов Илья",
  "Семенова Алиса",
  "Смирнов Даниил",
  "Тихонов Денис",
  "Ушакова Ирина",
  "Фомин Глеб",
  "Чернов Роман",
  "Яковлева Юлия",
];
export function sample(offset: number, full = false) {
  const students = names.slice(0, offset ? 21 : 25).map((name, i) => ({
    name: offset ? name.split(" ")[0] + " " + names[(i + 8) % names.length].split(" ")[1] : name,
    id: "s" + i,
  }));
  const works = Array.from({ length: 16 }, (_, i) => ({
    id: "a" + i,
    name: "Вариант " + (i < 10 ? i + 1 : i - 9),
    kind: !full && i % 4 === 0 ? "homework" : i % 4 === 1 ? "live" : "test",
    at: new Date(Date.UTC(2026, 8, 2 + i * 7, 9)).toISOString(),
    members: students.map((s) => s.id),
  }));
  const history: Record<string, Row[]> = {},
    rows: Attempt[] = [];
  let seed = 341 + offset;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  students.forEach(({ id: student }, p) => {
    const list: Row[] = (history[student] = []);
    works.forEach((w, i) => {
      if (p === 24 || random() < 0.065) return;
      const oge = i >= 10;
      const numbers = full
        ? formats[oge ? "oge" : "ege"].max.map((_, j) => j + 1)
        : oge
          ? Array.from({ length: 15 }, (_, j) => j + 1)
          : [1, 2, 3, 4, 5, 7, 9, 11, 14, 18, 22];
      for (let attempt = 1; attempt <= ((p + i) % 13 === 0 ? 2 : 1); attempt++) {
        const id = w.id + "-" + student + "-" + attempt;
        const visits: Row["visits"] = [];
        let at = 0;
        const tasks: Item[] = numbers.map((n, j) => {
          const seconds = Math.round(
            (full ? (oge ? 1.64 : 1.28) : 1) *
              ((50 + random() * 140 + n * 12) * (0.8 + (p % 7) * 0.07) * (1.12 - i * 0.02)),
          );
          const answered = random() > 0.035;
          const correct =
            answered && (full || random() > 0.014)
              ? random() <
                0.96 -
                  (p % 5) * 0.064 -
                  (full && n > 22 ? 0.31 : n === 18 ? 0.36 : n === 22 ? 0.24 : n === 9 ? 0.17 : 0) +
                  (i > 4 ? 0.06 : 0) +
                  offset * 0.045
              : null;
          const sheet = [3, 9, 18, 22].includes(n) && random() > 0.13;
          const tool = sheet
            ? p % 4
              ? "Excel"
              : "LibreOffice Calc"
            : n === 1
              ? "Paint"
              : n === 7
                ? "Калькулятор"
                : ["VS Code", "PyCharm", "IDLE"][p % 3];
          const method = sheet
            ? n === 9
              ? "filter"
              : "formula"
            : n === 1
              ? "graph"
              : n === 7
                ? "calculation"
                : n === 14
                  ? "loop"
                  : "code";
          return {
            id: id + "-" + n,
            title: "Задание №" + n,
            pos: j + 1,
            number: n,
            exam: oge ? "oge" : "ege",
            exam_id: oge ? "o" : "e",
            subject: "Информатика",
            duration: seconds * 1000,
            correct: full && answered ? !!correct : correct,
            credit: correct
              ? 1
              : answered && formats[oge ? "oge" : "ege"].max[n - 1] > 1 && random() < 0.58
                ? 1 / formats[oge ? "oge" : "ege"].max[n - 1]
                : 0,
            answered,
            intervals: [],
            files: 0,
            changes: answered ? 1 + (p % 3) : 0,
            saves: answered ? 2 + (p % 3) : 0,
            correction: null,
            visual:
              random() < 0.68 ? { frames: 15, readable: 14, observations: [{ tool, method, at: 0 }] } : null,
          };
        });
        const order = [...tasks];
        const start = p % 4 === 0 ? 2 : p % 7 === 0 ? 4 : p % 5 === 0 ? 6 : 0;
        [order[0], order[start]] = [order[start], order[0]];
        if (p % 3) [order[1], order[5]] = [order[5], order[1]];
        const later: Item[] = [];
        for (const t of order) {
          const back = random() < 0.19;
          const end = at + t.duration! - (back ? 18000 : 0);
          if (back) later.push(t);
          visits.push([t.id, at, end]);
          t.intervals.push([at, end]);
          if (t.visual) t.visual.observations[0].at = at + 12000;
          if (t.answered) {
            t.first = end - 5000;
            t.last = end - 1000;
          }
          at = end;
        }
        for (const t of later) {
          visits.push([t.id, at, at + 18000]);
          t.intervals.push([at, at + 18000]);
          at += 18000;
        }
        const row = {
          id,
          assignment: w.id,
          started: new Date(Date.parse(w.at) + attempt * 7200000).toISOString(),
          size: tasks.length,
          name: w.name,
          kind: w.kind,
          number: attempt,
          at: new Date(Date.parse(w.at) + attempt * 7200000 + at).toISOString(),
          variant: null,
          truncated: false,
          visits,
          tasks,
        };
        list.push(row);
        rows.push({
          student,
          id,
          assignment: w.id,
          number: attempt,
          at: row.at,
          started: row.started,
          size: row.size,
          tasks: tasks.map((t) => ({
            id: t.id,
            number: t.number!,
            exam: t.exam,
            exam_id: t.exam_id!,
            subject: t.subject,
            ms: t.duration,
            correct: t.correct,
            credit: t.credit,
            answered: t.answered,
            position: order.indexOf(t) + 1,
            returns: t.intervals.length - 1,
            tools: t.visual?.observations.map((o) => o.tool),
            methods: t.visual?.observations.map((o) => o.method),
          })),
        });
      }
    });
  });
  const data: Classroom = { works, students, rows, limited: false, incomplete: false };
  return { name: offset ? "10 Б" : "10 А", data, history };
}
export function ExampleClasses({ forecast }: { forecast?: string }) {
  const [demo] = useState(() => ({ a: sample(0, !!forecast), b: sample(1, !!forecast) }));
  if (forecast === "student")
    return (
      <HistoryView
        startForecast
        staff
        name={demo.a.data.students[2].name}
        student="s2"
        demo={demo.a.history.s2}
      />
    );
  return <ClassPage startForecast={!!forecast} demo={demo} />;
}
