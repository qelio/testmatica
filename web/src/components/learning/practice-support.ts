import type { Classroom } from "./class-data";
import type { Bank, BuilderSettings, Draft, Label, PracticeSelection } from "./practice-data";

type Guide = {
  year: number;
  numbers: Record<
    string,
    { title: string; base: string[]; common: string[]; minutes: number; error: string; transfer: string }
  >;
  skills: Record<string, { name: string; probe: string; parents: string[] }>;
};
type Exam = { id: string; kind: string; subject_name: string };
type Slot = Draft["ranked"][number];

// Для №27 одного совпадения номера недостаточно. Пустая разметка
// не доказывает старый формат, но и не подтверждает кластеризацию.
function format(key: string, label: Label) {
  const has = (pattern: RegExp) => label.skills?.some((s) => pattern.test(s));
  if (label.legacy || (key === "o15" && label.kind === "code") || (key === "o16" && label.kind === "robot"))
    return "old";
  if (key === "e12" && has(/замена подстрок|исходной строки/) && !has(/лент|переходов/)) return "old";
  if (key === "e27" && !has(/кластер|центр|производный признак/)) {
    return has(
      /отбор пар|выбор тройки|остатки по модулю|расстояние между индексами|кольцевой маршрут|выбор из групп|ограничение на промежуток/,
    )
      ? "old"
      : "unknown";
  }
  return "current";
}

export function preparePractice(guide: Guide, exam: Exam, source: Bank, history: Classroom, demo = false) {
  const supported =
    /^информатика( и икт)?$/i.test(exam.subject_name.trim()) && ["ege", "oge"].includes(exam.kind);
  const key = (n: number) => exam.kind[0] + n;
  const entry = (n: number) => (supported ? guide.numbers[key(n)] : undefined);
  function enrich<T extends Label>(t: T) {
    const item = entry(t.number);
    if (!item) return t;
    const base = guide.skills[item.base[0]];
    return {
      ...t,
      legacy: format(key(t.number), t) !== "current",
      minutes: item.minutes,
      common: item.common,
      foundation: base.name,
      probe: base.probe,
    };
  }
  const unknown = supported ? source.tasks.filter((t) => format(key(t.number), t) === "unknown").length : 0;
  const bank = supported
    ? {
        ...source,
        tasks: source.tasks.map((t) => enrich(demo && !t.subtype ? { ...t, subtype: t.title } : t)),
        known: Object.fromEntries(Object.entries(source.known).map(([id, t]) => [id, enrich(t)])),
      }
    : source;
  const availableById = new Map(bank.tasks.map((t) => [t.id, t]));
  const rows = history.rows.map((row) => ({
    ...row,
    tasks: row.tasks
      .filter(
        (t) =>
          t.exam_id === exam.id &&
          (!supported ||
            key(t.number) !== "e27" ||
            t.passport ||
            bank.known[t.id] ||
            availableById.has(t.id)),
      )
      .map((t) => (t.passport ? { ...t, passport: enrich(t.passport) } : t)),
  }));
  const participants = new Set(source.students.map((s) => s.id));
  const worked = new Set<number>();
  for (const row of rows) {
    if (row.number !== 1 || !participants.has(row.student)) continue;
    for (const task of row.tasks) {
      const label = task.passport ?? bank.known[task.id] ?? availableById.get(task.id);
      if (!label || (!label.legacy && label.number === task.number && label.id === task.id))
        worked.add(task.number);
    }
  }
  const available = [...new Set(bank.tasks.filter((t) => !t.legacy).map((t) => t.number))].sort(
    (a, b) => a - b,
  );
  return {
    bank,
    history: { ...history, rows },
    available,
    learned: available.filter((n) => worked.has(n)),
    entry,
    supported,
    unknown,
    archived: bank.tasks.filter((t) => t.legacy).length - unknown,
  };
}

// Вопросы направлены на различие способов решения. Ошибка в ответе сама по себе
// не позволяет узнать, какой именно шаг вызвал затруднение.
const probes: Record<string, string> = {
  "произвольные пары": "Выписать все пары индексов для четырёх элементов. Какие из них не будут соседними?",
  "соседние пары": "Отметить все пары соседей в ряду из четырёх чисел. В какие пары входит второй элемент?",
  "тройки чисел": "Выписать перекрывающиеся тройки на пяти числах и проверить последнюю.",
  "четвёрки чисел": "На шести элементах отметить начало и конец каждого окна из четырёх.",
  "повторяющиеся значения":
    "Для строки из чисел 2, 2, 3, 5 отличить число повторяющихся значений от количества их вхождений.",
  "все числа различны":
    "Сравнить число ячеек и число различных значений после замены одной ячейки дубликатом.",
  "выбор финиша": "Отметить допустимые конечные клетки. По каким из них нужно сравнить результаты?",
  препятствия: "Показать на схеме, какие переходы перекрыты стеной, а какие клетки остались доступными.",
  "ровно одна из точек":
    "Проверить маршрут, который проходит через обе точки. Подходит ли он при условии «ровно одна»?",
  "альтернативные точки": "Разобрать отдельно путь через обе точки. Сколько раз он посчитан?",
  "очередь процессов": "Для двух готовых процессов и одного свободного исполнителя назвать порядок запуска.",
  "бит чётности":
    "На двоичной записи 110 показать разницу между чётностью числа и чётностью количества единиц.",
  кластеризация: "Назвать признак группировки и правило выбора центра до начала вычислений.",
  "сумма по условию": "На трёх значениях показать, когда меняются сумма и счётчик.",
};

export function nextStep(guide: Guide, exam: Exam, slot: Slot) {
  if (!/^информатика( и икт)?$/i.test(exam.subject_name.trim())) return;
  const item = guide.numbers[exam.kind[0] + slot.n];
  if (!item) return;
  const basis = item.base.map((id) => guide.skills[id]);
  const first = basis[0];
  return {
    ...item,
    basis,
    probe: (slot.focus && probes[slot.focus]) || first.probe,
    prior: first.parents.map((id) => guide.skills[id]),
  };
}

export function createBuilder(
  learned: number[],
  now: number,
  selection?: PracticeSelection,
  repeat?: { number: number },
): BuilderSettings {
  const keys = [...Object.keys(selection?.counts ?? {}), ...Object.keys(selection?.subtypes ?? {})].map(
    Number,
  );
  const numbers = repeat ? [repeat.number] : (selection?.numbers ?? (keys.length ? keys : learned));
  return {
    allowed: [...new Set(numbers)].sort((a, b) => a - b),
    count: repeat ? 1 : 5,
    minutes: selection?.minutes ?? 45,
    seed: 0,
    now,
    distribution: selection?.counts && Object.keys(selection.counts).length ? "common" : "individual",
    counts: { ...selection?.counts },
    subtypes: { ...selection?.subtypes },
  };
}

export function variant(plan: Draft, ids?: string[]) {
  const tasks = (ids ?? plan.assigned.map((s) => s.candidates[0].task.id)).map((id) => {
    for (const slot of plan.ranked) {
      const choice = slot.candidates.find((c) => c.task.id === id);
      if (choice) return { slot, choice };
    }
    throw new Error("Состав варианта устарел");
  });
  const minutes = tasks.reduce((sum, t) => sum + t.choice.minutes, 0);
  return {
    ...plan,
    slots: tasks.map(({ slot, choice }) => ({ ...slot, stage: choice.stage, minutes: choice.minutes })),
    tasks: tasks.map((t) => t.choice.task),
    minutes,
    changes: tasks.filter((t, i) => plan.assigned[i]?.candidates[0].task.id !== t.choice.task.id).length,
  };
}

type Variant = ReturnType<typeof variant>;

export function variantProblem(plan: Variant, settings: BuilderSettings) {
  const remaining = new Map(settings.allowed.map((n) => [n, settings.counts[n] ?? 1]));
  const known = new Set<string>();
  for (const [i, t] of plan.tasks.entries()) {
    if (known.has(t.exact)) return "Повтор условия";
    known.add(t.exact);
    const filters = settings.subtypes[t.number];
    if (!remaining.has(t.number) || (filters?.length && !filters.includes(plan.slots[i].subtype)))
      return "Задание не соответствует выбору";
    remaining.set(t.number, remaining.get(t.number)! - 1);
  }
  if (settings.distribution === "common") {
    const missing = [...remaining].filter(([, delta]) => delta > 0);
    if (missing.length)
      return "Не хватает новых условий · " + missing.map(([n, d]) => "№" + n + " × " + d).join(", ");
    if ([...remaining.values()].some((n) => n < 0)) return "Лишние задания по номеру";
  } else if (plan.tasks.length < settings.count)
    return "Не хватает новых условий · " + (settings.count - plan.tasks.length);
  else if (plan.tasks.length > settings.count) return "Лишние задания";
  return "";
}

export function replacements(plan: Variant, position: number, settings: BuilderSettings) {
  const current = plan.tasks[position];
  if (!current) return [];
  const used = new Set(plan.tasks.filter((_, i) => i !== position).map((t) => t.exact));
  return plan.ranked.flatMap((slot) => {
    if (settings.distribution === "common" && slot.n !== current.number) return [];
    const candidates = slot.candidates.filter((c) => !used.has(c.task.exact));
    return candidates.length ? [{ ...slot, candidates }] : [];
  });
}

export function commonNeeds(plans: Draft[]) {
  const groups = new Map<string, { n: number; subtype: string; focus: string; people: Set<string> }>();
  for (const plan of plans)
    for (const slot of plan.ranked) {
      const focus = slot.focus;
      if (
        !focus ||
        !slot.wrong ||
        (slot.subtype && !slot.targeted) ||
        !slot.last?.answered ||
        !slot.candidates.some((c) => c.shared.includes(focus))
      )
        continue;
      const key = JSON.stringify([slot.n, slot.subtype, slot.focus]);
      const row = groups.get(key) ?? { n: slot.n, subtype: slot.subtype, focus, people: new Set<string>() };
      row.people.add(plan.person.id);
      groups.set(key, row);
    }
  return [...groups.values()]
    .filter((row) => row.people.size >= 2)
    .sort((a, b) => b.people.size - a.people.size || a.n - b.n || a.focus.localeCompare(b.focus, "ru"));
}
