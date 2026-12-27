"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { UsersRound, Layers3, Timer, BookOpen, Shuffle, ArrowRight, CheckCheck } from "lucide-react";
import { api, assessment, classroom, schedule, type Exam } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import { button, box, picked, field, day } from "./types";
import type { Classroom, Person } from "./class-data";
import { rankPractice, skills, type Bank, type Settings } from "./practice-data";
import type { Repeat } from "./practice-results";
import guide from "./practice-guide.json";
import { preparePractice, variant, commonNeeds } from "./practice-support";
import { Reason } from "./practice-reason";
import { MonitoringPicker, MonitoringOptions } from "../monitoring-picker";
import type { Monitoring } from "@/lib/api";
import { usePage } from "./paging";

const root = (id: string) => "/api/assessment/exams/" + id + "/practice";
const levels = ["", "Базовая", "Средняя", "Высокая"];
const empty: Classroom = { works: [], rows: [], students: [], limited: false, incomplete: false };
type Catalog = { id: string; name: string };
export function PracticeDirectory({
  examId,
  groupId,
  repeat,
}: {
  examId?: string;
  groupId?: string;
  repeat?: Repeat;
}) {
  const { data, error } = useLoad(async () =>
    Promise.all([classroom.groups(), assessment.exams(), api<Person[]>("/api/analytics/classes")]),
  );
  const [g, pick] = useState(groupId ?? ""),
    [e, choose] = useState(examId ?? "");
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
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Индивидуальные работы</h2>
        <select
          disabled={!!repeat}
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
          disabled={!!repeat}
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
      <Load
        repeat={repeat}
        key={group.id + exam.id}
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
  repeat,
}: {
  group: string;
  exam: Exam;
  history: boolean;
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
  repeat?: Repeat;
  group: string;
  exam: Pick<Exam, "id" | "kind" | "title" | "subject_name">;
  bank: Bank;
  history: Classroom;
  lessons: Catalog[];
  demo?: boolean;
};
export function Practice(props: Props) {
  const { exam, demo } = props;
  const { bank, history, available, learned, entry, archived, unknown, supported } = useMemo(
    () => preparePractice(guide, exam, props.bank, props.history),
    [exam, props.bank, props.history],
  );
  const [desired, set] = useState<Settings>(() => ({
    allowed: props.repeat ? (available.includes(props.repeat.number) ? [props.repeat.number] : []) : learned,
    count: props.repeat ? 1 : supported ? 0 : 5,
    minutes: supported ? 45 : undefined,
    goal: 80,
    seed: 0,
    now: demo ? Date.UTC(2026, 10, 7) : Date.now(),
    strategy: props.repeat ? "errors" : "balanced",
  }));
  // Ноль в настройке количества означает автоматический подбор на отведённое время.
  const settings = useMemo(
    () => ({ ...desired, count: Math.min(desired.count || 30, Math.max(1, desired.allowed.length)) }),
    [desired],
  );
  const plans = useMemo(
    () => rankPractice(history, exam.id, bank, settings),
    [history, bank, settings, exam.id],
  );
  const [edits, edit] = useState<Record<string, string[]>>({}),
    [disabled, exclude] = useState<string[]>(() =>
      props.repeat
        ? bank.students.filter((s) => !props.repeat!.students.includes(s.id)).map((s) => s.id)
        : [],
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
  const update = (patch: Partial<Settings>) => {
    const next = { ...desired, ...patch };
    if (!next.minutes && !next.count) next.count = 5;
    set(next);
    edit({});
    slot(0);
  };
  const list = useMemo(() => plans.map((p) => variant(p, edits[p.person.id])), [plans, edits]);
  const needs = useMemo(() => commonNeeds(plans), [plans]);
  const chosen = list.filter((x) => !disabled.includes(x.person.id));
  const enough = (x: (typeof list)[number]) =>
    settings.minutes
      ? x.tasks.length > 0 && x.minutes <= settings.minutes
      : x.tasks.length === settings.count;
  const short = chosen.filter((x) => !enough(x));
  const [filter, show] = useState(props.repeat ? "selected" : "all");
  const [prior, remember] = useState<{
    settings: Settings;
    disabled: string[];
    edits: typeof edits;
    name: string;
  } | null>(null);
  const filtered = list.filter(
    (x) =>
      x.person.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "all" ||
        (filter === "short" && !enough(x)) ||
        (filter === "selected" && !disabled.includes(x.person.id)) ||
        (filter === "changes" && x.changes > 0) ||
        (filter === "diagnostic" && x.slots.some((s) => !s.last))),
  );
  const page = usePage(filtered, "Получатели", 30);
  const active = page.visible.find((x) => x.person.id === who) ?? page.visible[0] ?? list[0];
  const current = active?.tasks[position] ?? active?.tasks[0];
  const info = active?.ranked.find((x) => x.n === current?.number);
  const candidates = chosen.flatMap((x) => x.tasks);
  const unique = new Set(candidates.map((x) => x.exact)).size;
  const used = new Set(active?.tasks.filter((x) => x !== current).map((x) => x.number));
  const otherTexts = new Set(active?.tasks.filter((x) => x !== current).map((x) => x.exact));
  const othersMinutes =
    (active?.minutes ?? 0) - (info?.candidates.find((c) => c.task.id === current?.id)?.minutes ?? 0);
  const alternatives =
    active?.ranked
      .map((s) => ({
        ...s,
        candidates: s.candidates.filter(
          (c) =>
            !otherTexts.has(c.task.exact) &&
            (!settings.minutes || othersMinutes + c.minutes <= settings.minutes),
        ),
      }))
      .filter((s) => s.candidates.length && !used.has(s.n)) ?? [];
  const options = alternatives.find((s) => s.n === current?.number)?.candidates ?? [];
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
    [CheckCheck, "Задач с навыками", candidates.filter((x) => skills(x).length).length],
    [Timer, "Время на работу", duration + " мин"],
  ] as const;
  const invalid = !chosen.length || chosen.length > 100 || short.length > 0 || !settings.allowed.length;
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
        <Link className={picked + " mr-2 inline-block"} href="/dashboard/exams?view=training">
          К выданным тренировкам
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
        {demo ? <MonitoringOptions value={monitoring} onChange={monitor} pilot plus/> :
          <MonitoringPicker value={monitoring} onChange={monitor} disabled={busy} informatics={exam.subject_name==="Информатика"}/>}
        <p className="rounded-lg bg-muted p-3">
          Получателей · {chosen.length}　Задач на ученика · {range(chosen.map((x) => x.tasks.length))}　Оценка
          времени · {duration} мин. Тренировка появится в разделе «ЕГЭ и ОГЭ» в одной строке. Частей · {parts}{" "}
          (до 10 вариантов в каждой). Одна попытка, без таймера, по одному баллу за задачу, без выставления в журнал.
        </p>
        <div className="max-h-96 divide-y divide-line overflow-auto">
          {chosen.map((x, i) => (
            <div className="flex flex-wrap gap-2 py-2" key={x.person.id}>
              <b className="w-44 truncate">
                {i + 1}. {x.person.name}
              </b>
              <span className="w-16 text-fg-soft">{x.minutes} мин</span>
              {x.tasks.map((t) => (
                <span className="rounded bg-muted px-2" key={t.id}>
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
  return (
    <>
      {props.repeat && (
        <p className="rounded-lg bg-brand/10 px-3 py-2">
          Повторение №{props.repeat.number} · в прошлой работе пропустили или не набрали полный балл{" "}
          {props.repeat.students.length} уч. Выбраны только действующие участники группы.{" "}
          {available.includes(props.repeat.number) ? "" : "Новых условий по номеру нет."}
        </p>
      )}
      <section className={box + " space-y-2.5 p-3"}>
        <header className="flex flex-wrap items-center gap-2">
          <b className="mr-auto text-sm">Подбор по истории решений</b>
          <select
            aria-label="Стратегия"
            className={field}
            value={settings.strategy}
            onChange={(e) => update({ strategy: e.target.value as Settings["strategy"] })}
          >
            <option value="balanced">Сбалансированно</option>
            <option value="errors">Сначала ошибки</option>
            <option value="repeat">Повторение</option>
          </select>
          <label>
            Цель{" "}
            <select
              className={field}
              value={settings.goal}
              onChange={(e) => update({ goal: +e.target.value })}
            >
              {[60, 70, 80, 90, 100].map((n) => (
                <option key={n} value={n}>
                  {n}% баллов
                </option>
              ))}
            </select>
          </label>
          <label>
            Время{" "}
            <select
              className={field}
              aria-label="Время тренировки"
              value={settings.minutes ?? ""}
              onChange={(e) => update({ minutes: +e.target.value || undefined })}
            >
              <option value="">По количеству</option>
              {[10, 15, 20, 25, 30, 35, 40, 45, 60, 75, 90, 120, 150, 180, 235].map((m) => (
                <option key={m} value={m}>
                  {m} мин
                </option>
              ))}
            </select>
          </label>
          <label>
            {settings.minutes ? "Макс. задач" : "Задач"}{" "}
            <select
              className={field}
              aria-label="Количество заданий"
              value={desired.count ? settings.count : 0}
              onChange={(e) => update({ count: +e.target.value })}
            >
              {settings.minutes && <option value={0}>Авто</option>}
              {Array.from({ length: Math.min(30, Math.max(1, settings.allowed.length)) }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </select>
          </label>
          <button
            className={button + " inline-flex items-center gap-1"}
            onClick={() => update({ seed: settings.seed + 1 })}
          >
            <Shuffle size={13} />
            Пересобрать
          </button>
        </header>
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-fg-soft">Изученные номера</span>
          {available.map((n) => (
            <button
              key={n}
              title={entry(n)?.title}
              className={(settings.allowed.includes(n) ? picked : button) + " min-w-8"}
              aria-pressed={settings.allowed.includes(n)}
              onClick={() =>
                update({
                  allowed: settings.allowed.includes(n)
                    ? settings.allowed.filter((x) => n !== x)
                    : [...settings.allowed, n],
                })
              }
            >
              {n}
            </button>
          ))}
          <button className="ml-auto px-1 text-brand-text" onClick={() => update({ allowed: learned })}>
            Из истории
          </button>
          <button className="px-1 text-brand-text" onClick={() => update({ allowed: [] })}>
            Сбросить
          </button>
          <button className="px-1 text-brand-text" onClick={() => update({ allowed: available })}>
            Все
          </button>
        </div>
        <p className="text-[11px] text-fg-soft">
          {settings.minutes
            ? "Собираем варианты в пределах выбранного времени, без таймера."
            : "Одинаковое количество задач для всех."}{" "}
          Уже выданные вами задания и решённые учеником условия исключены.{" "}
          {history.limited && "Для оценки навыков учтены последние 60 назначений. "}
          {history.incomplete && "История неполная. "}
          {unknown > 0 && "У задач №27 не подтверждена кластеризация · " + unknown + ". "}
          {archived > 0 && "Исключено задач старого формата · " + archived + ". "}
          {Object.keys(edits).length > 0 && "Изменение параметров сбросит ручные замены."}
        </p>
      </section>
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
              key={n.n + n.focus}
              className="max-w-full truncate rounded-md border border-line bg-surface px-2 py-1 hover:bg-muted"
              title="Оставить только этих учеников и один номер"
              onClick={() => {
                remember({ settings: desired, disabled, edits, name });
                rename("Тренировка · " + exam.title + " №" + n.n);
                update({ allowed: [n.n], count: 1, strategy: "errors" });
                exclude(list.filter((x) => !n.people.has(x.person.id)).map((x) => x.person.id));
                show("selected");
                search("");
                focus("");
              }}
            >
              №{n.n} · {n.focus} <b className="ml-1 text-brand-text">{n.people.size}</b>
            </button>
          ))}
        </div>
      )}
      {invalid && (
        <p role="status">
          {!chosen.length
            ? "Выберите получателей."
            : chosen.length > 100
              ? "Выберите до 100 учеников."
              : !settings.allowed.length
                ? "Выберите изученные номера для тренировки."
                : "Не удалось собрать варианты для " +
                  short.length +
                  " уч. Добавьте номера, увеличьте время или уменьшите число задач."}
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
                  {["Ученик", "Вариант · номер и сложность", "К разбору", "План", "Задач"].map((h) => (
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
                                t.title +
                                " · " +
                                slots[i].reason +
                                " · " +
                                (slots[i].focus ?? "первичная диагностика")
                              }
                              aria-label={x.person.name + " · №" + t.number + " · " + slots[i].reason}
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
                              №{t.number} · {t.level}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="px-2">{slots.filter((s) => s.wrong).length}</td>
                      <td className="px-2">
                        <div className="w-16 tabular-nums">{x.minutes} мин</div>
                        {settings.minutes && (
                          <div className="h-1 w-16 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-brand"
                              style={{ width: (100 * x.minutes) / settings.minutes + "%" }}
                            />
                          </div>
                        )}
                      </td>
                      <td className={"px-2 " + (complete ? "text-brand-text" : "text-danger")}>
                        {slots.length}
                        {!settings.minutes && "/" + settings.count}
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
                  <button className={current === t ? picked : button} onClick={() => slot(i)} key={t.id}>
                    №{t.number}
                  </button>
                ))}
              </div>
              <Reason key={active.person.id + current.id} info={info} current={current} exam={exam} />
              <div className="space-y-2 border-t border-line pt-3">
                <h4 className="font-semibold">Замена задания</h4>
                <select
                  className={field + " w-full"}
                  aria-label="Заменить номер"
                  value={current.number}
                  onChange={(e) =>
                    replace(alternatives.find((s) => s.n === +e.target.value)!.candidates[0].task.id)
                  }
                >
                  {alternatives.map((s) => (
                    <option key={s.n} value={s.n}>
                      №{s.n} · {s.reason} · {s.candidates[0].minutes} мин
                    </option>
                  ))}
                </select>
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
                <span className="text-[11px] text-fg-soft">Доступно новых условий · {options.length}</span>
              </div>
            </>
          ) : (
            <p>
              {active.ranked.length && settings.minutes
                ? "Нужно хотя бы " +
                  Math.min(...active.ranked.flatMap((s) => s.candidates.map((c) => c.minutes))) +
                  " мин. Увеличьте время или добавьте более короткие задания."
                : "Нет новых задач по выбранным номерам."}
            </p>
          )}
        </aside>
      </div>
    </>
  );
  function replace(key: string) {
    edit({ ...edits, [active.person.id]: active.tasks.map((t) => (t === current ? key : t.id)) });
  }
}
