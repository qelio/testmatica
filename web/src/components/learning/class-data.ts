import type { Label } from "./practice-data";

export type Person = { id: string; name: string };
export type Work = Person & { kind: string; at: string; members: string[] };
export type Fact = {
  passport?: Label;
  id: string;
  number: number;
  exam: string;
  exam_id: string;
  subject: string;
  credit?: number | null;
  marked?: string | null;
  correct: boolean | null;
  answered: boolean;
  ms: number | null;
  position: number | null;
  returns: number | null;
  tools?: string[];
  methods?: string[];
  correction?: string;
};
export type Attempt = {
  id: string;
  student: string;
  assignment: string;
  started?: string;
  reviewed?: string | null;
  size?: number;
  number: number;
  at: string;
  tasks: Fact[];
};
export type Classroom = {
  students: Person[];
  works: Work[];
  rows: Attempt[];
  limited: boolean;
  incomplete: boolean;
};
export type Entry = Fact & { row: Attempt; work: Work };
export type Filters = { exam: string; kind: string; count: number; first: boolean };
export const examKey = (t: Fact) => JSON.stringify([t.exam, t.subject, t.exam_id]);
export function exams(data: Classroom) {
  const options = new Map<string, string>();
  for (const row of data.rows)
    for (const t of row.tasks)
      options.set(examKey(t), (t.exam === "ege" ? "ЕГЭ" : "ОГЭ") + " · " + t.subject);
  return options;
}
function mean(nums: number[]) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}
function median(nums: number[]) {
  nums.sort((a, b) => a - b);
  const mid = nums.length / 2;
  return nums.length ? (nums[Math.floor(mid)] + nums[Math.ceil(mid) - 1]) / 2 : null;
}
export function rank(items: string[]) {
  const counts = new Map<string, number>();
  for (const x of items) if (x) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru"));
}
function groupBy<T>(items: Entry[], key: (e: Entry) => T) {
  const map = new Map<T, Entry[]>();
  for (const e of items) {
    const k = key(e);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(e);
  }
  return map;
}
export function stats(items: Entry[], before: Set<string>, after: Set<string>) {
  const graded = items.filter((e) => e.correct != null);
  const right = graded.filter((e) => e.correct).length;
  const times = items.flatMap((e) => (e.ms != null && e.ms > 0 ? [e.ms] : []));
  const typical = median(times);
  const spread =
    typical != null && times.length >= 3 ? median(times.map((n) => Math.abs(n - typical))) : null;
  // Равный вес каждой пары «ученик × тип», даже если в одном варианте есть повторы.
  const deltas: number[] = [];
  for (const series of groupBy(graded, (e) => e.row.student + "|" + e.number).values()) {
    const rate = (mask: Set<string>) =>
      mean(series.filter((e) => mask.has(e.work.id)).map((e) => Number(e.correct)));
    const a = rate(before),
      b = rate(after);
    if (a != null && b != null) deltas.push(100 * (b - a));
  }
  const known = items.filter((e) => e.returns != null);
  return {
    items,
    right,
    graded: graded.length,
    rate: graded.length ? (100 * right) / graded.length : null,
    timed: times.length,
    typical,
    spread,
    delta: mean(deltas),
    pairs: deltas.length,
    observed: items.filter((e) => e.tools?.length).length,
    tools: rank(items.flatMap((e) => e.tools ?? [])),
    position: median(items.flatMap((e) => (e.position == null ? [] : [e.position]))),
    returns: known.length ? known.reduce((sum, e) => sum + e.returns!, 0) : null,
    skipped: items.filter((e) => !e.answered).length,
    pending: items.filter((e) => e.answered && e.correct == null).length,
    people: new Set(items.map((e) => e.row.student)).size,
    works: new Set(items.map((e) => e.work.id)).size,
    assessedWorks: new Set(graded.map((e) => e.work.id)).size,
  };
}
export type Stats = ReturnType<typeof stats>;
export function summarize(data: Classroom, f: Filters) {
  const candidates = data.rows.filter(
    (r) => (!f.first || r.number === 1) && r.tasks.some((t) => examKey(t) === f.exam),
  );
  const ids = new Set(candidates.map((r) => r.assignment));
  const works = data.works.filter((w) => ids.has(w.id) && (!f.kind || w.kind === f.kind)).slice(-f.count);
  const byId = new Map(works.map((w) => [w.id, w]));
  const members = new Set(works.flatMap((w) => w.members));
  const entries: Entry[] = [];
  for (const row of candidates) {
    const work = byId.get(row.assignment);
    if (!work || !work.members.includes(row.student)) continue;
    for (const t of row.tasks) if (examKey(t) === f.exam) entries.push({ ...t, row, work });
  }
  const half = Math.floor(works.length / 2);
  const before = new Set(works.slice(works.length - 2 * half, works.length - half).map((w) => w.id));
  const after = new Set(works.slice(works.length - half).map((w) => w.id));
  const calc = (items: Entry[]) => stats(items, before, after);
  const perWork = groupBy(entries, (e) => e.work.id);
  const rows = groupBy(entries, (e) => e.row.student);
  const students = data.students
    .filter((s) => members.has(s.id))
    .map((person) => {
      const items = rows.get(person.id) ?? [];
      const cells = new Map([...groupBy(items, (e) => e.number)].map(([n, values]) => [n, calc(values)]));
      return {
        ...person,
        summary: calc(items),
        cells,
        assigned: works.filter((w) => w.members.includes(person.id)).length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const columns = [...groupBy(entries, (e) => e.number)]
    .map(([n, items]) => {
      const sufficient = students
        .map((s) => s.cells.get(n))
        .filter((c): c is Stats => !!c && c.assessedWorks >= 3);
      return {
        n,
        summary: calc(items),
        stable: sufficient.filter((c) => c.rate! >= 80).length,
        review: sufficient.filter((c) => c.rate! < 60).length,
        eligible: sufficient.length,
      };
    })
    .sort((a, b) => a.n - b.n);
  return {
    students,
    columns,
    summary: calc(entries),
    works,
    half,
    byWork: works.map((w) => ({
      ...w,
      summary: calc(perWork.get(w.id) ?? []),
      period: before.has(w.id) ? "Раньше" : after.has(w.id) ? "Сейчас" : "—",
    })),
  };
}
export type Overview = ReturnType<typeof summarize>;
