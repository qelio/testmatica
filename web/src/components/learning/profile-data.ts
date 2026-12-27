import type { Item, Row } from "./types";

export type Entry = {
  row: Row;
  task: Item;
  index: number;
  duration: number | null;
  returns: number | null;
  position: number | null;
};
export const taskKey = (t: Item) => (t.number ? String(t.number) : t.id);
export function middle(values: (number | null | undefined)[]) {
  const valid = values.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  const mid = Math.floor(valid.length / 2);
  return valid.length ? (valid[mid] + valid[Math.floor((valid.length - 1) / 2)]) / 2 : null;
}
export function summary(entries: Entry[]) {
  const graded = entries.filter((e) => e.task.correct != null);
  const right = graded.filter((e) => e.task.correct).length;
  const timed = entries.flatMap((e) => (e.duration == null ? [] : [e.duration]));
  const typical = middle(timed);
  const spread =
    typical != null && timed.length >= 3 ? middle(timed.map((d) => Math.abs(d - typical))) : null;
  const routes = entries.filter((e) => e.returns != null);
  let best = 0,
    streak = 0,
    previous: boolean | null = null;
  for (const { task } of entries) {
    streak = task.correct == null ? 0 : previous === task.correct ? streak + 1 : 1;
    if (task.correct) best = Math.max(best, streak);
    previous = task.correct;
  }
  return {
    count: entries.length,
    best,
    streak,
    graded: graded.length,
    right,
    rate: graded.length ? (100 * right) / graded.length : null,
    timed: timed.length,
    typical,
    spread,
    returns: routes.length ? routes.reduce((a, e) => a + e.returns!, 0) : null,
    revised: entries.filter((e) => (e.task.changes ?? 0) > 1).length,
    changed: entries.filter((e) => e.task.changes != null).length,
    unanswered: entries.filter((e) => !e.task.answered).length,
    observed: entries.filter((e) => e.task.visual?.observations.length).length,
  };
}
export function series(rows: Row[]) {
  const grouped = new Map<string, Entry[]>();
  const entries: Entry[] = [];
  const routes = rows.map((row, index) => {
    const byId = new Map(row.tasks.map((t) => [t.id, t]));
    const order: Item[] = [];
    const counts = new Map<string, number>(),
      positions = new Map<string, number>();
    let previous = "";
    for (const [id] of row.visits) {
      const t = byId.get(id);
      // Повторное подтверждение того же задания после обрыва не доказывает возврат.
      if (t && previous !== id) {
        if (!positions.has(id)) positions.set(id, positions.size + 1);
        counts.set(id, (counts.get(id) ?? 0) + 1);
        order.push(t);
      }
      previous = id;
    }
    for (const task of row.tasks) {
      const key = taskKey(task);
      const entry: Entry = {
        row,
        task,
        index,
        duration: !row.truncated && task.duration != null && task.duration > 0 ? task.duration : null,
        returns: !row.truncated && counts.has(task.id) ? counts.get(task.id)! - 1 : null,
        position: positions.get(task.id) ?? null,
      };
      entries.push(entry);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(entry);
    }
    return { row, order };
  });
  return { entries, grouped, routes };
}

// Сравнение соседних равных периодов только по общим типам заданий.
// Каждый тип имеет одинаковый вес, даже если в работе было несколько заданий одного номера.
export function compare(entries: Entry[], count: number, window: number) {
  const span = Math.min(window, Math.floor(count / 2));
  const recent = entries.filter((e) => e.index >= count - span);
  const previous = entries.filter((e) => e.index >= count - 2 * span && e.index < count - span);
  const a = summary(previous),
    b = summary(recent);
  return {
    span,
    a,
    b,
    delta: a.rate != null && b.rate != null ? b.rate - a.rate : null,
    speed: a.typical && b.typical ? 100 * (b.typical / a.typical - 1) : null,
  };
}
export function peerComparison(entries: Entry[]) {
  const timed = entries.filter((e) => e.duration != null && (e.task.peers?.duration ?? 0) > 0);
  const graded = entries.filter((e) => e.task.correct != null && e.task.peers?.graded);
  return {
    timed: timed.length,
    graded: graded.length,
    speed: middle(timed.map((e) => 100 * (e.duration! / e.task.peers!.duration! - 1))),
    delta: graded.length
      ? (100 *
          graded.reduce(
            (acc, e) => acc + Number(e.task.correct) - e.task.peers!.correct! / e.task.peers!.graded!,
            0,
          )) /
        graded.length
      : null,
  };
}
export function paceChange(entries: Entry[]) {
  const latest = entries.at(-1);
  if (!latest?.duration || !latest.task.answered) return null;
  const history = entries.filter(
    (e) =>
      e.index < latest.index &&
      e.row.kind === latest.row.kind &&
      e.task.answered &&
      e.duration != null &&
      e.row.assignment !== latest.row.assignment,
  );
  const byAssignment = new Map<string, number>();
  for (const e of history) byAssignment.set(e.row.assignment, e.duration!);
  const values = [...byAssignment.values()].slice(-8);
  const reference = middle(values);
  if (!reference || values.length < 4) return null;
  const mad = middle(values.map((d) => Math.abs(d - reference)))!;
  const diff = latest.duration - reference;
  if (Math.abs(diff) < Math.max(60000, reference * 0.5, mad * 3)) return null;
  return { latest, reference, diff, count: values.length };
}
