"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { UsersRound, Layers3, Timer, BookOpen, ArrowRight, CheckCheck } from "lucide-react";
import { api, assessment, classroom, schedule, type Exam } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import { button, box, picked, field, day } from "./types";
import type { Classroom, Person } from "./class-data";
import {
  rankPractice,
  skills,
  subtypeIndex,
  builderError,
  requestedCount,
  type Bank,
  type BuilderSettings,
  type PracticeSelection,
} from "./practice-data";
import type { Repeat } from "./practice-results";
import guide from "./practice-guide.json";
import {
  preparePractice,
  variant,
  commonNeeds,
  createBuilder,
  variantProblem,
  replacements,
} from "./practice-support";
import { PracticeBuilder } from "./practice-builder";
import { Reason } from "./practice-reason";
import { MonitoringPicker, MonitoringOptions } from "../monitoring-picker";
import type { Monitoring } from "@/lib/api";
import { usePage } from "./paging";
import { examUrl } from "./exam-links";

const root = (id: string) => "/api/assessment/exams/" + id + "/practice";
const levels = ["", "Базовая", "Средняя", "Высокая"];
const compactLevels = ["", "баз.", "сред.", "выс."];
const empty: Classroom = { works: [], rows: [], students: [], limited: false, incomplete: false };
type Catalog = { id: string; name: string };
export function PracticeDirectory({
  examId,
  groupId,
  externalFilters,
  selection,
  repeat,
}: {
  examId?: string;
  groupId?: string;
  externalFilters?: boolean;
  selection?: PracticeSelection;
  repeat?: Repeat;
}) {
  const { data, error } = useLoad(async () =>
    Promise.all([classroom.groups(), assessment.exams(), api<Person[]>("/api/analytics/classes")]),
  );
  const [localGroup, pick] = useState(groupId ?? ""),
    [localExam, choose] = useState(examId ?? "");
  const g = externalFilters ? groupId : localGroup;
  const e = externalFilters ? examId : localExam;
  if (externalFilters && (!g || !e)) return <p>Выберите группу и экзамен.</p>;
  if (!data || error) return <p>{error || "Получаем классы и экзамены…"}</p>;
  const [groups, exams, history] = data;
  const group = groups.find((x) => x.id === g) ?? groups[0];
  const exam =
    exams.find((x) => x.id === e) ??
    exams.find((x) => x.kind === "ege" && x.subject_name === "Информатика") ??
    exams[0];
  if ((e && exam?.id !== e) || (g && group?.id !== g))
    return (
      <p>
        Группа или экзамен недоступны.{" "}
        <Link className="text-brand-text" href="/dashboard/exams?view=practice">
          Выбрать другой класс
        </Link>
      </p>
    );
  if (!group || !exam) return <p>Для подбора нужны активная группа и экзамен в каталоге.</p>;
  return (
    <>
      {!externalFilters && (
        <header className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold">Индивидуальные работы</h2>
          <select
            disabled={!!repeat || !!selection}
            aria-label="Группа"
            className={field}
            value={group.id}
            onChange={(ev) => pick(ev.target.value)}
          >
            {groups.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
          <select
            disabled={!!repeat || !!selection}
            aria-label="Экзамен"
            className={field}
            value={exam.id}
            onChange={(ev) => choose(ev.target.value)}
          >
            {exams.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
        </header>
      )}
      <Load
        repeat={repeat}
        selection={selection}
        key={JSON.stringify([group.id, exam.id, selection, repeat])}
        group={group.id}
        exam={exam}
        history={history.some((x) => x.id === group.id)}
      />
    </>
  );
}
function Load({
  group,
  exam,
  history,
  selection,
  repeat,
}: {
  group: string;
  exam: Exam;
  history: boolean;
  selection?: PracticeSelection;
  repeat?: Repeat;
}) {
  const { data, error, reload } = useLoad(async () =>
    Promise.all([
      api<Bank>(root(exam.id) + "?group=" + group),
      history ? api<Classroom>("/api/analytics/classes/" + group) : Promise.resolve(empty),
    ]),
  );
  const lessons = useLoad(async () => {
    const now = Date.now();
    return (await schedule.lessons(new Date(now - 25 * 86400000), new Date(now + 20 * 86400000)))
      .filter((l) => l.group_id === group && l.status === "scheduled")
      .map((l) => ({
        id: l.id,
        name:
          day(l.starts_at) +
          " · " +
          new Date(l.starts_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) +
          " · " +
          (l.topic || l.title),
      }));
  });
  if (error || !data)
    return (
      <p>
        {error || "Сверяем историю с банком задач…"}{" "}
        {error && (
          <button className={button} onClick={reload}>
            Обновить
          </button>
        )}
      </p>
    );
  return (
    <>
      {lessons.error && (
        <p role="alert">
          Расписание недоступно. <button onClick={lessons.reload}>Повторить</button>
        </p>
      )}
      <Practice
        selection={selection}
        repeat={repeat}
        group={group}
        exam={exam}
        bank={data[0]}
        history={data[1]}
        lessons={lessons.data ?? []}
      />
    </>
  );
}
type Props = {
  selection?: PracticeSelection;
  repeat?: Repeat;
  group: string;
  exam: Pick<Exam, "id" | "kind" | "title" | "subject_name"> & Partial<Pick<Exam, "items">>;
  bank: Bank;
  history: Classroom;
  lessons: Catalog[];
  demo?: boolean;
};
export function Practice(props: Props) {
  const { exam, demo } = props;
  const { bank, history, available, learned, entry, archived, unknown } = useMemo(
    () => preparePractice(guide, exam, props.bank, props.history, demo),
    [exam, props.bank, props.history, demo],
  );
  const [settings, set] = useState<BuilderSettings>(() =>
    createBuilder(learned, demo ? Date.UTC(2026, 10, 7) : Date.now(), props.selection, props.repeat),
  );
  const index = useMemo(() => subtypeIndex(bank.tasks), [bank]);
  const problem = builderError(settings, index);
  const target = requestedCount(settings);
  const recipients = props.repeat?.students ?? props.selection?.students;
  const plans = useMemo(
    () => rankPractice(history, exam.id, bank, settings),
    [history, bank, settings, exam.id],
  );
  const [edits, edit] = useState<Record<string, string[]>>({}),
    [disabled, exclude] = useState<string[]>(() =>
      recipients ? bank.students.filter((s) => !recipients.includes(s.id)).map((s) => s.id) : [],
    ),
    [who, focus] = useState(""),
    [position, slot] = useState(0),
    [query, search] = useState(""),
    [checkout, review] = useState(false);
  const [busy, start] = useState(false),
    [error, fail] = useState(""),
    [result, done] = useState<string[] | null>(null);
  const [grade, setGrade] = useState(exam.kind === "oge" ? 9 : 10),
    [name, rename] = useState("Индивидуальная тренировка · " + exam.title),
    [kind, type] = useState("test"),
    [lesson, attach] = useState(""),
    [due, date] = useState("");
  const [monitoring, monitor] = useState<Monitoring>("off");
  const [request, reset] = useState("");
  const update = (patch: Partial<BuilderSettings>) => {
    set({ ...settings, ...patch });
    if (Object.keys(patch).every((k) => k === "minutes")) return;
    edit({});
    slot(0);
  };
  const list = useMemo(
    () =>
      plans.map((p) => {
        const v = variant(p, edits[p.person.id]);
        return { ...v, problem: variantProblem(v, settings) };
      }),
    [plans, edits, settings],
  );
  const needs = useMemo(
    () => commonNeeds(plans.filter((p) => !disabled.includes(p.person.id))),
    [plans, disabled],
  );
  const chosen = list.filter((x) => !disabled.includes(x.person.id));
  const enough = (x: (typeof list)[number]) => !x.problem;
  const short = chosen.filter((x) => !enough(x));
  const overtime = chosen.filter((x) => x.minutes > settings.minutes && enough(x));
  const [filter, show] = useState(recipients ? "selected" : "all");
  const [prior, remember] = useState<{
    settings: BuilderSettings;
    disabled: string[];
    edits: typeof edits;
    name: string;
  } | null>(null);
  const filtered = list.filter(
    (x) =>
      x.person.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "all" ||
        (filter === "short" && !enough(x)) ||
        (filter === "over" && enough(x) && x.minutes > settings.minutes) ||
        (filter === "selected" && !disabled.includes(x.person.id)) ||
        (filter === "changes" && x.changes > 0) ||
        (filter === "diagnostic" && x.slots.some((s) => !s.last))),
  );
  const page = usePage(filtered, "Получатели", 30);
  const active = page.visible.find((x) => x.person.id === who) ?? page.visible[0] ?? list[0];
  const activePosition = active?.tasks[position] ? position : 0;
  const current = active?.tasks[activePosition];
  const info = active?.slots[activePosition];
  const candidates = chosen.flatMap((x) => x.tasks);
  const unique = new Set(candidates.map((x) => x.exact)).size;
  const subtypeCount = new Set(
    chosen.flatMap((x) => x.slots.filter((s) => s.subtype).map((s) => s.n + "|" + s.subtype)),
  ).size;
  const alternatives = active ? replacements(active, activePosition, settings) : [];
  const replacementNumbers = [...new Set(alternatives.map((s) => s.n))].sort((a, b) => a - b);
  const replacementSubtypes = alternatives.filter((s) => s.n === current?.number);
  const options = replacementSubtypes.find((s) => s.subtype === info?.subtype)?.candidates ?? [];
  const parts = Math.ceil(chosen.length / 10);
  const range = (values: number[]) =>
    !values.length
      ? "—"
      : Math.min(...values) === Math.max(...values)
        ? String(values[0])
        : Math.min(...values) + "–" + Math.max(...values);
  const duration = range(chosen.map((x) => x.minutes));
  const metrics = [
    [UsersRound, "Получатели", chosen.length + " / " + list.length],
    [BookOpen, "Задач на ученика", range(chosen.map((x) => x.tasks.length))],
    [Layers3, "Разных условий", unique + " / " + candidates.length],
    [CheckCheck, "Подтипов", subtypeCount || "—"],
    [Timer, "Оценка времени", duration + " мин"],
  ] as const;
  const invalid = !chosen.length || chosen.length > 100 || short.length > 0 || !!problem;
  const deadline = due ? new Date(due) : null;
  async function issue() {
    if (invalid || busy || demo) return;
    if (deadline && !Number.isFinite(deadline.getTime())) return fail("Проверьте срок сдачи");
    start(true);
    fail("");
    try {
      const response = await api<{ assignments: string[] }>(root(exam.id), {
        method: "POST",
        body: {
          request_id: request,
          monitoring,
          minutes: settings.minutes,
          group: props.group,
          title: name.trim(),
          grade,
          kind,
          lesson: kind === "homework" ? lesson : null,
          deadline: deadline?.toISOString() ?? null,
          selections: chosen.map((x) => ({
            student: x.person.id,
            tasks: x.tasks.map((t) => t.id),
            versions: x.tasks.every((t) => t.revision)
              ? Object.fromEntries(x.tasks.map((t) => [t.id, t.revision]))
              : undefined,
          })),
        },
      });
      done(response.assignments);
    } catch (e) {
      fail(errorText(e));
    } finally {
      start(false);
    }
  }
  if (!bank.students.length) return <p>В классе нет активных учеников.</p>;
  if (!available.length)
    return (
      <p>
        {unknown
          ? "У задач №27 не подтверждён навык кластеризации. Временно исключено · " + unknown + "."
          : "Для этого экзамена пока нет доступных задач актуального формата с одним номером."}{" "}
        <Link className="text-brand-text" href="/dashboard/exam-bank">
          Открыть банк ↗
        </Link>
      </p>
    );
  if (result)
    return (
      <section className={box + " space-y-3 p-4"}>
        <h2 className="text-base font-semibold">Выдано ученикам · {chosen.length}</h2>
        <Link className={picked + " mr-2 inline-block"} href={examUrl("training", props.group, exam.id)}>
          К моим работам
        </Link>
        {result.map((id, i) => (
          <Link className={button + " inline-block mr-2"} key={id} href={"/dashboard/assignments/" + id}>
            Назначение {i + 1} ↗
          </Link>
        ))}
      </section>
    );
  if (checkout)
    return (
      <section className={box + " space-y-3 p-4"}>
        <header className="flex flex-wrap items-center gap-2">
          <button
            className={button}
            disabled={busy}
            onClick={() => {
              review(false);
              fail("");
            }}
          >
            ← К подбору
          </button>
          <h2 className="text-sm font-semibold">Проверка перед выдачей</h2>
        </header>
        <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 gap-1">
            Название
            <input
              className={field + " min-w-0"}
              maxLength={160}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            Класс
            <select className={field} value={grade} onChange={(e) => setGrade(+e.target.value)}>
              {Array.from({ length: 11 }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Вид работы
            <select className={field} value={kind} onChange={(e) => type(e.target.value)}>
              <option value="test">Тест</option>
              <option value="homework">Домашняя работа</option>
            </select>
          </label>
          {kind === "homework" && (
            <label className="grid min-w-0 gap-1">
              Урок
              <select className={field} value={lesson} onChange={(e) => attach(e.target.value)}>
                <option value="">
                  {props.lessons.length ? "Выберите урок" : "Нет уроков за период −25 / +20 дней"}
                </option>
                {props.lessons.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="grid gap-1">
            Срок сдачи · местное время
            <input
              type="datetime-local"
              className={field}
              value={due}
              onChange={(e) => date(e.target.value)}
            />
          </label>
        </fieldset>
        {demo ? (
          <MonitoringOptions value={monitoring} onChange={monitor} pilot plus />
        ) : (
          <MonitoringPicker
            value={monitoring}
            onChange={monitor}
            disabled={busy}
            informatics={exam.subject_name === "Информатика"}
          />
        )}
        <p className="rounded-lg bg-muted p-3">
          Получателей · {chosen.length}　Задач на ученика · {range(chosen.map((x) => x.tasks.length))}　Оценка
          времени · {duration} мин. Тренировка появится в разделе «ЕГЭ и ОГЭ» в одной строке. Частей · {parts}{" "}
          (до 10 вариантов в каждой). Одна попытка, таймер на {settings.minutes} мин, по одному баллу за
          задачу, без выставления в журнал.
        </p>
        {!!overtime.length && (
          <p className="rounded-lg bg-sun/15 px-3 py-2" role="status">
            Прогноз превышает таймер у {overtime.length} уч. По истечении времени попытка завершится.
          </p>
        )}
        <div className="max-h-96 divide-y divide-line overflow-auto">
          {chosen.map((x, i) => (
            <div className="flex flex-wrap gap-2 py-2" key={x.person.id}>
              <b className="w-44 truncate">
                {i + 1}. {x.person.name}
              </b>
              <span className="w-16 text-fg-soft">{x.minutes} мин</span>
              {x.tasks.map((t, i) => (
                <span className="rounded bg-muted px-2" key={t.id} title={x.slots[i].subtype || t.title}>
                  №{t.number} · {t.code}
                </span>
              ))}
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{demo ? "Демонстрация · выдача отключена" : "После выдачи ученики получат уведомления."}</p>
          <button
            disabled={demo || busy || invalid || !name.trim() || (kind === "homework" && !lesson)}
            onClick={issue}
            className={picked + " disabled:opacity-50"}
          >
            {busy ? "Сохраняем…" : "Выдать · " + chosen.length}
          </button>
        </div>
      </section>
    );
  const builder = (
    <PracticeBuilder
      settings={settings}
      available={available}
      learned={learned}
      index={index}
      title={(n) => entry(n)?.title ?? exam.items?.find((x) => x.number === n)?.title}
      update={update}
    />
  );
  if (!settings.allowed.length) return builder;
  return (
    <>
      {props.repeat && (
        <p className="rounded-lg bg-brand/10 px-3 py-2">
          Повторение №{props.repeat.number} · в прошлой работе пропустили или не набрали полный балл{" "}
          {props.repeat.students.length} уч. Выбраны только действующие участники группы.{" "}
          {available.includes(props.repeat.number) ? "" : "Новых условий по номеру нет."}
        </p>
      )}
      {props.selection && (
        <p className="rounded-lg bg-brand/10 px-3 py-2">
          Отбор из аналитики · проверьте номера, подтипы и получателей перед выдачей.
          {recipients &&
            " В группе найдено " +
              bank.students.filter((s) => recipients.includes(s.id)).length +
              " из " +
              new Set(recipients).size +
              " уч."}
        </p>
      )}
      {builder}
      <p className="text-[11px] leading-relaxed text-fg-soft">
        Исключены ранее выданные ученику задания и копии условий. Цифры у подтипов показывают запас в банке до
        исключения. {history.limited && "Для оценки навыков учтены последние 60 назначений. "}
        {history.incomplete && "История неполная. "}
        {unknown > 0 && "У задач №27 не подтверждена кластеризация · " + unknown + ". "}
        {archived > 0 && "Исключено задач старого формата · " + archived + ". "}
        {Object.keys(edits).length > 0 && "Изменение состава сбросит ручные замены."}
      </p>
      {problem && (
        <p className="text-danger" role="alert">
          {problem}
        </p>
      )}
      {!problem && overtime.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-sun/15 px-3 py-2 text-[11px]">
          Прогноз выше таймера ({settings.minutes} мин) у {overtime.length} уч. Количество заданий сохранено.
          <button
            className="ml-auto font-medium text-brand-text"
            onClick={() => {
              show("over");
              search("");
            }}
          >
            Показать
          </button>
        </p>
      )}
      <div className={box + " grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-5 lg:divide-x"}>
        {metrics.map(([Icon, label, v]) => (
          <div key={label} className="px-3 py-2">
            <p className="flex items-center gap-1.5 text-fg-soft">
              <Icon size={13} />
              {label}
            </p>
            <b className="text-lg">{v}</b>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={button}
          onClick={() => {
            exclude([]);
            show("all");
          }}
        >
          Выбрать всех
        </button>
        <button className={button} onClick={() => exclude(list.map((x) => x.person.id))}>
          Снять выбор
        </button>
        <input
          className={field}
          placeholder="Поиск по фамилии"
          aria-label="Поиск по фамилии"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          className={field}
          aria-label="Показать учеников"
          value={filter}
          onChange={(e) => show(e.target.value)}
        >
          <option value="all">Весь класс</option>
          <option value="selected">Выбранные · {chosen.length}</option>
          <option value="diagnostic">С диагностикой</option>
          <option value="changes">С заменами</option>
          <option value="over">
            Дольше таймера · {list.filter((x) => enough(x) && x.minutes > settings.minutes).length}
          </option>
          <option value="short">Не хватает задач · {list.filter((x) => !enough(x)).length}</option>
        </select>
        {page.controls}
        <button
          className={picked + " ml-auto inline-flex items-center gap-1 disabled:opacity-50"}
          disabled={invalid}
          onClick={() => {
            reset(crypto.randomUUID());
            review(true);
          }}
        >
          Проверить и выдать · {chosen.length}
          <ArrowRight size={14} />
        </button>
      </div>
      {prior && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand/10 px-3 py-2">
          <b>Тренировка для группы</b>
          <span>Перед выдачей проверьте получателей и номера.</span>
          <button
            className="ml-auto font-medium text-brand-text"
            onClick={() => {
              set(prior.settings);
              exclude(prior.disabled);
              edit(prior.edits);
              rename(prior.name);
              remember(null);
              show("all");
              focus("");
              search("");
              slot(0);
            }}
          >
            Вернуть исходный подбор
          </button>
        </div>
      )}
      {!prior && needs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <b className="text-fg-soft">Подобрать для группы</b>
          {needs.slice(0, 4).map((n) => (
            <button
              key={JSON.stringify([n.n, n.subtype, n.focus])}
              className="max-w-full truncate rounded-md border border-line bg-surface px-2 py-1 hover:bg-muted"
              title={"Оставить только этих учеников · " + n.focus}
              onClick={() => {
                remember({ settings, disabled, edits, name });
                rename("Тренировка · " + exam.title + " №" + n.n);
                update({
                  allowed: [n.n],
                  count: 1,
                  counts: { [n.n]: 1 },
                  subtypes: n.subtype ? { [n.n]: [n.subtype] } : settings.subtypes,
                });
                exclude(list.filter((x) => !n.people.has(x.person.id)).map((x) => x.person.id));
                show("selected");
                search("");
                focus("");
              }}
            >
              №{n.n} · {n.subtype || n.focus} <b className="ml-1 text-brand-text">{n.people.size}</b>
            </button>
          ))}
        </div>
      )}
      {invalid && !problem && (
        <p role="status">
          {!chosen.length
            ? "Выберите получателей."
            : chosen.length > 100
              ? "Выберите до 100 учеников."
              : "Не хватает новых условий для " +
                short.length +
                " уч. Расширьте выбор подтипов или уменьшите число заданий."}
          {!!short.length && (
            <button
              className="ml-2 font-semibold text-brand-text"
              onClick={() => {
                show("short");
                search("");
              }}
            >
              Показать дефицит
            </button>
          )}
          {!!short.length && short.length < chosen.length && (
            <button
              className="ml-2 font-semibold text-brand-text"
              onClick={() => exclude([...disabled, ...short.map((x) => x.person.id)])}
            >
              Оставить готовые · {chosen.length - short.length}
            </button>
          )}
        </p>
      )}
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_375px]">
        <section id="practice-list" tabIndex={-1} className={box + " min-w-0 overflow-hidden scroll-mt-20"}>
          <div className="max-h-[650px] overflow-auto scroll-pt-10">
            <table className="w-full whitespace-nowrap text-left text-[11px]">
              <thead className="sticky top-0 z-10 bg-muted text-fg-soft">
                <tr>
                  {["Ученик", "Вариант · номер и уровень", "Номеров", "План", "Задач"].map((h) => (
                    <th key={h} className="px-2 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.visible.map((x) => {
                  const slots = x.slots;
                  const complete = enough(x);
                  return (
                    <tr
                      key={x.person.id}
                      className={"border-t border-line hover:bg-muted " + (active === x ? "bg-muted" : "")}
                    >
                      <td className="px-2 py-1.5">
                        <label className="flex w-36 items-center gap-2">
                          <input
                            className="accent-brand"
                            type="checkbox"
                            checked={!disabled.includes(x.person.id)}
                            onChange={(e) =>
                              exclude(
                                e.target.checked
                                  ? disabled.filter((k) => k !== x.person.id)
                                  : [...disabled, x.person.id],
                              )
                            }
                          />
                          <span className="truncate" title={x.person.name}>
                            {x.person.name}
                          </span>
                        </label>
                      </td>
                      <td className="px-2">
                        <div className="flex min-w-56 flex-wrap gap-y-1 py-1">
                          {x.tasks.map((t, i) => (
                            <button
                              key={t.id}
                              title={
                                (slots[i].subtype || t.title) +
                                " · " +
                                levels[t.level] +
                                " сложность · " +
                                slots[i].reason +
                                " · " +
                                (slots[i].focus ?? "первичная диагностика")
                              }
                              aria-label={
                                x.person.name +
                                " · Задание " +
                                (i + 1) +
                                " · №" +
                                t.number +
                                " · " +
                                slots[i].reason
                              }
                              aria-pressed={active === x && current === t}
                              className={
                                "mr-1 rounded px-2 py-1 font-medium " +
                                (active === x && current === t
                                  ? "bg-brand-text text-on-brand"
                                  : slots[i].wrong
                                    ? "bg-danger/10"
                                    : slots[i].reason === "Диагностика"
                                      ? "bg-sun/20"
                                      : "bg-brand/15")
                              }
                              onClick={() => {
                                focus(x.person.id);
                                slot(i);
                                if (matchMedia("(width < 80rem)").matches)
                                  requestAnimationFrame(() =>
                                    document.getElementById("practice-card")?.focus(),
                                  );
                              }}
                            >
                              №{t.number} · {compactLevels[t.level]}
                            </button>
                          ))}
                        </div>
                        {!complete && !problem && (
                          <p className="max-w-80 whitespace-normal pb-1 text-[11px] text-danger">
                            {x.problem}
                          </p>
                        )}
                      </td>
                      <td className="px-2">{new Set(slots.map((s) => s.n)).size}</td>
                      <td className="px-2">
                        <div className="w-16 tabular-nums">{x.minutes} мин</div>
                        {settings.minutes > 0 && (
                          <div className="h-1 w-16 overflow-hidden rounded-full bg-muted">
                            <div
                              className={
                                "h-full rounded-full " +
                                (x.minutes > settings.minutes ? "bg-sun" : "bg-brand")
                              }
                              style={{ width: Math.min(100, (100 * x.minutes) / settings.minutes) + "%" }}
                            />
                          </div>
                        )}
                      </td>
                      <td className={"px-2 " + (complete ? "text-brand-text" : "text-danger")}>
                        {slots.length}
                        {!problem && "/" + target}
                        {x.changes > 0 && " *"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!filtered.length && <p className="p-3">Никого не нашли</p>}
          </div>
          <footer className="flex flex-wrap gap-3 border-t border-line p-2 text-[11px] text-fg-soft">
            <span className="text-danger">● Ошибка или пропуск</span>
            <span>
              <span className="text-sun">●</span> Диагностика
            </span>
            <span className="text-brand-text">● Закрепление и повторение</span>
            <span>* Ручная замена</span>
          </footer>
        </section>
        <aside
          hidden={!page.visible.length}
          id="practice-card"
          tabIndex={-1}
          className={box + " min-w-0 scroll-mt-20 space-y-3 p-3"}
        >
          <button
            className="text-brand-text xl:hidden"
            onClick={() => document.getElementById("practice-list")?.focus()}
          >
            ↑ К вариантам
          </button>
          <div className="flex items-center justify-between gap-1">
            <h3 className="font-semibold">{active.person.name}</h3>
            {active.changes > 0 && (
              <button
                className="text-[11px] text-brand-text"
                onClick={() => {
                  const next = { ...edits };
                  delete next[active.person.id];
                  edit(next);
                  slot(0);
                }}
              >
                Вернуть подбор
              </button>
            )}
            <span className="text-fg-soft">{active.minutes} мин</span>
          </div>
          {current && info ? (
            <>
              <div className="flex flex-wrap gap-1">
                {active.tasks.map((t, i) => (
                  <button
                    className={current === t ? picked : button}
                    onClick={() => slot(i)}
                    key={t.id}
                    aria-pressed={current === t}
                    title={active.slots[i].subtype || t.title}
                  >
                    {i + 1} · №{t.number}
                  </button>
                ))}
              </div>
              <Reason
                key={active.person.id + current.id}
                info={info}
                current={current}
                exam={exam}
                timer={settings.minutes}
                personal={settings.distribution === "individual"}
                edited={current.id !== active.assigned[activePosition]?.candidates[0].task.id}
                count={active.tasks.filter((t) => t.number === current.number).length}
              />
              <div className="space-y-2 border-t border-line pt-3">
                <h4 className="font-semibold">Замена задания</h4>
                {settings.distribution === "individual" && (
                  <select
                    className={field + " w-full"}
                    aria-label="Заменить номер"
                    value={current.number}
                    onChange={(e) =>
                      replace(alternatives.find((s) => s.n === +e.target.value)!.candidates[0].task.id)
                    }
                  >
                    {replacementNumbers.map((n) => (
                      <option key={n} value={n}>
                        №{n} · {entry(n)?.title || "Задания"}
                      </option>
                    ))}
                  </select>
                )}
                {replacementSubtypes.length > 1 && (
                  <select
                    className={field + " w-full"}
                    aria-label="Заменить подтип"
                    value={info.subtype}
                    onChange={(e) =>
                      replace(
                        replacementSubtypes.find((s) => s.subtype === e.target.value)!.candidates[0].task.id,
                      )
                    }
                  >
                    {replacementSubtypes.map((s) => (
                      <option key={s.subtype} value={s.subtype}>
                        {s.subtype || "Без подтипа"} · {s.reason} · {s.candidates[0].minutes} мин
                      </option>
                    ))}
                  </select>
                )}
                <select
                  className={field + " w-full"}
                  aria-label="Заменить задачу"
                  value={current.id}
                  onChange={(e) => replace(e.target.value)}
                >
                  {options.map((c) => (
                    <option key={c.task.id} value={c.task.id}>
                      {c.task.code} · {levels[c.task.level]} · {skills(c.task).join(", ") || c.task.title}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-fg-soft">
                  Других условий в этом подтипе · {Math.max(0, options.length - 1)}
                </span>
              </div>
            </>
          ) : (
            <p>{problem || active.problem || "Нет новых задач по выбранным номерам."}</p>
          )}
        </aside>
      </div>
    </>
  );
  function replace(key: string) {
    edit({ ...edits, [active.person.id]: active.tasks.map((t) => (t === current ? key : t.id)) });
  }
}
