"use client";
import { useMemo, useState } from "react";
import { focusPanel } from "./matrix-navigation";
import { usePage } from "./paging";
import { StudentForecast } from "./forecast-panel";
import { examOf } from "./forecast";
import { Periods } from "./periods";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  Clock3,
  Gauge,
  Route,
  Target,
  CheckCheck,
  Monitor,
} from "lucide-react";
import {
  box,
  button,
  field,
  picked,
  day,
  time,
  title,
  tools,
  method,
  methods,
  unique,
  type Row,
  type Item,
} from "./types";
import { series, summary, compare, peerComparison, paceChange, middle, type Entry } from "./profile-data";

const percent = (v: number | null) => (v == null ? "—" : Math.round(v) + "%");
const signed = (v: number | null, suffix = "%") =>
  v == null ? "—" : (Math.round(v) > 0 ? "+" : "") + Math.round(v) + suffix;
const mean = (values: (number | null)[]) => {
  const actual = values.filter((v): v is number => v != null);
  return actual.length ? actual.reduce((sum, n) => sum + n, 0) / actual.length : null;
};
const kind = (task: Item) =>
  task.correct == null
    ? "bg-muted text-fg-soft"
    : task.correct
      ? "bg-brand/10 text-brand-text"
      : "bg-danger/10 text-danger";
const verdict = (t: Item) =>
  t.correct == null ? (t.answered ? "Нет оценки" : "Нет ответа") : t.correct ? "Верно" : "Не зачтено";
const usedMethods = (t: Item) =>
  t.correction ? [t.correction] : unique((t.visual?.observations ?? []).map((o) => methods[o.method]));
function frequency(entries: Entry[], list: (t: Item) => string[]) {
  const counts = new Map<string, number>();
  for (const e of entries) for (const value of list(e.task)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}
function Spark({ rows }: { rows: Entry[] }) {
  const last = rows.slice(-14),
    max = Math.max(1, ...last.map((x) => x.duration ?? 0));
  return (
    <span className="flex h-6 w-[98px] items-end gap-[2px]" aria-label="Последние замеры времени">
      {last.map((e) => (
        <span
          key={e.row.id + e.task.id}
          title={day(e.row.at) + " · " + time(e.duration) + " · " + verdict(e.task)}
          className={
            "w-[5px] rounded-t-sm " +
            (!e.duration
              ? "bg-line"
              : e.task.correct == null
                ? "bg-fg-soft/50"
                : e.task.correct
                  ? "bg-brand"
                  : "bg-danger/70")
          }
          style={{ height: e.duration ? Math.max(3, (24 * e.duration) / max) : 2 }}
        />
      ))}
    </span>
  );
}
function Distribution({
  label,
  entries,
  list,
}: {
  label: string;
  entries: Entry[];
  list: (t: Item) => string[];
}) {
  const counts = frequency(entries, list);
  const observed = entries.filter((e) => list(e.task).length).length;
  return (
    <section className={box + " min-w-0 p-3"}>
      <header className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">{label}</h3>
        <span className="text-[11px] text-fg-soft">
          Есть данные · {observed} из {entries.length}
        </span>
      </header>
      <div className="max-h-44 space-y-2 overflow-auto">
        {counts.map(([name, total]) => (
          <div
            key={name}
            className="grid grid-cols-[minmax(0,1.3fr)_1fr_2rem_3rem] items-center gap-2 text-[11px]"
          >
            <span title={name} className="truncate">
              {name}
            </span>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-brand"
                style={{ width: (100 * total) / observed + "%" }}
              />
            </div>
            <b className="text-right">{total}</b>
            <span className="text-right text-fg-soft">{percent((100 * total) / observed)}</span>
          </div>
        ))}
        {!counts.length && <p className="text-fg-soft">Наблюдений пока нет</p>}
      </div>
    </section>
  );
}
type Props = {
  startForecast?: boolean;
  rows: Row[];
  size: number;
  setWindow: (n: number) => void;
  staff: boolean;
  open: (r: Row, t: Item) => void;
  focus: string;
  select: (v: string) => void;
};
export function Profile({
  startForecast,
  rows: chosenRows,
  staff,
  open,
  focus,
  select,
  size: window,
  setWindow,
}: Props) {
  const [sort, orderBy] = useState("number"),
    [attempt, setAttempt] = useState("");
  const { entries, grouped, routes } = useMemo(() => series(chosenRows), [chosenRows]);
  const info = useMemo(() => summary(entries), [entries]);
  const stats = useMemo(
    () =>
      [...grouped].map(([id, items]) => ({
        id,
        items,
        t: items.at(-1)!.task,
        s: summary(items),
        trend: compare(items, chosenRows.length, window),
        peers: peerComparison(items),
        change: paceChange(items),
        top: frequency(items, tools)[0]?.[0],
      })),
    [grouped, chosenRows.length, window],
  );
  const situations = [...stats];
  situations.sort((a, b) =>
    sort === "rate"
      ? (a.s.rate ?? 101) - (b.s.rate ?? 101)
      : sort === "duration"
        ? (b.s.typical ?? 0) - (a.s.typical ?? 0)
        : sort === "returns"
          ? (b.s.returns ?? -1) - (a.s.returns ?? -1)
          : (a.t.number ?? a.t.pos) - (b.t.number ?? b.t.pos),
  );
  const active = situations.find((x) => x.id === focus) ?? situations[0];
  const route = routes.find((x) => x.row.id === attempt) ?? routes.at(-1);
  const span = Math.min(window, Math.floor(chosenRows.length / 2));
  const recent = situations.filter((x) => x.trend.delta != null),
    timed = situations.filter((x) => x.trend.speed != null);
  const progress = mean(recent.map((x) => x.trend.delta)),
    speed = middle(timed.map((x) => x.trend.speed));
  const changed = situations.filter((x) => x.change);
  const review = situations
    .filter((x) => x.s.graded >= 3 && x.s.rate! < 75)
    .sort((a, b) => a.s.rate! - b.s.rate!);
  const covered = entries.filter((e) => e.duration != null);
  const peer = peerComparison(entries);
  const firstSeen = routes.filter((x) => x.order.length && !x.row.truncated);
  const byRow = new Map<string, Entry[]>();
  for (const e of entries) {
    if (!byRow.has(e.row.id)) byRow.set(e.row.id, []);
    byRow.get(e.row.id)!.push(e);
  }
  const exam = examOf(chosenRows[0]?.tasks[0]);
  const [mode, setMode] = useState(startForecast && exam ? "forecast" : "overview");
  const switches = useMemo(
    () =>
      mode !== "changes"
        ? []
        : stats
            .flatMap((x) =>
              x.items.slice(1).flatMap((to, i) => {
                const from = x.items[i];
                const a = tools(from.task).sort().join(", "),
                  b = tools(to.task).sort().join(", ");
                const c = usedMethods(from.task).sort().join(", "),
                  d = usedMethods(to.task).sort().join(", ");
                return from.row !== to.row && ((a && b && a !== b) || (c && d && c !== d))
                  ? [{ from, to }]
                  : [];
              }),
            )
            .sort((a, b) => b.to.index - a.to.index),
    [mode, stats],
  );

  const changesPage = usePage(switches, "Изменения", 24);
  const recentRoutes = [...routes].reverse();
  const strategyPage = usePage(
    recentRoutes,
    "Стратегия",
    25,
    recentRoutes.findIndex((x) => x.row.id === attempt),
  );
  const typesPage = usePage(
    situations,
    "Типы заданий",
    30,
    situations.findIndex((x) => x.id === focus),
  );
  const latest = active?.items.at(-1);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto flex flex-wrap items-center gap-2 text-sm font-semibold">
          <ChartNoAxesCombined size={16} className="text-brand-text" />
          Профиль ученика
          <span className="text-[11px] font-normal text-fg-soft">
            Попыток · {chosenRows.length} ·{" "}
            {chosenRows.length ? day(chosenRows[0].at) + " — " + day(chosenRows.at(-1)!.at) : ""}
          </span>
        </h2>
        <select
          aria-label="Период сравнения"
          className={field}
          value={window}
          onChange={(e) => setWindow(Number(e.target.value))}
        >
          {[2, 3, 5, 10].map((n) => (
            <option key={n} value={n}>
              По {n} {n >= 5 ? "попыток" : "попытки"}
            </option>
          ))}
        </select>
      </div>
      {!active || !route || !latest ? (
        <p className={box + " p-4"}>Нет решений по выбранным условиям.</p>
      ) : (
        <>
          <section
            className={box + " grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x"}
          >
            {(
              [
                [
                  CheckCheck,
                  "Результат",
                  percent(info.rate),
                  info.right + " из " + info.graded + " оценённых",
                ],
                [Target, "Динамика", signed(progress, " п. п."), "Общих типов · " + recent.length],
                [
                  Clock3,
                  "Время на задание",
                  time(info.typical),
                  "Замеры · " + covered.length + " из " + entries.length,
                ],
                [Gauge, "Изменение времени", signed(speed), "Общих типов · " + timed.length],
                [Route, "Возвраты", info.returns ?? "—", "Без ответа · " + info.unanswered],
                [
                  Monitor,
                  "Инструменты",
                  frequency(entries, tools).length || "—",
                  "Наблюдения · " + info.observed + " из " + entries.length,
                ],
              ] as const
            ).map(([Icon, label, value, note]) => (
              <div className="min-w-0 p-3" key={label}>
                <p className="flex items-center gap-1.5 text-[11px] text-fg-soft">
                  <Icon size={14} />
                  {label}
                </p>
                <strong className="my-1 block text-xl">{value}</strong>
                <p className="text-[11px] text-fg-soft">{note}</p>
              </div>
            ))}
          </section>
          <div className="flex flex-wrap items-center gap-2">
            {Object.entries({
              overview: "По заданиям",
              periods: "По работам",
              strategy: "Стратегия и инструменты",
              changes: "Изменения и данные",
              ...(exam ? { forecast: "Прогноз" } : {}),
            }).map(([k, v]) => (
              <button
                aria-pressed={mode === k}
                key={k}
                className={mode === k ? picked : button}
                onClick={() => setMode(k)}
              >
                {v}
              </button>
            ))}
            <span className="ml-auto text-[11px] text-fg-soft">
              {span
                ? "Последние " + span + " и предыдущие " + span + " · одинаковый вес каждого типа"
                : "Нужны две попытки для сравнения"}
            </span>
          </div>
          {mode === "forecast" && exam && <StudentForecast exam={exam} rows={chosenRows} open={open} />}
          {mode === "overview" && (
            <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
              <section className={box + " min-w-0 overflow-hidden"}>
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                  <h3 className="font-semibold">Карта заданий · {situations.length}</h3>
                  {typesPage.controls}
                  <select
                    className={field}
                    aria-label="Сортировка заданий"
                    value={sort}
                    onChange={(e) => orderBy(e.target.value)}
                  >
                    <option value="number">По номеру</option>
                    <option value="rate">По доле ошибок ↓</option>
                    <option value="duration">Сначала самые долгие</option>
                    <option value="returns">По возвратам</option>
                  </select>
                </header>
                <div key={typesPage.page} className="max-h-[535px] overflow-auto scroll-pt-10">
                  <table className="w-full whitespace-nowrap text-right text-[11px]">
                    <thead className="sticky top-0 z-10 bg-surface text-fg-soft">
                      <tr>
                        {[
                          "Тип",
                          "Верно",
                          "Итог",
                          "Δ п. п.",
                          "Время →",
                          "Медиана",
                          "Δ времени",
                          "Разброс",
                          "Возвр.",
                          ...(staff ? ["К классу"] : []),
                          "Чаще всего",
                        ].map((h, i) => (
                          <th
                            key={h}
                            className={
                              "px-2 py-2 font-medium " + (!i ? "sticky left-0 bg-surface text-left" : "")
                            }
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {typesPage.visible.map((x) => (
                        <tr
                          key={x.id}
                          onClick={() => {
                            select(x.id);
                            if (matchMedia("(width < 80rem)").matches) focusPanel("task-summary");
                          }}
                          className={
                            "cursor-pointer border-t border-line hover:bg-muted " +
                            (x === active ? "bg-muted" : "")
                          }
                        >
                          <td
                            className={
                              "sticky left-0 max-w-32 truncate px-2 py-1 text-left " +
                              (x === active ? "bg-muted" : "bg-surface")
                            }
                          >
                            <button
                              aria-pressed={x === active}
                              aria-controls="task-summary"
                              id={x === active ? "current-task" : undefined}
                              className={
                                "rounded px-2 py-1 font-semibold " +
                                (x === active ? "bg-brand-text text-on-brand" : "text-brand-text")
                              }
                            >
                              {title(x.t)}
                            </button>
                          </td>
                          <td className="px-2">{x.s.graded ? x.s.right + " / " + x.s.graded : "—"}</td>
                          <td className="px-2">
                            <span
                              className="inline-block w-14 rounded px-1.5 py-1 font-semibold"
                              style={{
                                background:
                                  x.s.rate != null
                                    ? "linear-gradient(to right, var(--muted) " +
                                      x.s.rate +
                                      "%, transparent " +
                                      x.s.rate +
                                      "%)"
                                    : undefined,
                              }}
                            >
                              {percent(x.s.rate)}
                            </span>
                          </td>
                          <td
                            className={
                              "px-2 " +
                              (x.trend.delta == null
                                ? ""
                                : x.trend.delta > 0
                                  ? "text-brand-text"
                                  : x.trend.delta < 0
                                    ? "text-danger"
                                    : "")
                            }
                          >
                            {signed(x.trend.delta, "")}
                          </td>
                          <td className="px-2">
                            <Spark rows={x.items} />
                          </td>
                          <td className="px-2 font-semibold">{time(x.s.typical)}</td>
                          <td className="px-2">{signed(x.trend.speed)}</td>
                          <td className="px-2">{time(x.s.spread)}</td>
                          <td className="px-2">{x.s.returns ?? "—"}</td>
                          {staff && (
                            <td className="px-2" title="Отклонение времени от медианы одноклассников">
                              {signed(x.peers.speed)}
                            </td>
                          )}
                          <td className="max-w-32 truncate px-2">{x.top ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <footer className="flex flex-wrap gap-3 border-t border-line px-3 py-2 text-[11px] text-fg-soft">
                  <span className="text-brand-text">● Верно</span>
                  <span className="text-danger">● Не зачтено</span>
                  <span>Высота — время внутри типа</span>
                  <span>− по времени — быстрее</span>
                </footer>
              </section>
              <aside className="min-w-0 space-y-3">
                <section
                  id="task-summary"
                  aria-labelledby="task-summary-title"
                  tabIndex={-1}
                  className={box + " scroll-mt-20 space-y-3 p-3"}
                >
                  <button className="text-brand-text xl:hidden" onClick={() => focusPanel("current-task")}>
                    ↑ К карте заданий
                  </button>
                  <h3 id="task-summary-title" className="truncate text-sm font-semibold">
                    {active.t.number ? title(active.t) + " · " : ""}
                    {active.t.title}
                  </h3>
                  <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-2 text-right text-[11px]">
                    <span />
                    <span className="text-fg-soft">Раньше</span>
                    <span className="text-fg-soft">Сейчас</span>
                    {(
                      [
                        ["Верно", percent(active.trend.a.rate), percent(active.trend.b.rate)],
                        ["Медиана", time(active.trend.a.typical), time(active.trend.b.typical)],
                        ["Возвраты", active.trend.a.returns ?? "—", active.trend.b.returns ?? "—"],
                        ["Оценено", active.trend.a.graded, active.trend.b.graded],
                      ] as const
                    ).map(([k, a, b]) => (
                      <div key={k} className="contents">
                        <span className="text-left">{k}</span>
                        <span>{a}</span>
                        <b>{b}</b>
                      </div>
                    ))}
                  </div>
                  {staff && (
                    <div className="space-y-1 border-t border-line pt-2 text-[11px]">
                      <h4 className="font-semibold">В сравнении с классом</h4>
                      <p>
                        Время {signed(active.peers.speed)} · результат {signed(active.peers.delta, " п. п.")}
                      </p>
                      <p className="text-fg-soft">
                        Пар по времени · {active.peers.timed}, по результату · {active.peers.graded}
                      </p>
                    </div>
                  )}
                  <div className="space-y-1 border-t border-line pt-2">
                    <h4 className="font-semibold">Последнее решение · {day(latest.row.at)}</h4>
                    {staff && latest.task.peers && (
                      <p className="text-[11px] text-fg-soft">
                        Класс ·{" "}
                        {latest.task.peers.timed
                          ? time(latest.task.peers.duration) + " (" + latest.task.peers.timed + " чел.)"
                          : "нет времени"}
                        {latest.task.peers.graded
                          ? " · верно " + latest.task.peers.correct + " из " + latest.task.peers.graded
                          : ""}
                      </p>
                    )}
                    <p>
                      {tools(latest.task).join(", ") || "Программы неизвестны"} ·{" "}
                      {method(latest.task) || "Способ не указан"}
                    </p>
                    <p>
                      {time(latest.duration)} · {verdict(latest.task)} · По порядку {latest.position ?? "—"}
                    </p>
                    <p className="text-[11px] text-fg-soft">
                      {active.s.streak
                        ? (latest.task.correct ? "Верно подряд" : "Ошибок подряд") + " · " + active.s.streak
                        : "Последний результат не оценён"}
                      {" · "}Лучшая серия · {active.s.graded ? active.s.best : "—"}
                    </p>
                  </div>
                  <button
                    onClick={() => open(latest.row, latest.task)}
                    className={button + " inline-flex items-center gap-1 text-brand-text"}
                  >
                    Разобрать решение <ArrowUpRight size={14} />
                  </button>
                </section>
                <section className={box + " space-y-2 p-3"}>
                  <h3 className="font-semibold">Что повторить</h3>
                  {review.slice(0, 4).map((x) => (
                    <button
                      key={x.id}
                      onClick={() => select(x.id)}
                      className="flex w-full justify-between gap-2 text-left hover:text-brand-text"
                    >
                      <b>{title(x.t)}</b>
                      <span>
                        Не зачтено {x.s.graded - x.s.right} из {x.s.graded}
                      </span>
                    </button>
                  ))}
                  <p className="text-[11px] text-fg-soft">
                    {!review.length ? "Нет подходящих заданий. " : ""}Менее 75% верных при трёх и более
                    оценках.
                  </p>
                </section>
              </aside>
            </div>
          )}
          {mode === "periods" && (
            <Periods rows={chosenRows} byRow={byRow} span={span} staff={staff} open={open} />
          )}
          {mode === "strategy" && (
            <>
              <section className={box + " space-y-3 p-3"}>
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">Маршрут по заданиям</h3>
                  <select
                    aria-label="Маршрут попытки"
                    className={field}
                    value={route.row.id}
                    onChange={(e) => setAttempt(e.target.value)}
                  >
                    {routes.map(({ row }) => (
                      <option key={row.id} value={row.id}>
                        {day(row.at)} · {row.name} · попытка {row.number}
                      </option>
                    ))}
                  </select>
                </header>
                <div className="flex max-h-40 flex-wrap items-center gap-1 overflow-auto">
                  {route.order.map((t, i) => (
                    <div key={i} className="flex items-center gap-1">
                      {i > 0 && <span className="text-fg-soft">→</span>}
                      <button
                        onClick={() => open(route.row, t)}
                        className={"rounded-md px-2.5 py-1.5 font-semibold " + kind(t)}
                      >
                        {title(t)}
                      </button>
                    </div>
                  ))}
                  {!route.order.length && <p>Порядок открытия не записан</p>}
                </div>
                <p className="text-[11px] text-fg-soft">
                  {route.row.truncated ? "История неполная. " : ""}Повторный номер может означать возврат или
                  другое задание того же типа. Нажмите номер для разбора.
                </p>
              </section>
              <div className="grid gap-3 md:grid-cols-2">
                <Distribution label="Программы" entries={entries} list={tools} />
                <Distribution label="Способы решения" entries={entries} list={usedMethods} />
              </div>
              <section className={box + " min-w-0 overflow-hidden"}>
                <header className="flex flex-wrap justify-between gap-2 p-3">
                  <h3 className="font-semibold">Как менялась стратегия</h3>
                  {strategyPage.controls}
                  <span className="text-fg-soft">
                    Попыток с историей открытий · {firstSeen.length} из {chosenRows.length}
                  </span>
                </header>
                <div key={strategyPage.page} className="max-h-80 overflow-auto">
                  <table className="w-full whitespace-nowrap text-left text-[11px]">
                    <thead className="sticky top-0 bg-surface text-fg-soft">
                      <tr>
                        {[
                          "Попытка",
                          "Первые открытия",
                          "Возвраты",
                          "Правки¹",
                          "Без ответа",
                          "Программы",
                          "Способы",
                        ].map((h) => (
                          <th key={h} className="px-3 py-2 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {strategyPage.visible.map(({ row, order }) => {
                        const stats = summary(byRow.get(row.id) ?? []);
                        return (
                          <tr
                            key={row.id}
                            className={"border-t border-line " + (route.row === row ? "bg-muted" : "")}
                          >
                            <td className="p-2">
                              <button
                                onClick={() => setAttempt(row.id)}
                                className="font-semibold text-brand-text"
                              >
                                {day(row.at)} · {row.name} / {row.number}
                              </button>
                            </td>
                            <td className="px-3">
                              {Array.from(new Set(order)).slice(0, 5).map(title).join(" → ") || "—"}
                            </td>
                            <td className="px-3">{stats.returns ?? "—"}</td>
                            <td className="px-3">
                              {stats.changed ? stats.revised + " / " + stats.changed : "—"}
                            </td>
                            <td className="px-3">{stats.unanswered}</td>
                            <td className="px-3">{unique(row.tasks.flatMap(tools)).join(", ") || "—"}</td>
                            <td className="px-3">
                              {unique(row.tasks.flatMap(usedMethods)).join(", ") || "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-line p-2 text-[11px] text-fg-soft">
                  ¹ Задания с повторным изменением ответа среди заданий с историей сохранений. На одном
                  задании могут встречаться несколько программ или способов.
                </p>
              </section>
            </>
          )}
          {mode === "changes" && (
            <>
              <div className="grid gap-3 lg:grid-cols-2">
                <section className={box + " space-y-3 p-3"}>
                  <h3 className="font-semibold">Заметные изменения темпа · {changed.length}</h3>
                  {changed.map((x) => {
                    const c = x.change!;
                    return (
                      <button
                        key={x.id}
                        onClick={() => open(c.latest.row, c.latest.task)}
                        className="flex w-full flex-wrap justify-between gap-2 rounded-lg bg-muted p-2 text-left"
                      >
                        <span>
                          <b>
                            {title(x.t)} · {day(c.latest.row.at)}
                          </b>
                          <br />
                          {c.count} работ · медиана {time(c.reference)}
                        </span>
                        <span className="text-right">
                          <b>
                            {time(c.latest.duration)} · {c.diff < 0 ? "быстрее" : "дольше"} на{" "}
                            {time(Math.abs(c.diff))}
                          </b>
                          <br />
                          {verdict(c.latest.task)}
                        </span>
                      </button>
                    );
                  })}
                  {!changed.length && <p>Нет заметных отклонений или недостаточно сопоставимых работ.</p>}
                  <p className="text-[11px] leading-relaxed text-fg-soft">
                    Последнее решение сравнивается с 4–8 предыдущими назначениями того же вида. Порог — 50%
                    медианы, минимум минута и три медианных абсолютных отклонения. Сложность условий может
                    различаться.
                  </p>
                </section>
                <section className={box + " space-y-2 p-3"}>
                  <h3 className="font-semibold">Полнота данных</h3>
                  {Object.entries({
                    Оценка: info.graded,
                    Время: covered.length,
                    Сохранения: info.changed,
                    "Наблюдения программ": info.observed,
                    "Уточнения педагога": entries.filter((e) => e.task.correction).length,
                  }).map(([label, n]) => (
                    <div key={label} className="grid grid-cols-[1.3fr_1fr_auto] items-center gap-2">
                      <span>{label}</span>
                      <div className="h-1.5 rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-brand"
                          style={{ width: (100 * n) / info.count + "%" }}
                        />
                      </div>
                      <b>
                        {n} / {info.count}
                      </b>
                    </div>
                  ))}
                  <p className="text-[11px] text-fg-soft">
                    Усечённых попыток · {chosenRows.filter((r) => r.truncated).length}. Без положительного
                    замера время не учитывается.
                  </p>
                  {staff && (
                    <p className="border-t border-line pt-2">
                      К классу · время {signed(peer.speed)} по {peer.timed} парам · результат{" "}
                      {signed(peer.delta, " п. п.")} по {peer.graded} парам
                    </p>
                  )}
                </section>
              </div>
              <section className={box + " p-3"}>
                <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">Смена инструмента или способа</h3>
                  {changesPage.controls}
                </header>
                <div
                  key={changesPage.page}
                  className="grid max-h-80 gap-2 overflow-auto sm:grid-cols-2 lg:grid-cols-3"
                >
                  {changesPage.visible.map(({ from, to }) => (
                    <button
                      key={to.row.id + to.task.id}
                      onClick={() => open(to.row, to.task)}
                      className="space-y-1 rounded-lg border border-line p-2 text-left hover:bg-muted"
                    >
                      <b>
                        {title(to.task)} · {day(from.row.at)} → {day(to.row.at)}
                      </b>
                      {[from, to].map((e) => (
                        <span key={e.row.id + e.task.id} className="block truncate">
                          {time(e.duration)} · {tools(e.task).join(", ") || "—"} · {method(e.task) || "—"} ·{" "}
                          {verdict(e.task)}
                        </span>
                      ))}
                    </button>
                  ))}
                  {!switches.length && <p>Нет изменений между соседними решениями с данными</p>}
                </div>
              </section>
            </>
          )}
          <details className={box + " p-3 text-[11px] leading-relaxed text-fg-soft"}>
            <summary className="cursor-pointer font-semibold">Как рассчитаны показатели</summary>
            <p className="mt-2">
              Время в минутах и секундах отражает подтверждённое открытие задания. Пропуски связи и усечённые
              попытки ограничивают точность. Разброс — медиана абсолютных отклонений времени от медианы при
              наличии трёх замеров. Возврат засчитывается после открытия другого задания.
            </p>
            <p>
              Периоды содержат одинаковое число попыток. Для каждого типа считаем разницу долей верных ответов
              в процентных пунктах и относительное изменение медианного времени. В сводке — средняя разница
              результатов и медиана изменений времени по общим типам. Оценки без результата исключены.
            </p>
            {staff && (
              <p>
                Сравнение с классом требует минимум пяти других участников группового назначения для каждого
                показателя. Совпадают задание и номер попытки. Показаны медиана относительных отклонений
                времени и средняя разница результатов по доступным парам.
              </p>
            )}
            <p>
              Программы распознаются по доступным кадрам и могут быть указаны с ошибкой. Уточнение педагога
              имеет приоритет. Отсутствие наблюдений не определяет способ решения.
            </p>
          </details>
        </>
      )}
    </>
  );
}
