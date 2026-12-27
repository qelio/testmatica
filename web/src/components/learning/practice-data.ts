import type { Classroom, Fact, Person } from "./class-data";

export type Label = {
  id: string;
  code: number;
  number: number;
  kind: string;
  level: number;
  exact: string;
  family: string;
  tags: string[];
  skills?: string[];
  source?: string;
  topic: string | null;
  minutes?: number;
  foundation?: string;
  probe?: string;
  legacy?: boolean;
  common?: string[];
  subtype?: string | null;
};
export type Candidate = Label & { title: string; excerpt: string; mine: boolean; revision?: string };
export type Roster = Person & { seen: string[]; blocked?: string[] };
export type Bank = { tasks: Candidate[]; students: Roster[]; known: Record<string, Label> };
export type PracticeSelection = {
  numbers?: number[];
  students?: string[];
  subtypes?: Record<number, string[]>;
  counts?: Record<number, number>;
  minutes?: number;
};

export type Settings = {
  count: number;
  allowed: number[];
  goal?: number;
  seed: number;
  now: number;
  minutes?: number;
  strategy?: "balanced" | "errors" | "repeat";
  distribution?: "individual" | "common";
  counts?: Record<number, number>;
  subtypes?: Record<number, string[]>;
};

export type BuilderSettings = Settings & {
  distribution: "individual" | "common";
  minutes: number;
  counts: Record<number, number>;
  subtypes: Record<number, string[]>;
};

export function subtypeOf(task: Label): string {
  const explicit = task.subtype?.trim();
  if (explicit) return explicit;
  // Поддерживаем старые выгрузки без поля subtype.
  for (const tag of task.tags ?? []) {
    if (!tag.startsWith("шаблон:")) continue;
    const value = tag.slice(7).trim();
    if (value && value.length <= 120) return value;
  }
  return "";
}

export type SubtypeIndex = Map<number, Map<string, number>>;

export function subtypeIndex(tasks: Candidate[]): SubtypeIndex {
  const available: SubtypeIndex = new Map();
  const known = new Map<string, Set<string>>();
  for (const task of tasks) {
    if (task.legacy) continue;
    const subtype = subtypeOf(task);
    const key = task.number + "|" + subtype;
    if (!known.has(key)) known.set(key, new Set());
    const texts = known.get(key)!;
    texts.add(task.exact);
    if (!available.has(task.number)) available.set(task.number, new Map());
    available.get(task.number)!.set(subtype, texts.size);
  }
  return available;
}

export function requestedCount(settings: Settings) {
  return settings.distribution === "common"
    ? [...new Set(settings.allowed)].reduce((sum, n) => sum + (settings.counts?.[n] ?? 1), 0)
    : settings.count;
}

export function builderError(settings: BuilderSettings, index?: SubtypeIndex) {
  const integer = (num: number, max: number) => Number.isInteger(num) && num >= 1 && num <= max;
  if (!integer(settings.minutes, 360)) return "Укажите время от 1 до 360 целых минут.";
  if (!settings.allowed.length) return "Выберите номера для тренировки.";
  for (const n of settings.allowed) {
    if (index && !index.has(n)) return "Для №" + n + " нет доступных заданий. Измените выбор номеров.";
    const filters = settings.subtypes[n];
    if (index && filters?.some((key) => !index.get(n)?.has(key)))
      return "Для №" + n + " один из выбранных подтипов недоступен. Измените фильтр.";
    if (settings.distribution === "common" && !integer(settings.counts[n] ?? 1, 30))
      return "Для №" + n + " введите целое число от 1 до 30.";
  }
  if (!integer(requestedCount(settings), 30)) return "На одного ученика можно выдать от 1 до 30 заданий.";
  return "";
}

export function skills(t?: Label) {
  const values = t?.skills?.length
    ? t.skills
    : (t?.tags ?? []).filter((s) => /^навык:/i.test(s)).map((s) => s.slice(6).toLowerCase());
  return [...new Set(values.map((s) => s.normalize("NFC").trim().replace(/\s+/g, " ")).filter(Boolean))];
}

type Prepared = { task: Candidate; tags: string[] };
type RecordItem = Fact & { at: number; work: string; score: number | null; firstText: boolean };

function median(values: number[]) {
  const a = [...values].sort((a, b) => a - b);
  return a.length ? (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2 : null;
}

function score(t: Fact) {
  if (!t.answered) return null;
  const value = t.credit ?? (t.correct == null ? null : Number(t.correct));
  return value != null && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

// На одной работе несколько упражнений одного типа не должны перевешивать другие варианты.
function successfulTimes(items: RecordItem[]) {
  const works = new Map<string, number[]>();
  for (const t of items) {
    if (t.score !== 1 || !t.firstText || !t.ms || !Number.isFinite(t.ms) || t.ms <= 0) continue;
    if (!works.has(t.work)) works.set(t.work, []);
    works.get(t.work)!.push(t.ms);
  }
  return [...works.values()].slice(-5).map((xs) => median(xs)!);
}

function collect(history: Classroom, exam: string, bank: Bank, settings: Settings) {
  const allowed = new Set(settings.allowed);
  const labels = new Map<string, Label>(bank.tasks.map((t) => [t.id, t]));
  for (const t of Object.values(bank.known)) labels.set(t.id, t);
  const people = bank.students.map((person) => {
    const seen = new Set(person.seen),
      blocked = new Set(person.blocked);
    const texts = new Set<string>(),
      templates = new Set<string>();
    const cells = new Map<number, RecordItem[]>();
    const encountered = new Map<number, Set<string>>();
    const snapshots = new Set<string>();
    const remember = (t?: Label, includeSkills = true) => {
      if (t?.exact) texts.add(t.exact);
      if (t?.family) templates.add(t.family);
      if (!includeSkills || !t || t.legacy) return;
      if (!encountered.has(t.number)) encountered.set(t.number, new Set());
      for (const skill of skills(t)) encountered.get(t.number)!.add(skill);
    };
    return { person, seen, blocked, texts, templates, cells, remember, encountered, snapshots };
  });
  const byId = new Map(people.map((p) => [p.person.id, p]));
  const rows = history.rows
    .map((row) => ({ row, at: Date.parse(row.at) }))
    .filter(({ at }) => Number.isFinite(at) && at <= settings.now)
    .sort((a, b) => a.at - b.at);
  for (const { row, at } of rows) {
    const p = byId.get(row.student);
    if (!p) continue;
    for (const t of row.tasks) {
      if (t.exam_id !== exam) continue;
      // Снимок на момент выдачи сохраняет смысл решения после изменения или удаления задачи.
      const passport = t.passport ?? labels.get(t.id);
      p.seen.add(t.id);
      p.snapshots.add(t.id);
      const mismatch = passport && (passport.number !== t.number || passport.id !== t.id);
      p.remember(passport, !mismatch);
      if (row.number !== 1 || !allowed.has(t.number) || passport?.legacy || mismatch) continue;
      const work = row.assignment ?? row.id ?? row.at;
      if (!p.cells.has(t.number)) p.cells.set(t.number, []);
      const items = p.cells.get(t.number)!;
      if (items.some((item) => item.work === work && item.id === t.id)) continue;
      const firstText = !items.some(
        (item) => item.id === t.id || (passport?.exact && item.passport?.exact === passport.exact),
      );
      items.push({ ...t, passport, at, work, firstText, score: score(t) });
    }
  }
  const timings = new Map<number, number[]>();
  for (const p of people) {
    // Выданное, но ещё не сданное условие не считается новым и не влияет на оценки.
    for (const id of [...p.seen, ...p.blocked]) if (!p.snapshots.has(id)) p.remember(labels.get(id));
    for (const [n, items] of p.cells) {
      const ms = median(successfulTimes(items));
      if (ms == null) continue;
      if (!timings.has(n)) timings.set(n, []);
      timings.get(n)!.push(ms);
    }
  }
  const typical = new Map([...timings].map(([n, values]) => [n, values.length >= 5 ? median(values) : null]));
  return { people, typical };
}

// Если первый подходящий вариант уже занят, ищем цепочку замен, не теряя
// предыдущих позиций. Это также позволяет посчитать независимые наблюдения.
function distinct<T, U>(
  groups: T[],
  options: (group: T) => U[],
  key: (choice: U) => string,
  limit = groups.length,
) {
  const owner = new Map<string, T>();
  const picked = new Map<T, U>();
  function place(group: T, visited: Set<string>): boolean {
    const choices = options(group);
    const choice =
      choices.find((c) => !owner.has(key(c))) ??
      choices.find((c) => {
        const id = key(c);
        if (visited.has(id)) return false;
        visited.add(id);
        return place(owner.get(id)!, visited);
      });
    if (!choice) return false;
    owner.set(key(choice), group);
    picked.set(group, choice);
    return true;
  }
  for (const group of groups) {
    if (picked.size >= limit) break;
    place(group, new Set());
  }
  return picked;
}

// Для переноса нужны разные задания в разных работах. Если в одной работе были два
// семейства, выбираем сочетание с наибольшим количеством независимых наблюдений.
function independentOutcomes(items: RecordItem[], success: boolean) {
  const observed = items.filter((t) => t.firstText && (t.score === 1) === success && t.passport?.family);
  const works = [...new Set(observed.map((t) => t.work))];
  const grouped = distinct(
    works,
    (work) => observed.filter((t) => t.work === work),
    (t) => t.passport!.family,
  );
  const spaced = observed.some((a) =>
    observed.some(
      (b) => b.work !== a.work && b.passport!.family !== a.passport!.family && b.at - a.at >= 7 * 86400000,
    ),
  );
  return { independent: grouped.size, spaced };
}

function diagnose(
  past: RecordItem[],
  tasks: Prepared[],
  encountered: Set<string>,
  base: number | null,
  settings: Settings,
) {
  const { goal = 80, strategy, now } = settings;
  const graded = past.filter((t) => t.score != null);
  const recent = graded.slice(-5);
  const latest = past.findLast((t) => t.score != null || !t.answered);
  const skipped = !!latest && !latest.answered;
  const operations = new Map<string, RecordItem[]>();
  for (const t of graded) {
    for (const s of skills(t.passport)) {
      if (!operations.has(s)) operations.set(s, []);
      operations.get(s)!.push(t);
    }
  }
  const frequency = new Map<string, number>();
  for (const { tags } of tasks) for (const s of tags) frequency.set(s, (frequency.get(s) ?? 0) + 1);

  // Отдельно проверяем каждое действие, даже если в одном задании их несколько.
  // Например, успех в поиске среднего не закрывает вопрос о повторяющихся значениях.
  const signals = [...operations].flatMap(([skill, history]) => {
    const attempt = history.at(-1)!;
    if (attempt.score === 1) return [];
    const labels = skills(attempt.passport);
    const common = attempt.passport?.common ?? [];
    // В №17 «поиск экстремума» встречается во всех карточках. Он не должен
    // скрывать отсутствие задачи именно на соседние или произвольные пары.
    if (common.includes(skill) && labels.some((s) => !common.includes(s))) return [];
    const sinceSuccess = history.slice(history.findLastIndex((t) => t.score === 1) + 1).slice(-5);
    const misses = independentOutcomes(sinceSuccess, false).independent;
    return [{ skill, attempt, misses, available: frequency.get(skill) ?? 0 }];
  });
  // Сначала проверяем повторившееся затруднение на разных шаблонах.
  // При равной опоре выбираем более свежий, затем более отличительный признак.
  signals.sort(
    (a, b) =>
      Number(!!b.available) - Number(!!a.available) ||
      b.misses - a.misses ||
      b.attempt.at - a.attempt.at ||
      a.available - b.available,
  );
  const issue =
    skipped || (latest && latest.score! < 1 && !skills(latest.passport).length) ? null : signals.at(0);
  const last = issue?.attempt ?? latest;
  const old = last?.passport;
  const labels = skills(old);
  const specific = labels.filter((s) => !old?.common?.includes(s));
  const options = specific.length ? specific : labels;
  const weight = (s: string) => frequency.get(s) ?? tasks.length + 1;
  const focus = issue?.skill ?? options.sort((a, b) => weight(a) - weight(b))[0] ?? null;
  const relevant = focus ? (operations.get(focus) ?? []).slice(-5) : [];
  const attempts = relevant.length;
  const { independent, spaced } = independentOutcomes(relevant, true);
  const series = focus ? relevant : recent;
  const rate = series.length ? series.reduce((sum, t) => sum + t.score!, 0) / series.length : null;
  const gap = last ? Math.max(0, Math.floor((now - last.at) / 86400000)) : null;
  const elapsed = successfulTimes(past);
  const ms = elapsed.length >= 2 ? median(elapsed) : null;
  const slow = !!(base && ms && ms > base * 1.35);
  const wrong = !!last && (skipped || last.score! < 1);
  const stable =
    !wrong && !slow && spaced && attempts >= 3 && rate != null && rate >= Math.max(0.85, goal / 100);
  const due = !wrong && gap != null && gap >= 21;
  const extend =
    stable &&
    !due &&
    tasks.some(({ tags, task }) => tags.some((s) => !encountered.has(s) && !task.common?.includes(s)));
  const level = rate == null || rate < 0.5 || skipped ? 1 : stable && !extend ? 3 : 2;
  const priority =
    (rate == null ? 32 : Math.max(0, goal - rate * 100) * (strategy === "errors" ? 1.5 : 1)) +
    (wrong ? 28 : 0) +
    (slow ? 12 : 0) +
    (!wrong && focus && independent < 2 ? 10 : 0) +
    Math.min(1, (gap ?? 0) / 28) * (strategy === "repeat" ? 80 : 20);
  let reason = "Закрепление",
    stage = "Закрепление";
  let evidence = "";
  if (!last) {
    reason = stage = "Диагностика";
    evidence = past.length ? "Ответы ещё не оценены." : "В доступной истории нет оценённых решений.";
  } else if (skipped) {
    reason = "Пропуск";
    stage = "Повторная проба";
    evidence = "Нет ответа. Пропуск не доказывает трудность с конкретным действием.";
  } else {
    const correct = series.filter((t) => t.score === 1).length;
    evidence =
      (focus ? "С этим действием" : "По номеру") +
      " полностью решено " +
      correct +
      " из " +
      series.length +
      ".";
    if (wrong) {
      reason = last.score! > 0 ? "Часть баллов" : "Ошибка";
      stage = level === 1 ? "Проверка основы" : "Разбор ошибки";
      if (issue && issue.misses >= 2)
        evidence += " Неполные результаты на разных шаблонах · " + issue.misses + ".";
      else if (last !== latest) evidence += " В следующих работах нет подтверждения по этому действию.";
      if (skills(old).length > 1) evidence += " Точную причину ошибки нужно проверить.";
    } else if (due) {
      reason = stage = "Повторение";
    } else if (extend) {
      reason = "Усложнение";
      stage = "Новый подтип";
    } else if (stable && tasks.some(({ task }) => task.level > (old?.level ?? 1))) {
      reason = stage = "Усложнение";
    } else if (slow) {
      reason = "Темп";
      stage = "Отработка темпа";
    } else if (focus && independent < 2) {
      stage = "Проверка переноса";
      evidence += " Успех на разных шаблонах ещё не подтверждён.";
    }
    if (!wrong && independent >= 2 && !spaced) evidence += " Нужна проверка после недельного перерыва.";
    if (!focus) evidence += " Нет данных об операциях.";
    else if (old?.source === "model") evidence += " Действие определено моделью.";
  }
  const methods = [...new Set(recent.flatMap((t) => (t.correction ? [t.correction] : (t.methods ?? []))))];
  return {
    priority,
    level,
    reason,
    rate,
    ms,
    gap,
    base,
    wrong,
    last,
    old,
    methods,
    focus,
    stage,
    attempts,
    evidence,
    independent,
    recent: past.slice(-5),
    extend,
    spaced,
  };
}

function estimate(task: Candidate, ms: number | null, base: number | null) {
  const guide = task.minutes && Number.isFinite(task.minutes) && task.minutes > 0 ? task.minutes : null;
  const measured = ms ?? base;
  if (!measured)
    return guide
      ? { minutes: Math.ceil(guide), timing: "Ориентир ФИПИ" }
      : { minutes: 5, timing: "Условная оценка без замеров" };
  const group = ms ? "личная медиана" : "медиана класса";
  const minutes = Math.ceil(guide ? (guide + measured / 60000) / 2 : measured / 60000);
  const timing = guide ? "Среднее двух оценок · " + group + " и ФИПИ" : group;
  return { minutes, timing };
}

type Diagnosis = ReturnType<typeof diagnose>;
function rationale(
  d: Diagnosis,
  match: boolean,
  unseen: string | undefined,
  similar: boolean,
  topic: boolean,
) {
  if (d.extend && unseen) return "Новое действие в знакомом номере · " + unseen + ".";
  if (match) {
    if (similar) return "То же действие на знакомом шаблоне. Перенос стоит проверить отдельно.";
    return d.wrong ? "Другое условие с тем же действием." : "Проверка знакомого действия на другом шаблоне.";
  }
  if (d.focus) return "Номер совпадает, но выбранное действие не подтверждено в этой задаче.";
  if (!d.last && unseen) return "Первая проверка · " + unseen + ".";
  return topic ? "Совпадает тема, точное действие неизвестно." : "Подбор по номеру и сложности.";
}

function rankNumber(
  n: number,
  tasks: Prepared[],
  past: RecordItem[],
  templates: Set<string>,
  encountered: Set<string>,
  base: number | null,
  settings: Settings,
  index: number,
  used: Map<string, number>,
  families: Map<string, number>,
  subtype = "",
  direct: RecordItem[] = [],
) {
  // Успех в другом подтипе с тем же общим навыком не закрывает ошибку в выбранном.
  const targeted = direct.some((t) => t.score != null || !t.answered);
  const d = diagnose(targeted ? direct : past, tasks, encountered, base, settings);
  const numberTimes = targeted ? successfulTimes(past) : [];
  if (d.ms == null && numberTimes.length >= 2) d.ms = median(numberTimes);
  const { extend, ...slot } = d;
  const reference = skills(d.old);
  const candidates = tasks.map(({ task, tags }) => {
    const shared = tags.filter((x) => reference.includes(x));
    const match = !!d.focus && shared.includes(d.focus);
    const topic = !!d.old?.topic && task.topic === d.old.topic;
    const similar = templates.has(task.family);
    const unseen = tags.find((s) => !encountered.has(s) && !task.common?.includes(s));
    const simple = d.wrong || !d.last;
    // Сначала проверяем учебную цель, затем сложность и разнообразие внутри группы.
    const fit =
      (extend && unseen ? 130 : 0) +
      (match ? (extend ? 18 : 120) : 0) +
      (topic ? 6 : 0) +
      (tags.length ? 6 : 0) +
      (simple ? -Math.max(0, tags.length - 1) * 5 : shared.length * 3) -
      Math.abs(d.level - task.level) * 22 -
      (similar ? (simple ? 18 : 60) : 0) -
      Math.min(12, (used.get(task.exact) ?? 0) * 4) -
      Math.min(6, (families.get(task.family) ?? 0) * 2);
    let stage = d.stage;
    if (extend && !unseen) stage = "Закрепление";
    if (stage === "Усложнение" && task.level <= (d.old?.level ?? 1)) stage = "Закрепление";
    if (stage === "Проверка переноса" && similar) stage = "Закрепление";
    if (d.focus && !match && !(extend && unseen)) stage = "Смежная задача";
    return {
      task,
      shared,
      topic,
      similar,
      fit,
      stage,
      ...estimate(task, d.ms, base),
      rationale: rationale(d, match, unseen, similar, topic),
    };
  });
  candidates.sort(
    (a, b) =>
      b.fit - a.fit ||
      Number(a.similar) - Number(b.similar) ||
      (used.get(a.task.exact) ?? 0) - (used.get(b.task.exact) ?? 0) ||
      a.task.code - b.task.code,
  );
  // «Пересобрать» меняет первую задачу при равных условиях даже для соседних кодов.
  const equal = candidates.findIndex(
    (c) =>
      c.fit !== candidates[0].fit ||
      c.similar !== candidates[0].similar ||
      (used.get(c.task.exact) ?? 0) !== (used.get(candidates[0].task.exact) ?? 0),
  );
  const shift = Math.abs(Math.trunc(settings.seed + index)) % (equal < 0 ? candidates.length : equal);
  if (shift) [candidates[0], candidates[shift]] = [candidates[shift], candidates[0]];
  // При отсутствии нужного подтипа сохраняем альтернативу для ручного выбора,
  // но не позволяем ей вытеснять прямую проверку другого действия.
  const priority =
    candidates[0].stage === "Смежная задача" && !targeted
      ? Math.min(slot.priority, 15)
      : slot.priority + (targeted && slot.wrong ? (slot.last?.answered ? 60 : 8) : 0);
  return {
    n,
    ...slot,
    priority,
    subtype,
    targeted,
    candidates,
    stage: candidates[0].stage,
    minutes: candidates[0].minutes,
  };
}

type Slot = ReturnType<typeof rankNumber>;
type Choice = Slot["candidates"][number];
type Reservation = { slot: Slot; quota: number };
type Plan = { value: number; time: number; current?: Reservation; previous?: Plan };

// Для одного и того же номера сохраняем лучшее условие и только более короткие
// альтернативы. Затратный вариант не вытесняет несколько важных коротких заданий.
function reserve(ranked: Slot[], limit: number, budget: number, primary: Slot | undefined): Reservation[] {
  const full = ranked.slice(0, limit).reduce((sum, s) => sum + s.minutes, 0);
  if (budget === Infinity) return ranked.map((slot) => ({ slot, quota: Infinity }));
  if (full <= budget) return ranked.slice(0, limit).map((slot) => ({ slot, quota: slot.minutes }));
  const paths = Array.from({ length: limit + 1 }, () => new Map<number, Plan>());
  let best: Plan = { value: 0, time: 0 };
  paths[0].set(0, best);
  for (const slot of ranked) {
    let shortest = Infinity;
    const options = slot.candidates.filter((c) => {
      if (slot === primary && !c.shared.includes(slot.focus!)) return false;
      if (c.minutes >= shortest || c.minutes > budget) return false;
      shortest = c.minutes;
      return true;
    });
    for (let size = limit; size >= 1; size--) {
      for (const prior of paths[size - 1].values()) {
        for (const c of options) {
          const time = prior.time + c.minutes;
          if (time > budget) continue;
          // При равной пользе предпочитаем более короткий вариант.
          const penalty = options[0].fit - c.fit;
          const value = prior.value + Math.round((1000 * (slot.priority + 15)) / (1 + penalty / 60));
          if ((paths[size].get(time)?.value ?? 0) >= value) continue;
          const path = { value, time, previous: prior, current: { slot, quota: c.minutes } };
          paths[size].set(time, path);
          if (value > best.value || (value === best.value && time < best.time)) best = path;
        }
      }
    }
    if (slot === primary) paths[0].clear();
  }
  const plan: Reservation[] = [];
  for (let path: Plan | undefined = best; path?.current; path = path.previous) plan.push(path.current);
  return plan.reverse();
}

function assign(ranked: Slot[], settings: Settings) {
  const limit = Math.max(0, Math.min(ranked.length, Math.floor(settings.count)));
  const budget = settings.minutes == null ? Infinity : Math.max(0, Math.floor(settings.minutes));
  // При явном запросе на проработку ошибок оставляем хотя бы одно доступное
  // задание с нужным действием, даже если на него уходит большая часть урока.
  const primary =
    settings.strategy === "errors"
      ? ranked.find(
          (s) =>
            s.wrong &&
            s.last?.answered &&
            s.focus &&
            s.candidates.some((c) => c.minutes <= budget && c.shared.includes(s.focus!)),
        )
      : undefined;
  const order = primary ? [primary, ...ranked.filter((s) => s !== primary)] : ranked;
  const plan = reserve(order, limit, budget, primary);
  const selected = distinct(
    plan,
    ({ slot, quota }) =>
      slot.candidates.filter(
        (c) => c.minutes <= quota && (slot !== primary || c.shared.includes(slot.focus!)),
      ),
    (c) => c.task.exact,
    limit,
  );
  const choices = new Map<Slot, Choice>();
  for (const [step, c] of selected) choices.set(step.slot, c);
  let remaining = budget - [...choices.values()].reduce((sum, c) => sum + c.minutes, 0);
  const used = new Set([...choices.values()].map((c) => c.task.exact));
  // Копии под разными номерами или более короткая замена могли освободить время.
  for (const slot of ranked) {
    if (remaining <= 0 || choices.size >= limit) break;
    if (choices.has(slot)) continue;
    const next = slot.candidates.find((c) => c.minutes <= remaining && !used.has(c.task.exact));
    if (!next) continue;
    choices.set(slot, next);
    remaining -= next.minutes;
    used.add(next.task.exact);
  }
  return order.flatMap((slot) => {
    const c = choices.get(slot);
    if (!c) return [];
    const others = slot.candidates.filter(
      (x) =>
        x !== c &&
        x.minutes <= remaining + c.minutes &&
        (x.task.exact === c.task.exact || !used.has(x.task.exact)),
    );
    return [{ ...slot, candidates: [c, ...others], stage: c.stage, minutes: c.minutes }];
  });
}

// Для запроса точного размера время — реальный таймер. Прогноз не должен
// сокращать вариант. После каждой позиции приоритет того же подтипа снижаем:
// даже при явных затруднениях оставляем место для других действий.
function compose(ranked: Slot[], settings: Settings) {
  const limit = requestedCount(settings);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) return [];
  const queues = new Map<number, { slot: Slot; choice: Choice }[]>();
  const numbers = [...new Set(settings.allowed)].sort((a, b) => a - b);
  for (const n of numbers) {
    const rows = ranked.filter((s) => s.n === n).map((slot) => ({ slot, index: 0, used: 0 }));
    const taken = new Set<string>();
    const queue: { slot: Slot; choice: Choice }[] = [];
    // В очереди достаточно первых limit различных условий: остальные никогда
    // не понадобятся даже при конфликте со всеми остальными позициями.
    while (queue.length < limit) {
      let best: (typeof rows)[number] | undefined;
      let high = -Infinity;
      for (const row of rows) {
        const { slot } = row;
        while (row.index < slot.candidates.length && taken.has(slot.candidates[row.index].task.exact))
          row.index++;
        const choice = slot.candidates[row.index];
        if (!choice) continue;
        const score = (slot.priority + 20) / (1 + row.used);
        if (score > high) {
          high = score;
          best = row;
        }
      }
      if (!best) break;
      const choice = best.slot.candidates[best.index++];
      best.used++;
      taken.add(choice.task.exact);
      queue.push({ slot: best.slot, choice });
    }
    queues.set(n, queue);
  }

  type Position = { n: number };
  const requests: Position[] = [];
  if (settings.distribution === "common") {
    for (const n of numbers) {
      const amount = settings.counts?.[n] ?? 1;
      if (!Number.isInteger(amount) || amount < 1 || amount > 30) return [];
      for (let i = 0; i < amount; i++) requests.push({ n });
    }
  } else {
    // Квоты номеров зависят от истории конкретного ученика. При равной
    // полезности первым попадёт ещё не представленный в работе номер.
    const all = [...new Set(ranked.map((s) => s.n))];
    const used = new Map<number, number>();
    const taken = new Set<string>();
    while (requests.length < limit) {
      let best: { slot: Slot; choice: Choice } | undefined;
      let high = -Infinity;
      for (const n of all) {
        const item = queues.get(n)!.find((x) => !taken.has(x.choice.task.exact));
        if (!item) continue;
        const score = (item.slot.priority + 20) / (1 + (used.get(n) ?? 0));
        if (score > high) {
          high = score;
          best = item;
        }
      }
      if (!best) break;
      const n = best.slot.n;
      requests.push({ n });
      taken.add(best.choice.task.exact);
      used.set(n, (used.get(n) ?? 0) + 1);
    }
  }

  // Если одна копия встречается у нескольких номеров, перестановка должна
  // сохранить и точные квоты, и уникальность текста во всём варианте.
  const selected = distinct(
    requests,
    (step) => queues.get(step.n)!,
    (x) => x.choice.task.exact,
  );
  return requests.flatMap((step) => {
    const hit = selected.get(step);
    if (!hit) return [];
    const { slot, choice } = hit;
    return [{ ...slot, stage: choice.stage, minutes: choice.minutes, candidates: [choice] }];
  });
}

export function rankPractice(history: Classroom, exam: string, bank: Bank, settings: Settings) {
  const { people, typical } = collect(history, exam, bank, settings);
  const allowed = new Set(settings.allowed);
  const positions = new Map([...allowed].sort((a, b) => a - b).map((n, i) => [n, i]));
  const groups = new Map<string, { n: number; subtype: string; pool: Prepared[] }>();
  const names = new Map<string, string>();
  for (const t of bank.tasks) {
    if (t.legacy || !allowed.has(t.number)) continue;
    const subtype = settings.distribution ? subtypeOf(t) : "";
    const filter = settings.subtypes?.[t.number];
    if (filter?.length && !filter.includes(subtype)) continue;
    const key = t.number + "|" + subtype;
    if (!groups.has(key)) groups.set(key, { n: t.number, subtype, pool: [] });
    groups.get(key)!.pool.push({ task: t, tags: skills(t) });
    if (subtype && t.family) names.set(t.number + "|" + t.family, subtype);
  }
  const used = new Map<string, number>(),
    families = new Map<string, number>();
  return people.map(({ person, cells, seen, texts, templates, blocked, encountered }, index) => {
    const ranked = [...groups.values()].flatMap(({ n, subtype, pool }) => {
      const tasks = pool.filter(
        ({ task: x }) => !seen.has(x.id) && !blocked.has(x.id) && !texts.has(x.exact),
      );
      if (!tasks.length) return [];
      const past = cells.get(n) ?? [];
      const direct = subtype
        ? past.filter((t) => {
            const label = t.passport;
            return label && (subtypeOf(label) || names.get(n + "|" + label.family)) === subtype;
          })
        : [];
      return [
        rankNumber(
          n,
          tasks,
          past,
          templates,
          encountered.get(n) ?? new Set(),
          typical.get(n) ?? null,
          settings,
          index,
          used,
          families,
          subtype,
          direct,
        ),
      ];
    });
    // При равном приоритете без истории чередуем все доступные номера,
    // даже если учитель отметил лишь соседние №1 и №2.
    const tie = (n: number) =>
      settings.distribution
        ? (positions.get(n)! + index + settings.seed) % positions.size
        : (n + index + settings.seed) % 29;
    ranked.sort(
      (a, b) =>
        b.priority - a.priority ||
        tie(a.n) - tie(b.n) ||
        a.n - b.n ||
        b.candidates[0].fit - a.candidates[0].fit ||
        a.candidates[0].task.code - b.candidates[0].task.code,
    );
    const assigned = settings.distribution ? compose(ranked, settings) : assign(ranked, settings);
    for (const slot of assigned) {
      const t = slot.candidates[0].task;
      used.set(t.exact, (used.get(t.exact) ?? 0) + 1);
      families.set(t.family, (families.get(t.family) ?? 0) + 1);
    }
    return { person, ranked, assigned };
  });
}
export type Draft = ReturnType<typeof rankPractice>[number];
