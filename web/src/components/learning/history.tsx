"use client";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { focusPanel, navigateMatrix } from "./matrix-navigation";
import { usePage } from "./paging";
import {
  ChartNoAxesCombined,
  Check,
  ArrowUpRight,
  Timer,
  Route,
  Layers3,
  Monitor,
  FileText,
} from "lucide-react";
import { Profile } from "./profile";
import { series as buildSeries, summary } from "./profile-data";
import { Shot } from "../ai-review/detail";
import { SubtypeTable } from "./subtype-table";
import { api, assessment, apiFile, classroom } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { AttachmentView } from "@/components/files";
import {
  box,
  button,
  field,
  picked,
  day,
  key,
  median,
  method,
  methods,
  modes,
  rate,
  time,
  title,
  tools,
  unique,
  type Item,
  type Row,
  type Result,
} from "./types";

const root = "/api/analytics/students";
const exams: Record<string, string> = { ege: "ЕГЭ", oge: "ОГЭ", regular: "Другие задания" };
const group = (t: Item) => [t.exam, t.subject, t.exam_id ?? ""].join("|");
const tone = (t: Item) =>
  t.correct == null
    ? "bg-muted text-fg-soft"
    : t.correct
      ? "bg-brand/10 text-brand-text"
      : "bg-danger/10 text-danger";
const status = (t: Item) =>
  t.correct == null ? (t.answered ? "Нет оценки" : "Нет ответа") : t.correct ? "Верно" : "Не зачтено";
const result = (t: Item) => (t.correct === null ? "—" : t.correct ? "Верно" : "Ошибка");
const order = (r: Row) => unique(r.visits.map((v) => v[0]));
function cell(t: Item, r: Row, m: number, returns?: number | null) {
  const pos = order(r).indexOf(t.id);
  return [
    time(t.duration),
    result(t),
    pos >= 0 ? pos + 1 : "—",
    tools(t).join(", ") || "—",
    method(t) || "—",
    returns ?? "—",
    t.changes ?? "—",
    t.visual?.frames ?? "—",
  ][m];
}
function MatrixHeaders({
  columns,
  current,
  choose,
}: {
  columns: Item[];
  current: Item;
  choose: (id: string) => void;
}) {
  const [cursor, move] = useState("");
  const anchor =
    columns.find((t) => key(t) === cursor) ?? columns.find((t) => key(t) === key(current)) ?? columns[0];
  return columns.map((t) => (
    <th key={key(t)}>
      <button
        className={
          "max-w-32 truncate rounded px-2 py-1 " +
          (key(t) === key(current) ? "bg-brand-text text-on-brand" : "hover:bg-muted")
        }
        title={t.title}
        aria-pressed={key(t) === key(current)}
        tabIndex={t === anchor ? 0 : -1}
        onFocus={() => move(key(t))}
        onKeyDown={navigateMatrix}
        onClick={() => choose(key(t))}
      >
        {title(t)}
      </button>
    </th>
  ));
}

// Один переход Tab на строку даже при 27 заданиях. Стрелки не меняют выбранное решение.
function TaskCells({
  row,
  columns,
  selected,
  mode,
  counts,
  choose,
}: {
  row: Row;
  columns: Item[];
  selected?: Item;
  mode: number;
  counts: Map<Item, number | null>;
  choose: (row: Row, task: Item) => void;
}) {
  const [cursor, move] = useState("");
  const cells = columns.map((col) => row.tasks.filter((t) => key(t) === key(col)));
  const anchor = row.tasks.find((t) => t.id === cursor) ?? cells.find((list) => list.length)?.[0];
  return cells.map((items, index) => (
    <td key={key(columns[index])}>
      {items.map((t) => {
        const value = cell(t, row, mode, counts.get(t));
        const description = [
          row.name,
          day(row.at),
          title(t),
          t.title,
          status(t),
          modes[mode] + " · " + value,
        ].join(" · ");
        return (
          <button
            key={t.id}
            title={description}
            aria-label={description}
            aria-pressed={selected === t}
            tabIndex={t === anchor ? 0 : -1}
            onFocus={() => move(t.id)}
            onKeyDown={navigateMatrix}
            className={
              "block min-h-6 w-full min-w-12 max-w-48 truncate rounded px-1.5 font-medium hover:ring-1 hover:ring-brand " +
              tone(t) +
              (selected === t ? " ring-2 ring-brand" : "")
            }
            onClick={() => choose(row, t)}
          >
            {value}
          </button>
        );
      })}
    </td>
  ));
}

function Filter({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: string[];
  change: (v: string) => void;
}) {
  return (
    <select className={field} value={value} aria-label={label} onChange={(e) => change(e.target.value)}>
      {options.map((v, i) => (
        <option key={v} value={v}>
          {i === 0 && !v ? label : v}
        </option>
      ))}
    </select>
  );
}
export function StudentDirectory({ groupId, examId }: { groupId: string; examId: string }) {
  const members = useLoad(() => classroom.group(groupId));
  const [selected, set] = useState("");
  if (!members.data || members.error) return <p>{members.error || "Загружаем учеников…"}</p>;
  const people = members.data.members;
  const person = people.find((m) => m.student_id === selected) ?? people[0];
  if (!person) return <p className={box + " p-4"}>В классе пока нет учеников.</p>;
  return (
    <HistoryView
      key={person.student_id}
      groupId={groupId}
      examId={examId}
      examsOnly
      staff
      name={person.full_name}
      student={person.student_id}
      picker={
        <label className="flex items-center gap-2">
          Ученик
          <select
            className={field}
            aria-label="Ученик"
            value={person.student_id}
            onChange={(e) => set(e.target.value)}
          >
            {people.map((p) => (
              <option key={p.student_id} value={p.student_id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
      }
    />
  );
}
export function Solutions({ examsOnly = false }: { examsOnly?: boolean }) {
  const { user, activeRole } = useAuth();
  if (!user) return null;
  return (
    <Directory
      examsOnly={examsOnly}
      key={user.id + activeRole}
      staff={activeRole !== "student" && user.roles.includes("teacher")}
    />
  );
}
function Directory({ staff, examsOnly }: { staff: boolean; examsOnly: boolean }) {
  const { data, error } = useLoad(() => api<{ id: string; name: string }[]>(root + "?staff=" + staff));
  const [selected, set] = useState("");
  const link = !examsOnly && (
    <Link className={button} href={staff ? "/dashboard/exams?view=class" : "/dashboard/exams"}>
      ЕГЭ и ОГЭ ↗
    </Link>
  );
  if (error || !data?.length)
    return (
      <p className="flex flex-wrap items-center gap-3 p-5 text-sm">
        {link}
        {error || (data ? "Нет завершённых работ для анализа" : "Загружаем работы…")}
      </p>
    );
  const person = data.find((x) => x.id === selected) ?? data[0];
  return (
    <HistoryView
      examsOnly={examsOnly}
      key={person.id}
      staff={staff}
      student={person.id}
      name={person.name}
      picker={
        staff && (
          <>
            {" "}
            {link}
            <select
              aria-label="Ученик"
              className={field}
              value={person.id}
              onChange={(e) => set(e.target.value)}
            >
              {data.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </>
        )
      }
    />
  );
}
type Props = {
  examId?: string;
  groupId?: string;
  staff: boolean;
  student: string;
  name: string;
  picker?: ReactNode;
  demo?: Row[];
  initialExam?: string;
  examsOnly?: boolean;
  startForecast?: boolean;
  onSaved?: () => Promise<void>;
};
export function HistoryView(props: Props) {
  const { student, staff, demo, picker, name } = props;
  const { data, error, reload } = useLoad(async () =>
    demo ? { rows: demo, incomplete: false } : api<Result>(root + "/" + student + "?staff=" + staff),
  );
  const [filter, set] = useState(props.initialExam ?? "");
  if (!data || error) return <p>{error || "Загружаем историю…"}</p>;
  const groups = unique(
    data.rows.flatMap((r) =>
      r.tasks.filter((t) => !props.examsOnly || ["ege", "oge"].includes(t.exam)).map(group),
    ),
  );
  const active = props.examId
    ? groups.find((k) => k.endsWith("|" + props.examId))
    : groups.includes(filter)
      ? filter
      : groups[0];
  return (
    <main className="mx-auto max-w-[1500px] [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-brand-text [&_:focus-visible]:outline-offset-1 space-y-3 pb-6 text-xs tabular-nums text-fg">
      <header className="flex flex-wrap items-center gap-3">
        {!props.examsOnly && (
          <>
            <span className="rounded-xl bg-brand/10 p-2 text-brand-text">
              <ChartNoAxesCombined size={22} />
            </span>
            <div className="mr-auto">
              <h1 className="text-xl font-semibold">Аналитика решений</h1>
              <p className="text-fg-soft">
                {name} · {demo ? "Демонстрационные данные" : staff ? "Назначенные вами работы" : "Мои работы"}
              </p>
            </div>
          </>
        )}
        {picker}
        {props.examId && (
          <span className="text-fg-soft">Все работы ученика, которые вы назначили по этому экзамену</span>
        )}
        {!props.examId && (
          <select
            aria-label="Экзамен и предмет"
            value={active}
            onChange={(e) => set(e.target.value)}
            className={field}
          >
            {groups.map((g) => {
              const [kind, subject] = g.split("|");
              return (
                <option value={g} key={g}>
                  {exams[kind]} · {subject}
                </option>
              );
            })}
          </select>
        )}
      </header>
      {data.incomplete && (
        <p role="alert">
          Данные распознавания временно недоступны.{" "}
          <button className={button} onClick={reload}>
            Обновить
          </button>
        </p>
      )}
      {active ? (
        <Matrix
          key={active}
          {...props}
          refresh={reload}
          rows={data.rows
            .map((r) => ({ ...r, tasks: r.tasks.filter((t) => group(t) === active) }))
            .filter((r) => r.tasks.length)}
        />
      ) : (
        <p>Нет доступных решений</p>
      )}
    </main>
  );
}
const years = (r: Row) => {
  const d = new Date(Date.parse(r.at) + 10800000);
  const y = d.getUTCFullYear() - (d.getUTCMonth() < 8 ? 1 : 0);
  return y + "/" + (y + 1);
};
const kinds: Record<string, string> = {
  homework: "Домашняя работа",
  test: "Тест",
  live: "На уроке",
  self: "Самостоятельная работа",
};

function Matrix({
  rows,
  staff,
  demo,
  student,
  refresh,
  onSaved,
  startForecast,
  examId,
  groupId,
}: Props & { rows: Row[]; refresh: () => Promise<void> }) {
  const [profile, showProfile] = useState<boolean | "subtypes">(true),
    [mode, setMode] = useState(0),
    [first, onlyFirst] = useState(false),
    [period, setPeriod] = useState(3),
    [tool, setTool] = useState(""),
    [kind, setKind] = useState(""),
    [year, setYear] = useState(""),
    [sel, select] = useState(""),
    [focus, setFocus] = useState(demo ? "9" : ""),
    [compare, setCompare] = useState<string[]>([]),
    [edits, setEdits] = useState<Record<string, string>>({});
  const toolOptions = useMemo(() => ["", ...unique(rows.flatMap((r) => r.tasks.flatMap(tools)))], [rows]);
  const shown = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            (!first || r.number === 1) && (!kind || kinds[r.kind] === kind) && (!year || years(r) === year),
        )
        .map((r) => ({
          ...r,
          tasks: r.tasks
            .filter((t) => !tool || tools(t).includes(tool))
            .map((t) => ({
              ...t,
              duration: r.truncated || !t.duration ? null : t.duration,
              correction: edits[r.id + t.id] ?? t.correction,
            })),
        }))
        .filter((r) => r.tasks.length),
    [rows, first, kind, year, tool, edits],
  );
  const tasks = useMemo(() => shown.flatMap((r) => r.tasks), [shown]);
  const columns = Array.from(new Map(tasks.map((t) => [key(t), t])).values()).sort(
    (a, b) => (a.number ?? a.pos) - (b.number ?? b.pos),
  );
  const current = columns.find((t) => key(t) === focus) ?? columns[0];
  const series = shown.flatMap((r) =>
    r.tasks.filter((t) => current && key(t) === key(current)).map((t) => ({ r, t })),
  );
  const selected = series.find((x) => x.r.id + x.t.id === sel) ?? series.at(-1);
  function choose(r: Row, t: Item) {
    setFocus(key(t));
    select(r.id + t.id);
  }
  const times = series.map((x) => x.t.duration),
    max = Math.max(1, ...times.map((x) => x ?? 0));
  const total = tasks.reduce((n, t) => n + (t.duration ?? 0), 0);
  const matrix = usePage(shown, "Матрица", 25, selected ? shown.indexOf(selected.r) : shown.length - 1);
  const history = usePage(series, "История решений", 25, selected ? series.indexOf(selected) : 0);
  const visibleColumns =
    columns.length > 54
      ? Array.from(
          new Map(matrix.visible.flatMap((r) => r.tasks.map((t) => [key(t), t] as const))).values(),
        ).sort((a, b) => (a.number ?? a.pos) - (b.number ?? b.pos))
      : columns;
  const matrixEntries = useMemo(() => (profile ? [] : buildSeries(shown).entries), [profile, shown]);
  const returnCounts = new Map(matrixEntries.map((e) => [e.task, e.returns]));
  const pairs = shown.filter((r) => compare.includes(r.id));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          id="profile-toggle"
          aria-pressed={profile === true}
          className={profile === true ? picked : button}
          onClick={() => showProfile(true)}
        >
          Профиль
        </button>
        <button
          aria-pressed={!profile}
          className={!profile ? picked : button}
          onClick={() => showProfile(false)}
        >
          Матрица вариантов
        </button>
        {examId && groupId && (
          <button
            className={profile === "subtypes" ? picked : button}
            aria-pressed={profile === "subtypes"}
            onClick={() => showProfile("subtypes")}
          >
            Подтипы
          </button>
        )}
        <Filter
          label="Все учебные годы"
          options={["", ...unique(rows.map(years))]}
          value={year}
          change={setYear}
        />
        <Filter
          label="Все виды работ"
          options={["", ...unique(rows.map((r) => kinds[r.kind] ?? ""))]}
          value={kind}
          change={setKind}
        />
        <Filter label="Все инструменты" options={toolOptions} value={tool} change={setTool} />
        <label className="inline-flex items-center gap-1.5">
          <input
            type="checkbox"
            className="accent-brand-fill"
            checked={first}
            onChange={(e) => onlyFirst(e.target.checked)}
          />
          Только первые попытки
        </label>
        <button
          className="ml-auto text-brand-text"
          onClick={() => {
            onlyFirst(false);
            setPeriod(3);
            setTool("");
            setYear("");
            setKind("");
            setCompare([]);
          }}
        >
          Сбросить фильтры
        </button>
      </div>
      {!tasks.length ? (
        <p>Нет решений по этим условиям.</p>
      ) : profile === "subtypes" && groupId && examId ? (
        <SubtypeTable
          personal
          groupId={groupId}
          examId={examId}
          facts={shown.flatMap((r) =>
            r.tasks.flatMap((t) =>
              t.number
                ? [
                    {
                      number: t.number,
                      subtype: t.subtype,
                      student,
                      work: r.assignment,
                      at: r.at,
                      correct: t.correct,
                      answered: t.answered,
                      ms: t.duration,
                    },
                  ]
                : [],
            ),
          )}
        />
      ) : profile ? (
        <Profile
          startForecast={startForecast}
          rows={shown}
          size={period}
          setWindow={setPeriod}
          staff={staff}
          focus={focus}
          select={setFocus}
          open={(r, t) => {
            choose(r, t);
            showProfile(false);
            focusPanel("solution-card");
          }}
        />
      ) : (
        <>
          <section
            className={box + " grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x"}
          >
            {[
              [Layers3, "Работы", shown.length],
              [FileText, "Задания", tasks.length],
              [Check, "Верно из оценённых", rate(tasks)],
              [Timer, "Медиана задания", time(median(tasks.map((t) => t.duration)))],
              [Route, "Возвраты", summary(matrixEntries).returns ?? "—"],
              [Monitor, "Инструменты", unique(tasks.flatMap(tools)).length || "—"],
            ].map(([Icon, label, value]) => {
              const Glyph = Icon as typeof Timer;
              return (
                <div className="px-4 py-3" key={String(label)}>
                  <p className="flex items-center gap-1.5 text-fg-soft">
                    <Glyph size={14} />
                    {String(label)}
                  </p>
                  <strong className="mt-1 block text-xl">{String(value)}</strong>
                </div>
              );
            })}
          </section>
          <section className={box + " overflow-hidden"}>
            <header className="flex flex-wrap items-center gap-2 border-b border-line p-3">
              <h2 className="mr-auto text-sm font-semibold">Матрица вариантов</h2>
              {matrix.controls}
              <button className="text-brand-text" onClick={() => focusPanel("solution-card")}>
                К решению ↓
              </button>
              <div className="flex flex-wrap gap-1">
                {modes.map((m, i) => (
                  <button
                    key={m}
                    aria-pressed={mode === i}
                    className={mode === i ? picked : "rounded-lg px-2 py-1 text-fg-soft hover:bg-muted"}
                    onClick={() => setMode(i)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </header>
            <div
              key={matrix.page}
              className="max-h-[420px] overflow-auto scroll-pt-10 scroll-pl-32 sm:scroll-pl-64"
            >
              <table
                aria-label="Матрица вариантов. Стрелки для перемещения, Enter для выбора решения"
                className="w-full border-separate border-spacing-1 text-center text-[11px]"
              >
                <thead className="sticky top-0 z-10 bg-surface">
                  <tr>
                    <th className="sticky left-0 bg-surface px-2 text-left">Работа · дата</th>
                    <MatrixHeaders
                      columns={visibleColumns}
                      current={current}
                      choose={(id) => {
                        setFocus(id);
                        select("");
                      }}
                    />
                    <th>Верно</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.visible.map((r) => (
                    <tr key={r.id}>
                      <td className="sticky left-0 z-[1] w-28 min-w-28 bg-surface px-1 text-left sm:w-56 sm:min-w-56 sm:px-2">
                        <label className="grid cursor-pointer grid-cols-[auto_1fr] items-center gap-x-1 sm:grid-cols-[auto_1fr_auto]">
                          <input
                            type="checkbox"
                            className="row-span-2 accent-brand sm:row-auto"
                            aria-label={"Сравнить · " + r.name + " · " + day(r.at) + " · попытка " + r.number}
                            checked={compare.includes(r.id)}
                            onChange={() =>
                              setCompare(
                                compare.includes(r.id)
                                  ? compare.filter((x) => x !== r.id)
                                  : [...compare.slice(-1), r.id],
                              )
                            }
                          />
                          <span className="max-w-20 truncate font-medium sm:max-w-28" title={r.name}>
                            {r.name}
                            {r.variant ? " · В" + r.variant : ""}
                            {r.number > 1 ? " · " + r.number : ""}
                          </span>
                          <span className="text-fg-soft">{day(r.at)}</span>
                        </label>
                      </td>
                      <TaskCells
                        row={r}
                        columns={visibleColumns}
                        selected={selected?.t}
                        mode={mode}
                        counts={returnCounts}
                        choose={choose}
                      />
                      <td className="px-2 font-semibold">{rate(r.tasks)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-2 text-[11px] text-fg-soft">
              <span className="text-brand-text">● Верно</span>
              <span className="text-danger">● Не зачтено</span>
              <span>● Нет оценки</span>
              <span>— Нет измерения</span>
              <span className="hidden sm:inline">Стрелки · переход, Enter · выбор</span>
              <span className="ml-auto">Отметьте две работы для сравнения · {pairs.length}/2</span>
            </footer>
          </section>
          {pairs.length === 2 && <Comparison rows={pairs} />}
          {selected && (
            <div
              id="solution-detail"
              className="grid scroll-mt-20 items-start gap-3 lg:grid-cols-[1.12fr_1fr]"
            >
              <section className={box + " min-w-0 p-4"}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">{title(current)} · История решений</h2>
                  {history.controls}
                  <span className="text-fg-soft">
                    Медиана {time(median(times))} · верно {rate(series.map((x) => x.t))}
                  </span>
                </div>
                <div
                  key={"chart-" + history.page}
                  className="my-3 flex h-32 items-end gap-2 overflow-auto border-b border-line"
                >
                  {history.visible.map(({ r, t }) => (
                    <button
                      key={r.id + t.id}
                      aria-pressed={selected.t === t}
                      aria-label={[r.name, day(r.at), title(t), status(t), time(t.duration)].join(" · ")}
                      title={r.name + " · " + status(t)}
                      onClick={() => choose(r, t)}
                      className="flex h-full min-w-10 flex-1 flex-col items-center justify-end gap-1 text-[10px]"
                    >
                      <b>{time(t.duration)}</b>
                      <span
                        style={{
                          height: (t.duration == null ? 1 : Math.max(2, (t.duration / max) * 85)) + "px",
                        }}
                        className={
                          "w-full max-w-10 rounded-t " +
                          (t.correct == null ? "bg-muted" : t.correct ? "bg-brand" : "bg-danger/70") +
                          (selected.t === t ? " ring-2 ring-brand ring-offset-1 ring-offset-surface" : "")
                        }
                      />
                      <span>{day(r.at).slice(0, 5)}</span>
                    </button>
                  ))}
                </div>
                <p className="mb-2 text-[11px] text-fg-soft">
                  Время на открытом задании · нажмите на столбец для просмотра решения
                </p>
                <Trend items={series.map((x) => x.t)} />
                <div key={"list-" + history.page} className="max-h-60 overflow-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-surface text-fg-soft">
                      <tr>
                        {["Дата", "Время", "Программы", "Способ", "Итог"].map((h) => (
                          <th className="px-1 py-1.5 font-medium" key={h}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[...history.visible].reverse().map(({ r, t }) => (
                        <tr
                          key={r.id + t.id}
                          className={"cursor-pointer hover:bg-muted " + (selected.t === t ? "bg-muted" : "")}
                          onClick={() => choose(r, t)}
                        >
                          <td className="p-1.5">
                            <button
                              aria-pressed={selected.t === t}
                              aria-label={[day(r.at), r.name, title(t), status(t)].join(" · ")}
                            >
                              {day(r.at)}
                            </button>
                          </td>
                          <td>{time(t.duration)}</td>
                          <td>{tools(t).join(", ") || "—"}</td>
                          <td>{method(t) || "—"}</td>
                          <td>
                            <span className={"rounded px-1 " + tone(t)}>{result(t)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <Detail
                key={selected.r.id + selected.t.id}
                {...selected}
                staff={staff}
                demo={!!demo}
                save={async (v) => {
                  if (!demo) {
                    await api(root + "/" + student + "/" + selected.r.id + "/" + selected.t.id, {
                      method: "PUT",
                      body: { method: v },
                    });
                    await refresh();
                    await onSaved?.();
                  }
                  setEdits({ ...edits, [selected.r.id + selected.t.id]: v });
                }}
              />
            </div>
          )}
          <Skills items={tasks} />
          <p className="text-[11px] text-fg-soft">
            Учтено {time(total)} мин:с · замеры есть для {tasks.filter((t) => t.duration != null).length} из{" "}
            {tasks.length} заданий. Паузы и пропуски связи могут влиять на оценку времени. Отсутствие
            наблюдений не означает отсутствие решения.
          </p>
        </>
      )}
    </>
  );
}
function Comparison({ rows }: { rows: Row[] }) {
  return (
    <section className={box + " grid gap-3 p-3 sm:grid-cols-2"}>
      {rows.map((r) => (
        <div key={r.id}>
          <h3 className="font-semibold">
            {r.name} · {day(r.at)}
          </h3>
          <p className="mt-1">
            Верно {rate(r.tasks)} · медиана {time(median(r.tasks.map((t) => t.duration)))} · {r.tasks.length}{" "}
            зад.
          </p>
          <p className="mt-1 text-fg-soft">
            {unique(r.tasks.flatMap(tools)).join(" · ") || "Нет данных о программах"}
          </p>
          <p className="mt-1 break-words">
            {unique(r.tasks.map(method)).join(" · ") || "Способ решения не установлен"}
          </p>
        </div>
      ))}
    </section>
  );
}
export function Detail({
  r,
  t,
  staff,
  demo,
  save,
  embedded = false,
}: {
  embedded?: boolean;
  r: Row;
  t: Item;
  staff: boolean;
  demo: boolean;
  save: (v: string) => Promise<void>;
}) {
  const [edit, setEdit] = useState(false),
    [v, set] = useState(t.correction || ""),
    [err, fail] = useState(""),
    [busy, start] = useState(false),
    [archive, show] = useState(false);
  const [image, view] = useState("");
  const visits = r.visits.filter(([id]) => r.tasks.some((x) => x.id === id));
  return (
    <section
      id="solution-card"
      aria-labelledby="solution-heading"
      tabIndex={-1}
      className={box + " scroll-mt-20 min-w-0 space-y-3 p-4"}
    >
      {!embedded && (
        <button className="text-brand-text" onClick={() => focusPanel("profile-toggle")}>
          ↑ К выбору раздела
        </button>
      )}
      <header className="flex flex-wrap items-center gap-2">
        <h2 id="solution-heading" className="mr-auto text-sm font-semibold">
          {r.name} · {title(t)} · {day(r.at)}
        </h2>
        <span className={"rounded-md px-2 py-1 " + tone(t)}>{status(t)}</span>
      </header>
      <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted/60 p-3 sm:grid-cols-4">
        {[
          ["Время", time(t.duration)],
          ["Входов", t.intervals.length || "—"],
          ["Первый вход", time(t.intervals[0]?.[0])],
          ["Изменений", t.changes ?? "—"],
          ["Сохранений", t.saves ?? "—"],
          ["Первое сохр.", time(t.first)],
          ["Последнее", time(t.last)],
          ["Читаемо", t.visual?.frames != null ? t.visual.readable + " / " + t.visual.frames : "—"],
        ].map(([l, x]) => (
          <div key={l}>
            <p className="mb-1 text-[10px] text-fg-soft">{l}</p>
            <b>{x}</b>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mb-1.5 font-semibold">Маршрут по заданиям {r.truncated ? "· неполный" : ""}</h3>
        <div className="flex max-h-24 flex-wrap gap-1 overflow-auto">
          {visits.length
            ? visits.map(([id, a, b], i) => {
                const task = r.tasks.find((x) => x.id === id)!;
                return (
                  <span
                    key={i}
                    title={time(a) + " – " + time(b)}
                    className={
                      "rounded px-1.5 py-1 text-[11px] " +
                      (id === t.id ? "bg-brand-text text-on-brand" : "bg-muted")
                    }
                  >
                    {task.number ?? task.pos}
                  </span>
                );
              })
            : "Нет истории переходов"}
        </div>
      </div>
      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex items-center gap-2">
          <h3 className="mr-auto font-semibold">Способ решения</h3>
          {staff && (
            <button className="text-brand-text" onClick={() => setEdit(!edit)}>
              {edit ? "Отмена" : "Уточнить способ"}
            </button>
          )}
        </div>
        {edit && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              start(true);
              fail("");
              try {
                await save(v.trim());
                setEdit(false);
              } catch (e) {
                fail(errorText(e));
              } finally {
                start(false);
              }
            }}
          >
            <input
              className={field + " flex-1"}
              maxLength={160}
              value={v}
              aria-label="Способ решения"
              placeholder="Способ решения"
              onChange={(e) => set(e.target.value)}
            />
            <button disabled={busy} className={picked}>
              {v.trim() ? "Сохранить" : "Снять уточнение"}
            </button>
            {err && <p role="alert">{err}</p>}
          </form>
        )}
        {t.correction && <p className="break-words font-medium text-brand-text">Педагог · {t.correction}</p>}
        {t.visual?.observations.length ? (
          t.visual.observations.map((o, i) => (
            <div key={i} className="text-fg-soft">
              <span>
                {time(o.at)} · {o.tool} · {methods[o.method] || "Способ не определён"}
              </span>
              {staff && o.frame && o.order && (
                <button
                  className="ml-2 text-brand-text underline"
                  onClick={() => view(image === o.frame ? "" : o.frame!)}
                >
                  {image === o.frame ? "Закрыть кадр" : "Показать кадр"}
                </button>
              )}
              {staff && o.frame && o.frame === image && (
                <div className="my-2 aspect-video">
                  <Shot
                    key={image}
                    load={() =>
                      apiFile(
                        "/api/proctoring/orders/" + o.order + "/attempts/" + r.id + "/frames/" + o.frame,
                        { method: "GET" },
                      )
                    }
                  />
                </div>
              )}
              {o.snippet && (
                <pre className="mt-1 overflow-auto rounded-md bg-muted p-2 text-fg">{o.snippet}</pre>
              )}
            </div>
          ))
        ) : (
          <p className="text-fg-soft">Нет наблюдений с экрана</p>
        )}
        {t.visual && (
          <p className="text-[11px] text-fg-soft">
            {t.visual.archived
              ? "Архив наблюдений · сроки хранения кадров и фрагментов истекли."
              : "Наблюдения ИИ · возможны ошибки чтения."}{" "}
            Время от начала работы.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button className={button} onClick={() => show(!archive)}>
          {archive ? "Скрыть ответ" : "Ответ и файлы · " + t.files}
        </button>
        {!demo && (
          <a href={"/dashboard/attempts/" + r.id} className="inline-flex items-center gap-1 text-brand-text">
            Открыть работу <ArrowUpRight size={13} />
          </a>
        )}
      </div>
      {archive && (demo ? <p>Учебный пример · ответ 142</p> : <Archive r={r} t={t} />)}
    </section>
  );
}
function Archive({ r, t }: { r: Row; t: Item }) {
  const { data, error } = useLoad(async () =>
    (await assessment.attempt(r.id)).tasks.find((x) => x.task.id === t.id),
  );
  if (!data) return <p>{error || (data === undefined ? "Ответ недоступен" : "Загружаем ответ…")}</p>;
  const a = data.answer;
  return (
    <div className="space-y-2">
      <h3 className="font-medium">{data.task.title}</h3>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3">
        {a?.code ||
          a?.text ||
          data.task.options
            .filter((o) => a?.option_ids?.includes(o.id))
            .map((o) => o.text)
            .join(", ") ||
          "Нет текстового ответа"}
      </pre>
      {data.files.map((f) => (
        <AttachmentView att={f} key={f.id} />
      ))}
    </div>
  );
}

function Trend({ items }: { items: Item[] }) {
  const measured = items.filter((t) => t.duration != null);
  const n = Math.min(5, Math.floor(measured.length / 2));
  if (n < 2)
    return (
      <p className="text-[11px] text-fg-soft">Для сравнения темпа нужно четыре замера одного типа задания.</p>
    );
  const first = measured.slice(0, n),
    last = measured.slice(-n);
  const a = median(first.map((t) => t.duration))!,
    b = median(last.map((t) => t.duration))!;
  return (
    <div className="my-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[11px]">
      <span>
        Первые {n} · <b>{time(a)}</b> · верно {rate(first)}
      </span>
      <span>→</span>
      <span>
        Последние {n} · <b>{time(b)}</b> · верно {rate(last)}
      </span>
      {a > 0 && (
        <b className="ml-auto">
          Время {b > a ? "+" : ""}
          {Math.round(((b - a) * 100) / a)}%
        </b>
      )}
    </div>
  );
}
function Skills({ items }: { items: Item[] }) {
  const [toolsOnly, showTools] = useState(true);
  const names = (t: Item) =>
    toolsOnly
      ? tools(t)
      : t.correction
        ? [t.correction]
        : unique((t.visual?.observations ?? []).map((o) => methods[o.method]));
  const buckets = new Map<string, Item[]>();
  for (const item of items)
    for (const name of names(item)) {
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name)!.push(item);
    }
  const groups = [...buckets]
    .map(([name, subset]) => ({ name, subset }))
    .sort((a, b) => b.subset.length - a.subset.length);
  return (
    <section className={box + " p-4"}>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">Практика по выбранным работам</h2>
        <button className={toolsOnly ? picked : button} onClick={() => showTools(true)}>
          Программы
        </button>
        <button className={toolsOnly ? button : picked} onClick={() => showTools(false)}>
          Способы решения
        </button>
      </header>
      <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
        {groups.map(({ name, subset }) => (
          <div key={name}>
            <div className="mb-1.5 flex flex-wrap gap-2 text-[11px]">
              <b className="mr-auto break-all">{name}</b>
              <span>{subset.length} зад.</span>
              <span>Верно {rate(subset)}</span>
              <span>Медиана {time(median(subset.map((t) => t.duration)))}</span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-brand"
                style={{ width: (100 * subset.length) / items.length + "%" }}
              />
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-fg-soft">
        {groups.length
          ? "В задании может быть несколько инструментов или способов. Показано время на задание, а не длительность работы в программе."
          : "Нет данных по выбранным работам."}
      </p>
    </section>
  );
}
