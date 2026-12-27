import type { Classroom, Fact } from "./class-data";

export type Passport = {
  id: string;
  code: number;
  title: string;
  excerpt: string;
  number: number;
  topic: string;
  level: number;
  skills: string[];
  source: string;
  files: number;
};
export type ExamRef = { id: string; kind: string; subject_name: string; title: string };
const sheet = ["Формулы и фильтры", "Excel, Calc или Python"];
const code = ["Разбор алгоритма и проверка на примерах", "Python или другой удобный язык"];
const manual = ["Рассуждение по шагам", "Бумага или доска"];
const routes: Record<string, Record<number, string[]>> = {
  ege: {
    1: ["Сопоставление вершин, разбор маршрутов", "Бумага или графический редактор"],
    2: ["Построение таблицы истинности", "Бумага, таблица или Python"],
    3: ["Связь записей и отбор по условию", "Excel, Calc или Python"],
    4: manual,
    5: code,
    6: ["Построение фигуры по командам", "Черепаха, координатная сетка"],
    7: ["Расчёт объёма и перевод единиц", "Бумага или Python"],
    8: ["Подсчёт вариантов или перебор", "Бумага или Python"],
    9: sheet,
    10: ["Поиск по тексту", "Word или Writer"],
    11: ["Расчёт количества бит и байт", "Бумага или Python"],
    12: code,
    13: ["Двоичная запись и маска", "Бумага или Python"],
    14: ["Перевод основания или перебор", "Бумага или Python"],
    15: manual,
    16: ["Рекурсия или вычисление снизу вверх", "Python или таблица"],
    17: code,
    18: ["Динамическое программирование по клеткам", "Excel, Calc или Python"],
    19: manual,
    20: manual,
    21: manual,
    22: ["Разбор зависимостей по времени", "Таблица или схема"],
    23: ["Подсчёт путей", "Таблица или Python"],
    24: code,
    25: code,
    26: ["Сортировка и выбор данных", "Таблица или Python"],
    27: code,
  },
  oge: {
    1: manual,
    2: manual,
    3: manual,
    4: manual,
    5: manual,
    6: ["Пошаговое выполнение программы", "Бумага или редактор кода"],
    7: ["Сборка адреса из частей", "Бумага или текстовый редактор"],
    8: manual,
    9: manual,
    10: manual,
    11: ["Поиск по содержимому", "Файловый менеджер и редактор"],
    12: ["Поиск по имени и свойствам", "Файловый менеджер"],
    13: ["Оформление по образцу", "Текстовый редактор или презентации"],
    14: sheet,
    15: ["Управление Роботом в лабиринте", "КуМир"],
    16: ["Обработка последовательности и проверка вывода", "Python или другой доступный язык"],
  },
};

export function route(exam: ExamRef, n: number) {
  return /^информатика( и икт)?$/i.test(exam.subject_name.trim()) ? routes[exam.kind]?.[n] : undefined;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] + s[Math.floor((s.length - 1) / 2)]) / 2 : null;
};
function counts(values: string[][]) {
  const result = new Map<string, number>();
  for (const group of values)
    for (const value of new Set(group)) if (value) result.set(value, (result.get(value) ?? 0) + 1);
  return [...result.entries()].sort((a, b) => b[1] - a[1]);
}
export function passportStats(history: Classroom, exam: string) {
  // Для каждого ученика берём первое предъявление конкретной задачи в сданных работах.
  const observed = new Set<string>(),
    byId = new Map<string, Fact[]>(),
    byNumber = new Map<number, Map<string, number[]>>();
  for (const row of [...history.rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (row.number !== 1) continue;
    for (const t of row.tasks) {
      if (t.exam_id !== exam) continue;
      const key = row.student + "|" + t.id + "|" + t.number;
      if (observed.has(key)) continue;
      observed.add(key);
      const id = t.id + "|" + t.number;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id)!.push(t);
      if (t.answered && t.ms && t.ms > 0) {
        if (!byNumber.has(t.number)) byNumber.set(t.number, new Map());
        const students = byNumber.get(t.number)!;
        if (!students.has(row.student)) students.set(row.student, []);
        students.get(row.student)!.push(t.ms);
      }
    }
  }
  const typical = new Map(
    [...byNumber].map(([n, students]) => [
      n,
      students.size >= 5 ? median([...students.values()].map((xs) => median(xs)!)) : null,
    ]),
  );
  return (id: string, n: number) => {
    const facts = byId.get(id + "|" + n) ?? [];
    const graded = facts.filter((t) => t.credit != null || t.correct != null);
    const correct = graded.filter((t) => (t.credit ?? Number(t.correct)) === 1).length;
    const rate = graded.length ? correct / graded.length : null;
    const times = facts.flatMap((t) => (t.answered && t.ms && t.ms > 0 ? [t.ms] : []));
    const exact = times.length >= 5 ? median(times) : null;
    return {
      count: facts.length,
      graded: graded.length,
      correct,
      rate,
      omitted: facts.filter((t) => !t.answered).length,
      difficulty:
        graded.length < 5 ? "Мало данных" : rate! >= 0.8 ? "Базовая" : rate! >= 0.5 ? "Средняя" : "Высокая",
      time: exact ?? typical.get(n) ?? null,
      exact: exact !== null,
      timed: times.length,
      tools: counts(facts.map((t) => t.tools ?? [])),
      methods: counts(facts.map((t) => (t.correction ? [t.correction] : (t.methods ?? [])))),
      returns: facts.filter((t) => t.returns != null && t.returns > 0).length,
      visits: facts.filter((t) => t.returns != null).length,
    };
  };
}
