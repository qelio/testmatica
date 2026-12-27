export type SubtypeFact = {
  student: string;
  work: string;
  at: string;
  number: number;
  subtype?: string | null;
  answered: boolean;
  correct: boolean | null;
  ms: number | null;
};

function summarize(items: SubtypeFact[]) {
  const people = new Map<string, Map<string, SubtypeFact[]>>();
  for (const t of items) {
    if (!people.has(t.student)) people.set(t.student, new Map());
    const works = people.get(t.student)!;
    if (!works.has(t.work)) works.set(t.work, []);
    works.get(t.work)!.push(t);
  }
  const recipients: string[] = [];
  const shifts: number[] = [];
  for (const [id, works] of people) {
    const ordered = [...works.values()]
      .map((tasks) => {
        // Для повторных попыток в одной работе берём последнее решение.
        const last = Math.max(...tasks.map((t) => Date.parse(t.at)));
        const latest = tasks.filter((t) => Date.parse(t.at) === last);
        const marked = latest.filter((t) => t.correct != null);
        return {
          last,
          latest,
          rate: marked.length ? marked.filter((t) => t.correct).length / marked.length : null,
        };
      })
      .sort((a, b) => a.last - b.last);
    if (ordered.at(-1)?.latest.some((t) => !t.answered || t.correct === false)) recipients.push(id);
    // В динамике каждая работа и каждый ученик имеют одинаковый вес.
    const scores = ordered.flatMap((w) => (w.rate == null ? [] : [w.rate]));
    const n = Math.floor(scores.length / 2);
    if (n >= 2) {
      const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
      shifts.push(((sum(scores.slice(-n)) - sum(scores.slice(-2 * n, -n))) * 100) / n);
    }
  }
  const times = items.flatMap((t) => (t.ms && t.ms > 0 ? [t.ms] : [])).sort((a, b) => a - b);
  const mid = times.length / 2;
  const right = items.filter((t) => t.correct === true).length;
  const graded = items.filter((t) => t.correct != null).length;
  return {
    number: items[0].number,
    subtype: items[0].subtype?.trim() || "",
    people: people.size,
    total: items.length,
    right,
    graded,
    skipped: items.filter((t) => !t.answered).length,
    pending: items.filter((t) => t.answered && t.correct == null).length,
    median: times.length ? (times[Math.floor(mid)] + times[Math.ceil(mid) - 1]) / 2 : null,
    delta: shifts.length ? Math.round(shifts.reduce((a, b) => a + b, 0) / shifts.length) : null,
    pairs: shifts.length,
    recipients,
  };
}

export function subtypeStats(items: SubtypeFact[]) {
  const byType = new Map<string, SubtypeFact[]>();
  for (const t of items) {
    const key = t.number + "|" + (t.subtype?.trim() || "");
    if (!byType.has(key)) byType.set(key, []);
    byType.get(key)!.push(t);
  }
  return [...byType.values()]
    .map(summarize)
    .sort(
      (a, b) =>
        a.number - b.number ||
        b.recipients.length - a.recipients.length ||
        a.subtype.localeCompare(b.subtype, "ru"),
    );
}
