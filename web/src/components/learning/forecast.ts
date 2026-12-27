// Информатика, справочная шкала 2026 года. Округление только после расчёта первичных баллов.
const egeScale = [
  0, 7, 14, 20, 27, 34, 40, 43, 46, 48, 51, 54, 56, 59, 62, 64, 67, 70, 72, 75, 78, 80, 83, 85, 88, 90, 93,
  95, 98, 100,
];
const ogeScale = Array.from({ length: 22 }, (_, i) => (i >= 17 ? 5 : i >= 11 ? 4 : i >= 5 ? 3 : 2));
export const formats = {
  ege: {
    title: "ЕГЭ",
    minutes: 235,
    max: [...(Array(25).fill(1) as number[]), 2, 2],
    scale: egeScale,
    goal: 80,
  },
  oge: {
    title: "ОГЭ",
    minutes: 150,
    max: [...(Array(12).fill(1) as number[]), 2, 3, 2, 2],
    scale: ogeScale,
    goal: 4,
  },
};
export type Exam = keyof typeof formats;
export function examOf(t?: { exam: string; subject: string }): Exam | null {
  return t &&
    /^(информатика|информатика и икт)$/i.test(t.subject.trim()) &&
    (t.exam === "ege" || t.exam === "oge")
    ? t.exam
    : null;
}
export type TaskSample = {
  id: string;
  number: number | null;
  credit?: number | null;
  answered: boolean;
  marked?: string | null;
  duration?: number | null;
};
export type Paper = {
  id: string;
  name: string;
  assignment: string;
  kind: string;
  number: number;
  at: string;
  started?: string;
  reviewed?: string | null;
  size?: number;
  tasks: TaskSample[];
  truncated?: boolean;
};
type Full = {
  paper: Paper;
  points: number[];
  total: number;
  start: number;
  end: number;
  ready: number;
  minutes: number;
};
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
function median(a: number[]) {
  a.sort((x, y) => x - y);
  return a.length ? (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2 : null;
}
function points(t: TaskSample, max: number) {
  if (t.credit == null || !Number.isFinite(t.credit) || t.credit < 0 || t.credit > 1) return null;
  const v = Math.round(t.credit * max);
  return Math.abs(v / max - t.credit) <= 0.005 ? v : null;
}
export function threshold(exam: Exam, goal: number) {
  const scale = formats[exam].scale;
  const target = scale.findIndex((x) => x >= goal);
  if (!Number.isFinite(goal) || target < 0 || goal < scale[0]) throw new RangeError("Недопустимая цель");
  return target;
}
export function estimate(scores: number[], target: number) {
  if (scores.length < 3) return null;
  const sorted = [...scores].sort((a, b) => a - b);
  const n = sorted.length;
  const hits = scores.filter((x) => x >= target).length;
  // Интервал Уилсона для частоты достижения цели в сопоставимых независимых работах.
  const z = 1.95996398454,
    p = hits / n,
    center = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const radius = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return {
    raw: mean(scores),
    point: Math.round(mean(scores)),
    lo: sorted[0],
    hi: sorted[n - 1],
    interval: n >= 5 ? [Math.max(0, center - radius), Math.min(1, center + radius)] : null,
    hits,
    chance: n >= 5 ? (hits + 1) / (n + 2) : null,
  };
}
export function forecast(papers: Paper[], exam: Exam, goal: number) {
  const spec = formats[exam],
    target = threshold(exam, goal);
  const omitted = { practice: 0, structure: 0, grading: 0, time: 0, repeat: 0 };
  const complete: Full[] = [];
  const seen = new Set<string>();
  const covered = new Set<number>();
  const ordered = [...papers].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
  for (const paper of ordered) {
    if (paper.number !== 1 || !["test", "live"].includes(paper.kind)) {
      omitted.practice++;
      continue;
    }
    for (const t of paper.tasks)
      if (t.number && spec.max[t.number - 1] && points(t, spec.max[t.number - 1]) != null)
        covered.add(t.number);
    const sorted = [...paper.tasks].sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    if (
      paper.size !== spec.max.length ||
      sorted.length !== spec.max.length ||
      sorted.some((t, i) => t.number !== i + 1) ||
      new Set(sorted.map((t) => t.id)).size !== sorted.length
    ) {
      omitted.structure++;
      continue;
    }
    const values = sorted.map((t, i) => points(t, spec.max[i]));
    if (values.some((x) => x == null)) {
      omitted.grading++;
      continue;
    }
    const start = Date.parse(paper.started ?? ""),
      end = Date.parse(paper.at);
    const ready = Math.max(
      end,
      ...[paper.reviewed, ...sorted.map((t) => t.marked)].map((x) => (x ? Date.parse(x) : end)),
    );
    const minutes = (end - start) / 60000;
    if (!Number.isFinite(ready) || !Number.isFinite(minutes) || minutes <= 0 || minutes > spec.minutes) {
      omitted.time++;
      continue;
    }
    const signature = JSON.stringify(sorted.map((t) => t.id));
    if (seen.has(signature)) {
      omitted.repeat++;
      continue;
    }
    seen.add(signature);
    const scores = values as number[];
    complete.push({
      paper: { ...paper, tasks: sorted },
      points: scores,
      total: scores.reduce((a, b) => a + b, 0),
      start,
      end,
      ready,
      minutes,
    });
  }
  // При проверке на прошлом берём только результаты, доступные до старта очередного варианта.
  const checks = complete.flatMap((f, i) => {
    const previous = complete
      .slice(0, i)
      .filter((x) => x.ready < f.start)
      .slice(-12);
    const predicted = estimate(
      previous.map((x) => x.total),
      target,
    );
    if (!predicted) return [];
    return [
      { paper: f.paper, actual: f.total, predicted, baseline: previous.at(-1)!.total, n: previous.length },
    ];
  });
  const recent = complete.slice(-12);
  const model = estimate(
    recent.map((f) => f.total),
    target,
  );
  const byType = spec.max.map((max, i) => {
    const samples = recent.map((f) => f.points[i]);
    const durations = recent.flatMap((f) => {
      const ms = f.paper.tasks[i].duration;
      return !f.paper.truncated && ms && ms > 0 ? [ms] : [];
    });
    const typical = median(durations);
    const earned = samples.length ? mean(samples) : null;
    return {
      n: i + 1,
      max,
      earned,
      lost: earned == null ? null : max - earned,
      typical,
      timed: durations.length,
      skips: recent.filter((f) => !f.paper.tasks[i].answered).length,
      full: samples.filter((x) => x === max).length,
      late: recent.filter((f) => f.minutes >= spec.minutes * 0.95 && !f.paper.tasks[i].answered).length,
    };
  });
  const errors = checks.map((c) => c.predicted.point - c.actual);
  // Берём только уже измеренные ошибки. Нулевой разброс на малой выборке не означает точного прогноза.
  const absolute = errors
    .slice(-12)
    .map(Math.abs)
    .sort((a, b) => a - b);
  const radius = absolute.length >= 5 ? Math.max(1, absolute[Math.ceil(0.8 * absolute.length) - 1]) : null;
  const band =
    model && radius != null
      ? [Math.max(0, model.point - radius), Math.min(spec.scale.length - 1, model.point + radius)]
      : null;
  const prob = checks.flatMap((c) =>
    c.predicted.chance == null ? [] : [(c.predicted.chance - Number(c.actual >= target)) ** 2],
  );
  const timed = byType.filter((t) => t.typical != null && t.timed >= 3);
  const budget = spec.minutes - 10;
  const total = timed.reduce((acc, t) => acc + t.typical!, 0);
  return {
    spec,
    target,
    model,
    recent,
    complete: complete.length,
    omitted,
    byType,
    checks,
    band,
    missing: byType.filter((t) => !covered.has(t.n)).map((t) => t.n),
    minutes: median(recent.map((x) => x.minutes)),
    budget,
    plan:
      timed.length === byType.length
        ? byType.map((t) => Math.floor((t.typical! * Math.min(1, (budget * 60000) / total)) / 1000) * 1000)
        : null,
    scaledError: checks.length
      ? mean(checks.map((c) => Math.abs(spec.scale[c.predicted.point] - spec.scale[c.actual])))
      : null,
    mae: errors.length ? mean(errors.map(Math.abs)) : null,
    bias: errors.length ? mean(errors) : null,
    baseline: checks.length ? mean(checks.map((c) => Math.abs(c.baseline - c.actual))) : null,
    inside: checks.filter((c) => c.actual >= c.predicted.lo && c.actual <= c.predicted.hi).length,
    brier: prob.length ? mean(prob) : null,
    probCount: prob.length,
  };
}
export type Prediction = ReturnType<typeof forecast>;
// Сценарий заменяет результат выбранных типов максимумом внутри каждой работы, не меняя прочие.
export function scenario(data: Prediction, selected: number[]) {
  return estimate(
    data.recent.map((f) =>
      f.points.reduce((sum, p, i) => sum + (selected.includes(i + 1) ? data.spec.max[i] : p), 0),
    ),
    data.target,
  );
}
