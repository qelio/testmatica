"use client";
import { useState } from "react";
import { ExamFrame } from "@/components/learning/exam-space";
import { PassportDirectory } from "@/components/learning/passports";
import type { Exam } from "@/lib/api";
import { sample } from "../class/sample";
import results from "../attachments/results.json";
const names: Record<string, string> = {
  "open.png": "Монеты на клетчатом поле",
  "wall.png": "Робот на поле с перегородкой",
  "roads.png": "Кратчайшая дорога из А в В",
  "truth.png": "Восстановление порядка переменных",
  "sales.xlsx": "Выручка магазинов в Туле",
  "numbers.csv": "Строки с одной парой равных чисел",
  "process.csv": "Параллельное выполнение процессов",
  "schedule.csv": "Срок завершения проекта",
  "weather.csv": "Измерения температуры",
  "barrier.png": "Пути автомата на сетке",
};
function create() {
  const history = sample(0).data;
  const titles: Record<number, string> = {
    1: "Графы и таблицы",
    2: "Таблицы истинности",
    3: "Базы данных",
    9: "Электронные таблицы",
    18: "Динамическое программирование",
    22: "Параллельные процессы",
  };
  const exam: Exam = {
    id: "e",
    kind: "ege",
    title: "ЕГЭ · Информатика",
    subject_id: "cs",
    subject_name: "Информатика",
    items: Object.entries(titles).map(([k, title]) => ({ id: k, number: +k, title })),
  };
  const items = results
    .filter((r) => r.exam === "ege")
    .sort((a, b) => (a.file === "wall.png" ? -1 : b.file === "wall.png" ? 1 : a.number - b.number))
    .map((r, i) => ({
      id: r.file,
      code: 140385 + i,
      title: names[r.file],
      excerpt: r.text,
      number: r.number,
      topic: titles[r.number],
      level: r.number > 10 ? 3 : 2,
      skills: r.after,
      source: "model",
      files: 1,
    }));
  for (const row of history.rows) {
    row.tasks = row.tasks.filter((t) => t.exam_id === "e" && titles[t.number]);
    for (const t of row.tasks) {
      const a = items.filter((x) => x.number === t.number);
      t.id = a[Number(row.assignment.slice(1)) % a.length].id;
    }
  }
  return { history, exam, items };
}
export function ExamplePassports() {
  const [demo] = useState(create);
  return (
    <ExamFrame teacher view="passports" demo>
      <PassportDirectory demo={demo} />
    </ExamFrame>
  );
}
