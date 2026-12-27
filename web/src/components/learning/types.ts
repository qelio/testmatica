export type Observation = {
  tool: string;
  method: string;
  snippet?: string;
  frame?: string;
  order?: string;
  at: number;
};
export type Item = {
  subtype?: string;
  peers?: { duration?: number; timed?: number; correct?: number; graded?: number };
  id: string;
  title: string;
  number: number | null;
  pos: number;
  exam: string;
  exam_id: string | null;
  subject: string;
  duration: number | null;
  credit?: number | null;
  marked?: string | null;
  correct: boolean | null;
  answered: boolean;
  files: number;
  intervals: number[][];
  saves?: number;
  changes?: number;
  first?: number;
  last?: number;
  correction: string | null;
  visual: { archived?: boolean; frames?: number; readable?: number; observations: Observation[] } | null;
};
export type Row = {
  id: string;
  assignment: string;
  started?: string;
  reviewed?: string | null;
  size?: number;
  name: string;
  kind: string;
  at: string;
  number: number;
  variant: number | null;
  tasks: Item[];
  visits: [string, number, number][];
  truncated: boolean;
};
export type Result = { rows: Row[]; incomplete: boolean };
export const methods: Record<string, string> = {
  formula: "Формулы",
  filter: "Фильтрация",
  sort: "Сортировка",
  pivot: "Сводная таблица",
  loop: "Цикл",
  sets: "Множества",
  dictionary: "Словари",
  recursion: "Рекурсия",
  itertools: "itertools",
  dynamic: "Динамическое программирование",
  regex: "Регулярные выражения",
  code: "Программа",
  graph: "Граф",
  calculation: "Вычисления",
};
export const modes = [
  "Время",
  "Результат",
  "Порядок",
  "Инструменты",
  "Методы",
  "Возвраты",
  "Правки",
  "Кадры",
];
export const key = (t: Item) => (t.number ? String(t.number) : t.id);
export const title = (t: Item) => (t.number ? "№" + t.number : t.title);
export const tools = (t: Item) => Array.from(new Set(t.visual?.observations.map((o) => o.tool) ?? []));
export const detected = (t: Item) =>
  Array.from(new Set(t.visual?.observations.map((o) => methods[o.method]).filter(Boolean) ?? [])).join(", ");
export const method = (t: Item) => t.correction || detected(t);
export const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));
const shortDate = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  timeZone: "Europe/Moscow",
});
export const day = (at: string) => shortDate.format(new Date(at));
export function time(ms?: number | null) {
  if (ms == null) return "—";
  if (ms > 0 && ms < 1000) return "<1 с";
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
export function median(values: (number | null)[]) {
  const nums = values.filter((x): x is number => x != null).sort((a, b) => a - b),
    n = nums.length;
  return n ? (nums[Math.floor(n / 2)] + nums[Math.floor((n - 1) / 2)]) / 2 : null;
}
export function rate(items: Item[]) {
  const checked = items.filter((t) => t.correct != null);
  return checked.length
    ? Math.round((100 * checked.filter((t) => t.correct).length) / checked.length) + "%"
    : "—";
}
export const box = "rounded-xl border border-line bg-surface";
export const button =
  "rounded-lg border border-line bg-surface px-2.5 py-1.5 font-medium hover:bg-muted disabled:opacity-50";
export const picked =
  "rounded-lg border border-brand-text bg-brand-text px-2.5 py-1.5 font-medium text-on-brand";
export const field = "max-w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-xs";
