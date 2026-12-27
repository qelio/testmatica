"use client";
import Link from "next/link";
import { SubtypeTable } from "./subtype-table";
import { examUrl } from "./exam-links";
import { useState, useMemo, useRef, useEffect, type ReactNode } from "react";
import {
  UsersRound,
  ChartNoAxesCombined,
  CheckCheck,
  Clock3,
  Monitor,
  Layers3,
  ArrowUpRight,
  RotateCcw,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLoad } from "@/lib/hooks";
import { ClassForecast } from "./forecast-panel";
import { examOf } from "./forecast";
import { HistoryView, Detail } from "./history";
import { box, button, field, picked, time, day, methods, type Result, type Row } from "./types";
import {
  summarize,
  exams,
  rank,
  type Classroom,
  type Overview,
  type Person,
  type Stats,
  type Entry,
  type Filters,
} from "./class-data";
import { navigateMatrix, focusPanel } from "./matrix-navigation";
import { usePage } from "./paging";

const root = "/api/analytics/classes";
type Demo = Record<string, { name: string; data: Classroom; history: Record<string, Row[]> }>;
type Pupil = Overview["students"][number];
const pct = (n: number | null) => (n == null ? "—" : Math.round(n) + "%");
const delta = (n: number | null) => (n == null ? "—" : (Math.round(n) > 0 ? "+" : "") + Math.round(n));
const tone = (n: number | null) =>
  n == null
    ? "bg-muted text-fg-soft"
    : n >= 80
      ? "bg-brand/20 text-brand-strong"
      : n >= 60
        ? "bg-sun/20 text-fg"
        : "bg-danger/10 text-fg";
const trend = (v: number | null) =>
  v == null || Math.round(v) === 0 ? "text-fg-soft" : v > 0 ? "text-brand-text" : "text-danger";
const modes = ["Верно", "Динамика", "Время", "Порядок", "Возвраты", "Программы", "Пропуски"];
const tabs = ["Карта класса", "По заданиям", "По работам", "Сравнение"];
const technique = (e: Entry) =>
  e.correction ? [e.correction] : (e.methods ?? []).map((x) => methods[x]).filter(Boolean);
function value(s: Stats, m: number) {
  return [
    pct(s.rate),
    delta(s.delta),
    time(s.typical),
    s.position ?? "—",
    s.returns ?? "—",
    s.tools[0]?.[0] ?? "—",
    s.skipped,
  ][m];
}
function Switch({ items, active, set }: { items: string[]; active: number; set: (n: number) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((v, i) => (
        <button
          key={v}
          aria-pressed={i === active}
          onClick={() => set(i)}
          className={active === i ? picked : "rounded-lg px-2 py-1 text-fg-soft hover:bg-muted"}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
export function ClassDirectory() {
  const { user, activeRole } = useAuth();
  if (!user) return null;
  if (activeRole === "student" || !user.roles.includes("teacher"))
    return <p>Профиль класса доступен педагогу.</p>;
  return <ClassPage key={user.id} />;
}
export function ClassPage({ demo, startForecast }: { demo?: Demo; startForecast?: boolean }) {
  const { data, error, reload } = useLoad(async () =>
    demo ? Object.entries(demo).map(([id, c]) => ({ id, name: c.name })) : api<Person[]>(root),
  );
  const [group, pick] = useState("");
  if (!data || error || !data.length)
    return (
      <p className="p-4 text-sm">
        {error || (!data ? "Загружаем классы…" : "Пока нет групповых назначений.")}{" "}
        {error && (
          <button className={button} onClick={reload}>
            Повторить
          </button>
        )}
      </p>
    );
  const selected = data.find((c) => c.id === group) ?? data[0];
  return (
    <main className="mx-auto max-w-[1600px] space-y-3 pb-6 text-xs text-fg tabular-nums [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-brand-text">
      <header className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-brand/10 p-2 text-brand-text">
          <UsersRound size={23} />
        </span>
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">Профиль класса</h1>
          <p className="text-fg-soft">
            {demo ? "Демонстрационные данные" : "Ваши групповые назначения"} · ЕГЭ и ОГЭ
          </p>
        </div>
        <select
          aria-label="Класс"
          className={field}
          value={selected.id}
          onChange={(e) => pick(e.target.value)}
        >
          {data.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </header>
      <ClassWorkspace
        key={selected.id}
        current={selected}
        groups={data}
        demo={demo}
        startForecast={startForecast}
      />
    </main>
  );
}
type Context = { examId?: string; startForecast?: boolean; current: Person; groups: Person[]; demo?: Demo };
export function ClassWorkspace(props: Context) {
  const { current, demo } = props;
  const { data, error, reload } = useLoad(async () =>
    demo ? demo[current.id].data : api<Classroom>(root + "/" + current.id),
  );
  if (!data || error)
    return (
      <p>
        {error || "Собираем историю класса…"}{" "}
        {error && (
          <button className={button} onClick={reload}>
            Повторить
          </button>
        )}
      </p>
    );
  return <Dashboard {...props} data={data} reload={reload} />;
}
function Dashboard({
  examId,
  startForecast,
  current,
  groups,
  demo,
  data,
  reload,
}: Context & { data: Classroom; reload: () => Promise<void> }) {
  const options = useMemo(() => exams(data), [data]);
  const [examFilter, choose] = useState(""),
    [kind, filter] = useState(""),
    [count, limit] = useState(10),
    [first, only] = useState(true),
    [tab, switchTo] = useState(startForecast ? 4 : 0),
    [number, select] = useState(0),
    [person, pick] = useState(""),
    [detail, show] = useState<{ person: Person; entry?: Entry } | null>(null);
  const active = examId
    ? ([...options.keys()].find((k) => JSON.parse(k)[2] === examId) ?? "")
    : options.has(examFilter)
      ? examFilter
      : [...options.keys()][0];
  const settings = useMemo(() => ({ exam: active, kind, count, first }), [active, kind, count, first]);
  const view = useMemo(() => summarize(data, settings), [data, settings]);
  const { columns, students, summary: s, works, half } = view;
  const exam = examOf(s.items[0]);
  if (!active)
    return (
      <p className={box + " p-4"}>
        По этому экзамену пока нет сданных работ.
        {examId && (
          <Link className="ml-2 font-medium text-brand-text" href={examUrl("practice", current.id, examId)}>
            Создать работу →
          </Link>
        )}
        {data.limited && " Проверены последние 60 назначений."}
      </p>
    );
  const weak = [...columns].filter((c) => c.review).sort((a, b) => b.review - a.review || a.n - b.n);
  const col = columns.find((c) => c.n === number) ?? weak[0] ?? columns[0];
  const pupil =
    students.find((x) => x.id === person) ?? students.find((x) => x.cells.has(col?.n)) ?? students[0];
  const n = col?.n;
  function inspect(id: string, num: number, jump = true) {
    pick(id);
    select(num);
    switchTo(0);
    if (jump && matchMedia("(width < 80rem)").matches) focusPanel("class-inspect");
  }
  const metrics = [
    [UsersRound, "Сдали хотя бы раз", s.people + " / " + students.length, works.length + " работ в выборке"],
    [CheckCheck, "Верно", pct(s.rate), s.right + " из " + s.graded + " оценённых"],
    [
      ChartNoAxesCombined,
      "Динамика",
      s.delta == null ? "—" : delta(s.delta) + " п. п.",
      s.pairs + " пар ученик × тип",
    ],
    [Clock3, "Медиана задания", time(s.typical), s.timed + " замеров"],
    [RotateCcw, "Без ответа", s.skipped, "Без оценки · " + s.pending],
    [Monitor, "Программы", s.tools.length || "—", s.observed + " из " + s.items.length + " решений"],
  ] as const;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {!examId && (
          <select
            className={field}
            aria-label="Экзамен и предмет"
            value={active}
            onChange={(e) => {
              choose(e.target.value);
              if (
                tab === 4 &&
                !examOf(
                  data.rows
                    .flatMap((r) => r.tasks)
                    .find((t) => JSON.stringify([t.exam, t.subject, t.exam_id]) === e.target.value),
                )
              )
                switchTo(0);
              select(0);
            }}
          >
            {[...options].map(([id, label]) => (
              <option value={id} key={id}>
                {label}
              </option>
            ))}
          </select>
        )}
        <select
          className={field}
          aria-label="Вид работы"
          value={kind}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">Все виды работ</option>
          <option value="test">Тесты</option>
          <option value="live">На уроке</option>
          <option value="homework">Домашние работы</option>
        </select>
        <select className={field} aria-label="Период" value={count} onChange={(e) => limit(+e.target.value)}>
          {[4, 6, 10, 20, 0].map((x) => (
            <option key={x} value={x}>
              {x ? "Последние " + x + " раб." : "Все доступные работы"}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="accent-brand"
            checked={first}
            onChange={(e) => only(e.target.checked)}
          />
          Только первые попытки
        </label>
        <button
          className="ml-auto text-brand-text"
          onClick={() => {
            choose("");
            filter("");
            limit(10);
            only(true);
            pick("");
            select(0);
            switchTo(0);
          }}
        >
          Сбросить фильтры
        </button>
      </div>
      {data.limited && <p>Доступны последние 60 групповых назначений.</p>}
      {data.incomplete && (
        <p role="alert">
          Часть данных о программах недоступна.{" "}
          <button className={button} onClick={reload}>
            Повторить
          </button>
        </p>
      )}
      {!col ? (
        <p className={box + " p-5"}>Нет завершённых попыток по выбранным условиям.</p>
      ) : (
        <>
          <section
            className={box + " grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x"}
          >
            {metrics.map(([Icon, label, v, note]) => (
              <div key={label} className="space-y-1 px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-fg-soft">
                  <Icon size={14} />
                  {label}
                </div>
                <div className="text-xl font-semibold">{v}</div>
                <p className="text-[11px] text-fg-soft">{note}</p>
              </div>
            ))}
          </section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Switch
              items={[...tabs, ...(exam ? ["Прогноз"] : []), ...(examId ? ["Подтипы"] : [])]}
              active={tab}
              set={switchTo}
            />
            <span className="text-[11px] text-fg-soft">
              {day(works[0].at)} — {day(works.at(-1)!.at)} ·{" "}
              {half ? "периоды по " + half + " раб." : "нет пары периодов"}
            </span>
          </div>
          {tab === 0 && (
            <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_314px]">
              <Heatmap
                view={view}
                pupil={pupil}
                n={n}
                inspect={inspect}
                open={(person) => show({ person })}
              />
              <aside className="min-w-0 space-y-3">
                <Insight
                  key={pupil.id + "-" + n}
                  pupil={pupil}
                  n={n}
                  column={col.summary}
                  open={(entry) => show({ person: pupil, entry })}
                />
                <section className={box + " space-y-2 p-3"}>
                  <h2 className="font-semibold">Что повторить с классом</h2>
                  {weak.slice(0, 4).map((c) => (
                    <button
                      key={c.n}
                      className="flex w-full items-center gap-2 text-left hover:underline"
                      onClick={() =>
                        inspect(
                          students.find((x) => {
                            const cell = x.cells.get(c.n);
                            return cell && cell.assessedWorks >= 3 && cell.rate! < 60;
                          })!.id,
                          c.n,
                        )
                      }
                    >
                      <b className="w-8">№{c.n}</b>
                      <Bar v={(100 * c.review) / c.eligible} danger />
                      <span className="w-16 shrink-0 text-right">
                        {c.review} из {c.eligible}
                      </span>
                    </button>
                  ))}
                  <p className="text-[11px] text-fg-soft">
                    {!weak.length && "Подходящих типов пока нет. "}Менее 60% верных при оценках в трёх и более
                    работах.
                  </p>
                </section>
              </aside>
            </div>
          )}
          {tab === 1 && (
            <Tasks view={view} select={(num) => inspect(students.find((x) => x.cells.has(num))!.id, num)} />
          )}
          {tab === 2 && (
            <Works
              view={view}
              open={(entry) => show({ person: students.find((x) => x.id === entry.row.student)!, entry })}
            />
          )}
          {examId && tab === (exam ? 5 : 4) && (
            <SubtypeTable
              groupId={current.id}
              examId={examId}
              facts={s.items.map((e) => ({
                number: e.number,
                subtype: e.passport?.subtype,
                student: e.row.student,
                work: e.row.assignment,
                at: e.row.at,
                correct: e.correct,
                answered: e.answered,
                ms: e.ms,
              }))}
            />
          )}
          {tab === 4 && exam && (
            <ClassForecast
              key={active}
              exam={exam}
              view={view}
              open={(entry) => show({ person: students.find((x) => x.id === entry.row.student)!, entry })}
            />
          )}
          {tab === 3 && (
            <Compare current={current} groups={groups} demo={demo} view={view} settings={settings} />
          )}
          <details className={box + " p-3 text-fg-soft"}>
            <summary className="cursor-pointer font-medium">Как читать показатели</summary>
            <div className="mt-2 space-y-1 leading-relaxed">
              <p>
                Состав — получатели выбранных работ. В выборке только назначения, где есть сдача с указанным
                экзаменом. Даты — по выдаче. Пустая ячейка не означает ошибку. Пропуски считаются внутри
                сданных работ.
              </p>
              <p>
                Верно — доля среди оценённых ответов. Динамика в процентных пунктах — среднее изменение для
                совпадающих пар ученик × номер за два последних равных периода. При нечётном числе работ самая
                ранняя остаётся только в итогах. Сложность вариантов может отличаться.
              </p>
              <p>
                Время — медиана положительных замеров. Разброс — медиана абсолютных отклонений при трёх
                замерах. Порядок — медиана позиции первого открытия. Повторные подтверждения того же задания
                после обрыва не считаются возвратами.
              </p>
              <p>
                Программы и способы основаны на доступных наблюдениях. Возможны ошибки распознавания.
                Отсутствие наблюдений не означает, что ученик не использовал программу.
              </p>
            </div>
          </details>
        </>
      )}
      {detail && (
        <Drill
          initialExam={JSON.parse(active).join("|")}
          person={detail.person}
          entry={detail.entry}
          rows={demo?.[current.id].history[detail.person.id]}
          close={() => show(null)}
          reload={reload}
        />
      )}
    </>
  );
}
function Bar({ v, danger = false }: { v: number; danger?: boolean }) {
  return (
    <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
      <span
        className={"block h-full rounded-full " + (danger ? "bg-danger/70" : "bg-brand")}
        style={{ width: v + "%" }}
      />
    </span>
  );
}
function Heatmap({
  view,
  pupil,
  n,
  inspect,
  open,
}: {
  view: Overview;
  pupil: Pupil;
  n: number;
  inspect: (id: string, n: number, jump?: boolean) => void;
  open: (x: Pupil) => void;
}) {
  const [mode, set] = useState(0),
    [sort, order] = useState("name"),
    [q, search] = useState("");
  const list = view.students.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()));
  if (sort !== "name")
    list.sort((a, b) => {
      const score = (x: Pupil) =>
        sort === "rate"
          ? (x.summary.rate ?? 101)
          : sort === "time"
            ? -(x.summary.typical ?? 0)
            : sort === "delta"
              ? (x.summary.delta ?? 101)
              : (x.cells.get(n)?.rate ?? 101);
      return score(a) - score(b);
    });
  const page = usePage(list, "Карта", 35);
  return (
    <section id="class-map" tabIndex={-1} className={box + " min-w-0 overflow-hidden scroll-mt-20"}>
      <header className="flex flex-wrap items-center gap-2 border-b border-line p-2.5">
        <h2 className="mr-auto flex items-center gap-2 font-semibold">
          <Layers3 size={15} />
          Ученики · {list.length}
        </h2>
        {page.controls}
        <input
          aria-label="Найти ученика"
          className={field + " w-36"}
          value={q}
          placeholder="Найти ученика"
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Сортировка"
          className={field}
          value={sort}
          onChange={(e) => order(e.target.value)}
        >
          <option value="name">По фамилии</option>
          <option value="rate">Меньше верных</option>
          <option value="time">Дольше решают</option>
          <option value="delta">По динамике ↑</option>
          <option value="cell">По №{n} ↑</option>
        </select>
      </header>
      <div className="border-b border-line p-1.5">
        <Switch active={mode} items={modes} set={set} />
      </div>
      <div
        key={page.page}
        className="max-h-[min(74vh,760px)] overflow-auto scroll-pl-32 scroll-pt-16 sm:scroll-pl-48"
      >
        <table
          aria-label="Показатели учеников по заданиям"
          className="w-full border-separate border-spacing-0.5 whitespace-nowrap text-center text-[11px]"
        >
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="text-fg-soft">
              <th className="sticky left-0 z-[1] bg-surface px-2 text-left">Ученик</th>
              <th title="Сдано из назначенных">Работы</th>
              <th>Верно</th>
              <th title="Изменение в процентных пунктах">Δ п. п.</th>
              {view.columns.map((c) => (
                <th key={c.n}>
                  <button
                    className={
                      "rounded px-1.5 py-1 " + (n === c.n ? "bg-brand-text text-on-brand" : "hover:bg-muted")
                    }
                    title={"Сортировать по доле верных №" + c.n}
                    onClick={() => {
                      inspect(pupil.id, c.n, false);
                      order("cell");
                    }}
                  >
                    №{c.n}
                  </button>
                </th>
              ))}
            </tr>
            <tr className="bg-muted">
              <th className="sticky left-0 bg-muted px-2 py-1.5 text-left">Класс</th>
              <th>{view.works.length}</th>
              <th>{pct(view.summary.rate)}</th>
              <th className={trend(view.summary.delta)}>{delta(view.summary.delta)}</th>
              {view.columns.map((c) => (
                <th key={c.n} className="px-1">
                  {value(c.summary, mode)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.visible.map((x) => (
              <HeatRow
                key={x.id}
                x={x}
                columns={view.columns}
                n={n}
                active={x.id === pupil.id}
                mode={mode}
                inspect={inspect}
                open={open}
              />
            ))}
          </tbody>
        </table>
        {!list.length && <p className="p-4">По этому запросу учеников нет.</p>}
      </div>
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line p-2.5 text-[11px] text-fg-soft">
        <span>Цвет по доле верных</span>
        {[
          [85, "от 80%"],
          [70, "60–79%"],
          [30, "ниже 60%"],
        ].map(([x, label]) => (
          <span className={tone(+x) + " rounded px-1.5 py-0.5"} key={x}>
            {label}
          </span>
        ))}
        <span>— нет данных</span>
        <span className="ml-auto">Стрелки · переход, Enter · выбор</span>
      </footer>
    </section>
  );
}
function HeatRow({
  x,
  columns,
  n,
  active,
  mode,
  inspect,
  open,
}: {
  x: Pupil;
  columns: Overview["columns"];
  n: number;
  active: boolean;
  mode: number;
  inspect: (id: string, n: number, jump?: boolean) => void;
  open: (x: Pupil) => void;
}) {
  const [cursor, move] = useState(0);
  const anchor = x.cells.has(cursor) ? cursor : columns.find((c) => x.cells.has(c.n))?.n;
  return (
    <tr className={active ? "bg-muted" : "hover:bg-muted"}>
      <td className={"sticky left-0 z-[1] px-1 text-left " + (active ? "bg-muted" : "bg-surface")}>
        <button
          disabled={!x.summary.items.length}
          title={x.name}
          className="flex w-28 items-center gap-1 px-1 py-1 font-medium hover:text-brand-text sm:w-40"
          onClick={() => open(x)}
        >
          <span className="truncate">{x.name}</span>
          {!!x.summary.items.length && <ArrowUpRight size={11} className="shrink-0 text-brand-text" />}
        </button>
      </td>
      <td className="px-1 text-fg-soft">
        {x.summary.works}/{x.assigned}
      </td>
      <td className="px-1 font-semibold">{pct(x.summary.rate)}</td>
      <td className={trend(x.summary.delta) + " px-1"}>{delta(x.summary.delta)}</td>
      {columns.map((c) => {
        const s = x.cells.get(c.n);
        if (!s)
          return (
            <td key={c.n} className="text-fg-soft">
              —
            </td>
          );
        const label = [
          x.name,
          "№" + c.n,
          modes[mode] + " · " + value(s, mode),
          s.right + " из " + s.graded,
          "Медиана " + time(s.typical),
        ].join(" · ");
        return (
          <td key={c.n}>
            <button
              title={label}
              aria-label={label}
              aria-pressed={active && n === c.n}
              tabIndex={anchor === c.n ? 0 : -1}
              onFocus={() => move(c.n)}
              onKeyDown={navigateMatrix}
              onClick={() => inspect(x.id, c.n)}
              className={
                tone(s.rate) +
                " block min-h-6 w-full min-w-10 max-w-28 truncate rounded px-1 font-medium " +
                (active && n === c.n ? "ring-2 ring-brand-text ring-inset" : "hover:ring-1 hover:ring-brand")
              }
            >
              {value(s, mode)}
            </button>
          </td>
        );
      })}
    </tr>
  );
}
function Insight({
  pupil,
  n,
  column,
  open,
}: {
  pupil: Pupil;
  n: number;
  column: Stats;
  open: (e: Entry) => void;
}) {
  const s = pupil.cells.get(n);
  const rows = usePage([...(s?.items ?? [])].reverse(), "Решения", 5);
  return (
    <section id="class-inspect" tabIndex={-1} className={box + " scroll-mt-20 space-y-3 p-3"}>
      <button className="text-brand-text xl:hidden" onClick={() => focusPanel("class-map")}>
        ↑ К карте класса
      </button>
      <h2 className="flex items-center gap-2 font-semibold">
        <span className="rounded-md bg-brand-text px-2 py-1 text-on-brand">№{n}</span>
        {pupil.name}
      </h2>
      {!s ? (
        <p>Нет этого типа в сданных работах.</p>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1.5 text-right text-[11px]">
            <span />
            <span className="text-fg-soft">Ученик</span>
            <span className="text-fg-soft">Класс</span>
            {["Верно", "Динамика, п. п.", "Медиана", "Разброс", "Порядок", "Возвраты", "Без ответа"].map(
              (label, i) => {
                const render = (z: Stats) =>
                  [
                    z.graded ? z.right + "/" + z.graded + " · " + pct(z.rate) : "—",
                    delta(z.delta),
                    time(z.typical),
                    time(z.spread),
                    z.position ?? "—",
                    z.returns ?? "—",
                    z.skipped,
                  ][i];
                return (
                  <div key={label} className="contents">
                    <span className="text-left">{label}</span>
                    <b>{render(s)}</b>
                    <span>{render(column)}</span>
                  </div>
                );
              },
            )}
          </div>
          {s.typical != null && column.typical != null && s.timed >= 3 && column.people > 1 && (
            <p className="text-[11px] text-fg-soft">
              Время относительно медианы класса ·{" "}
              <b className="text-fg">{delta(100 * (s.typical / column.typical - 1))}%</b>
            </p>
          )}
          <p className="border-t border-line pt-2 text-[11px] text-fg-soft">
            {s.assessedWorks < 3
              ? "Для вывода нужны три работы с оценками"
              : s.rate! >= 80
                ? "Устойчивый результат"
                : s.rate! < 60
                  ? "Стоит повторить"
                  : "Результат 60–79%"}{" "}
            · {s.assessedWorks} раб.
          </p>
          <div className="space-y-1.5">
            <h3 className="font-semibold">Программы и способы</h3>
            <p>{s.tools.map(([t, k]) => t + " × " + k).join(", ") || "Программы неизвестны"}</p>
            <p className="text-fg-soft">
              {rank(s.items.flatMap(technique))
                .map(([t, k]) => t + " × " + k)
                .join(", ") || "Способ не определён"}
            </p>
          </div>
          <div className="space-y-1.5 border-t border-line pt-2">
            <h3 className="font-semibold">Решения · {s.items.length}</h3>
            {rows.controls}
            {rows.visible.map((e) => (
              <button
                key={e.row.id + e.id}
                onClick={() => open(e)}
                className="flex w-full items-center gap-2 text-left text-[11px] hover:underline"
                title={e.work.name + " · попытка " + e.row.number}
              >
                <span className="text-fg-soft">{day(e.row.at)}</span>
                <span className="flex-1 truncate">
                  {e.work.name}
                  {e.row.number > 1 ? " · " + e.row.number : ""}
                </span>
                <span>{time(e.ms)}</span>
                <span
                  className={
                    tone(e.correct == null ? null : e.correct ? 100 : 0) + " w-14 rounded py-1 text-center"
                  }
                >
                  {e.correct == null ? (e.answered ? "Не оцен." : "Пропуск") : e.correct ? "Верно" : "Ошибка"}
                </span>
                <ArrowUpRight size={12} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
function Table({ heads, children }: { heads: string[]; children: ReactNode }) {
  return (
    <div className="max-h-[620px] overflow-auto scroll-pt-12">
      <table className="w-full whitespace-nowrap text-right text-xs [&_td]:px-3 [&_td]:py-2 [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_tbody_tr:hover]:bg-muted [&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:bg-surface [&_td:first-child]:text-left [&_td:first-child]:font-semibold">
        <thead className="sticky top-0 z-10 bg-muted text-fg-soft">
          <tr>
            {heads.map((h, i) => (
              <th
                className={"px-3 py-2.5 font-medium " + (!i ? "sticky left-0 bg-muted text-left" : "")}
                key={i}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function Distribution({ title, items, total }: { title: string; items: [string, number][]; total: number }) {
  return (
    <div className={box + " space-y-2 p-3"}>
      <h3 className="font-semibold">
        {title} · {total}
      </h3>
      {items.slice(0, 7).map(([name, k]) => (
        <div key={name} className="flex items-center gap-3 text-[11px]">
          <span title={name} className="w-28 truncate">
            {name}
          </span>
          <Bar v={(100 * k) / total} />
          <span className="w-16 text-right">
            {k} · {pct((100 * k) / total)}
          </span>
        </div>
      ))}
      {!items.length && <p>Нет наблюдений</p>}
    </div>
  );
}
function Tasks({ view, select }: { view: Overview; select: (n: number) => void }) {
  const [n, set] = useState(0);
  const s = view.columns.find((c) => c.n === n)?.summary ?? view.summary;
  const starts = s === view.summary;
  const routes = s.items.filter((e) => (starts ? e.position === 1 : e.position != null));
  return (
    <>
      <section className={box + " overflow-hidden"}>
        <header className="flex flex-wrap items-center justify-between gap-2 p-3">
          <h2 className="font-semibold">Освоение по номерам</h2>
          <span className="text-[11px] text-fg-soft">
            Стабильно ≥80% · повторить &lt;60% · от трёх оценённых работ на ученика
          </span>
        </header>
        <Table
          heads={[
            "Тип",
            "Ученики",
            "Верно",
            "Доля",
            "Δ п. п.",
            "Медиана",
            "Разброс",
            "Порядок",
            "Возвраты",
            "Без ответа",
            "Стабильно",
            "Повторить",
            "Программа",
          ]}
        >
          {view.columns.map(({ n, summary: s, eligible, stable, review }) => (
            <tr key={n}>
              <td>
                <button className="text-brand-text" onClick={() => select(n)}>
                  №{n} ↗
                </button>
              </td>
              <td>{s.people}</td>
              <td>
                {s.right}/{s.graded}
              </td>
              <td>
                <span className={tone(s.rate) + " rounded px-2 py-1"}>{pct(s.rate)}</span>
              </td>
              <td className={trend(s.delta)}>{delta(s.delta)}</td>
              <td>{time(s.typical)}</td>
              <td>{time(s.spread)}</td>
              <td>{s.position ?? "—"}</td>
              <td>{s.returns ?? "—"}</td>
              <td>{s.skipped}</td>
              <td>{eligible ? stable + "/" + eligible : "—"}</td>
              <td>{eligible ? review + "/" + eligible : "—"}</td>
              <td>{s.tools[0]?.[0] ?? "—"}</td>
            </tr>
          ))}
        </Table>
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Стратегия и инструменты</h2>
        <select
          aria-label="Тип для разбора"
          className={field}
          value={s === view.summary ? 0 : n}
          onChange={(e) => set(+e.target.value)}
        >
          <option value={0}>Все задания</option>
          {view.columns.map((c) => (
            <option key={c.n} value={c.n}>
              №{c.n}
            </option>
          ))}
        </select>
        <span className="text-[11px] text-fg-soft">
          Доли среди известных наблюдений · у решения может быть несколько программ
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Distribution title="Программы" items={s.tools} total={s.observed} />
        <Distribution
          title="Способы"
          items={rank(s.items.flatMap(technique))}
          total={s.items.filter((e) => technique(e).length).length}
        />
        <Distribution
          title={starts ? "С чего начинают" : "Позиция в порядке решения"}
          items={rank(routes.map((e) => (starts ? "№" + e.number : e.position + "-е место")))}
          total={routes.length}
        />
      </div>
    </>
  );
}
function Works({ view, open }: { view: Overview; open: (e: Entry) => void }) {
  const [id, pick] = useState("");
  const work = view.byWork.find((w) => w.id === id) ?? view.byWork.at(-1)!;
  const participants = view.students.filter((x) => work.members.includes(x.id));
  return (
    <>
      <section className={box + " overflow-hidden"}>
        <Table
          heads={[
            "Назначение",
            "Выдано",
            "Период",
            "Сдали",
            "Верно",
            "Доля",
            "Медиана",
            "Возвраты",
            "Без ответа",
            "Программы",
          ]}
        >
          {[...view.byWork].reverse().map((w) => (
            <tr key={w.id} className={work.id === w.id ? "bg-muted" : ""}>
              <td>
                <button
                  className={
                    "max-w-40 truncate rounded px-2 py-1 " +
                    (w.id === work.id ? "bg-brand-text text-on-brand" : "text-brand-text")
                  }
                  title={w.name}
                  onClick={() => pick(w.id)}
                >
                  {w.name}
                </button>
              </td>
              <td>{day(w.at)}</td>
              <td>{w.period}</td>
              <td>
                {w.summary.people}/{w.members.length}
              </td>
              <td>
                {w.summary.right}/{w.summary.graded}
              </td>
              <td>{pct(w.summary.rate)}</td>
              <td>{time(w.summary.typical)}</td>
              <td>{w.summary.returns ?? "—"}</td>
              <td>{w.summary.skipped}</td>
              <td>
                {w.summary.observed}/{w.summary.items.length}
              </td>
            </tr>
          ))}
        </Table>
      </section>
      <section className={box + " space-y-3 p-3"}>
        <h2 className="font-semibold">{work.name} · порядок первого открытия заданий</h2>
        <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
          {participants.map((x) => {
            const items = work.summary.items.filter((e) => e.row.student === x.id);
            return (
              <div key={x.id} className="flex flex-wrap items-center gap-1">
                <span className="w-32 truncate text-[11px]" title={x.name}>
                  {x.name}
                </span>
                {!items.length && <span className="text-fg-soft">Нет сдачи в выборке</span>}
                {[...new Set(items.map((e) => e.row.id))].map((a) => (
                  <div key={a} className="flex flex-wrap gap-0.5">
                    {items
                      .filter((e) => e.row.id === a)
                      .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))
                      .map((e) => (
                        <button
                          key={e.id}
                          className={
                            tone(e.correct == null ? null : e.correct ? 100 : 0) +
                            " min-w-6 rounded px-1 py-1 text-[10px]"
                          }
                          title={
                            x.name + " · попытка " + e.row.number + " · №" + e.number + " · " + time(e.ms)
                          }
                          onClick={() => open(e)}
                        >
                          {e.position == null ? "?" : ""}
                          {e.number}
                          {e.returns ? "↩" : ""}
                        </button>
                      ))}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <p className="text-fg-soft">
          ↩ были возвраты · ? порядок неизвестен · цвет показывает результат. Нажмите номер для разбора.
        </p>
      </section>
    </>
  );
}
function Compare({ current, groups, demo, view, settings }: Context & { view: Overview; settings: Filters }) {
  const others = groups.filter((g) => g.id !== current.id);
  const [second, set] = useState(others[0]?.id ?? ""),
    [mode, choose] = useState(others.length ? 0 : 1),
    [left, a] = useState(""),
    [right, b] = useState("");
  const one = view.students.find((x) => x.id === left) ?? view.students[0];
  const two =
    view.students.find((x) => x.id === right && x.id !== one.id) ??
    view.students.find((x) => x.id !== one.id);
  return (
    <section className={box + " overflow-hidden"}>
      <header className="flex flex-wrap items-center gap-3 p-3">
        <Switch active={mode} set={choose} items={["Классы", "Ученики"]} />
        {mode === 0 ? (
          others.length ? (
            <select
              className={field}
              aria-label="Второй класс"
              value={second}
              onChange={(e) => set(e.target.value)}
            >
              {others.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : (
            <span>Нет второго класса с вашими назначениями.</span>
          )
        ) : two ? (
          [one, two].map((x, i) => (
            <select
              key={i}
              className={field}
              aria-label={i ? "Второй ученик" : "Первый ученик"}
              value={x.id}
              onChange={(e) => (i ? b : a)(e.target.value)}
            >
              {view.students
                .filter((s) => !i || s.id !== one.id)
                .map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          ))
        ) : (
          <span>Для сравнения нужны два ученика.</span>
        )}
      </header>
      {mode === 0
        ? second && (
            <Other
              key={second}
              current={current}
              second={others.find((x) => x.id === second)!}
              demo={demo}
              settings={settings}
              view={view}
            />
          )
        : two && <Comparison a={one} b={two} />}
    </section>
  );
}
function Other({
  current,
  second,
  demo,
  settings,
  view,
}: {
  current: Person;
  second: Person;
  demo?: Demo;
  settings: Filters;
  view: Overview;
}) {
  const { data, error } = useLoad(async () =>
    demo ? demo[second.id].data : api<Classroom>(root + "/" + second.id),
  );
  if (error || !data) return <p className="p-3">{error || "Загружаем второй класс…"}</p>;
  const other = summarize(data, settings);
  if (!other.works.length)
    return <p className="p-3">У второго класса нет работ с таким экзаменом и фильтрами.</p>;
  const subject = (x: Person, v: Overview) => ({
    ...x,
    name: x.name + " · " + v.works.length + " раб. · " + day(v.works[0].at) + "–" + day(v.works.at(-1)!.at),
    cells: new Map(v.columns.map((c) => [c.n, c.summary])),
  });
  return (
    <>
      {(data.limited || data.incomplete) && (
        <p className="p-3">У второго класса доступна часть истории или наблюдений.</p>
      )}
      <Comparison a={subject(current, view)} b={subject(second, other)} />
    </>
  );
}
function Comparison({
  a,
  b,
}: {
  a: Person & { cells: Map<number, Stats> };
  b: Person & { cells: Map<number, Stats> };
}) {
  const common = [...a.cells.keys()].filter((n) => b.cells.has(n)).sort((x, y) => x - y);
  return (
    <>
      <p className="px-3 pb-3">
        <b className="text-brand-text">А</b> · {a.name}　 <b>Б</b> · {b.name}
      </p>
      <Table
        heads={[
          "Тип",
          "Оценено А",
          "Оценено Б",
          "Верно А",
          "Верно Б",
          "А − Б, п. п.",
          "Время А",
          "Время Б",
          "Порядок А / Б",
          "Программа А / Б",
        ]}
      >
        {common.map((n) => {
          const x = a.cells.get(n)!,
            y = b.cells.get(n)!,
            diff = x.rate != null && y.rate != null ? x.rate - y.rate : null;
          return (
            <tr key={n}>
              <td>№{n}</td>
              <td>{x.graded}</td>
              <td>{y.graded}</td>
              <td>{pct(x.rate)}</td>
              <td>{pct(y.rate)}</td>
              <td className={trend(diff)}>{delta(diff)}</td>
              <td>{time(x.typical)}</td>
              <td>{time(y.typical)}</td>
              <td>
                {x.position ?? "—"} / {y.position ?? "—"}
              </td>
              <td>
                {x.tools[0]?.[0] ?? "—"} / {y.tools[0]?.[0] ?? "—"}
              </td>
            </tr>
          );
        })}
      </Table>
      <p className="p-3 text-fg-soft">
        Общие типы · {common.length}. Показаны последние работы каждой стороны. Даты и сложность заданий могут
        отличаться.
      </p>
    </>
  );
}
function Drill({
  initialExam,
  person,
  entry,
  rows,
  close,
  reload,
}: {
  initialExam: string;
  person: Person;
  entry?: Entry;
  rows?: Row[];
  close: () => void;
  reload: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={person.name}
      onCancel={close}
      className={
        "m-auto max-h-[92dvh] rounded-xl bg-bg p-3 text-xs text-fg backdrop:bg-fg/30 " +
        (entry ? "w-[min(94vw,670px)]" : "w-[95vw]")
      }
    >
      <header className="sticky top-0 z-20 mb-2 flex items-center justify-between gap-2 bg-bg py-1">
        <b>
          {person.name} · {entry ? "Разбор решения" : "Все доступные работы"}
        </b>
        <button className={button} onClick={close}>
          Закрыть
        </button>
      </header>
      {entry ? (
        <Solution entry={entry} rows={rows} reload={reload} />
      ) : (
        <HistoryView
          initialExam={initialExam}
          onSaved={reload}
          student={person.id}
          staff
          name={person.name}
          demo={rows}
        />
      )}
    </dialog>
  );
}
function Solution({ entry: e, rows, reload }: { entry: Entry; rows?: Row[]; reload: () => Promise<void> }) {
  const path = "/api/analytics/students/" + e.row.student;
  const { data, error } = useLoad(async () =>
    rows ? { rows, incomplete: false } : api<Result>(path + "?staff=true&attempt=" + e.row.id),
  );
  const [edit, set] = useState<string>();
  if (error || !data) return <p>{error || "Загружаем решение…"}</p>;
  const r = data.rows.find((x) => x.id === e.row.id && x.assignment === e.work.id),
    t = r?.tasks.find((x) => x.id === e.id);
  if (!r || !t) return <p>Решение больше недоступно.</p>;
  return (
    <>
      {data.incomplete && <p>Часть наблюдений недоступна.</p>}
      <Detail
        embedded
        staff
        demo={!!rows}
        r={r}
        t={{
          ...t,
          duration: r.truncated || !t.duration ? null : t.duration,
          correction: edit ?? t.correction,
        }}
        save={async (v) => {
          if (!rows) {
            await api(path + "/" + r.id + "/" + t.id, { method: "PUT", body: { method: v } });
            await reload();
          }
          set(v);
        }}
      />
    </>
  );
}
