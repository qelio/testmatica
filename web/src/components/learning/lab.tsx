"use client";
import Link from "next/link";
import { ControlReview } from "./control-review";
import { FrameReview } from "./frame-review";
import { useState } from "react";
import { FlaskConical, RotateCcw, Play, Check, ArrowRight } from "lucide-react";
import { api } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { box, button, field, picked } from "./types";
const endpoint = "/api/analytics/lab";
const classes: Record<string, string> = {
  normal: "Норма",
  ai_chat: "ИИ-чат",
  search: "Поиск",
  solutions: "Решебник",
  messenger: "Мессенджер",
  unreadable: "Нечитаемо",
  uncertain: "Неясно",
};
const predicted = Object.keys(classes);
const actions: Record<string, string> = {
  use: "Использование",
  open: "Окно открыто",
  notification: "Уведомление",
  none: "Нет действия",
};
const activities: Record<string, string> = {
  request: "Запрос условия",
  solution: "Готовое решение",
  copied: "Копирование",
  workspace: "Работа в редакторе",
  reference: "Справка",
  idle: "Ожидание",
  other: "Иное",
};
export type Case = {
  id: string;
  expected: string;
  label?: string | null;
  previous: string;
  predicted: string;
  application: string;
  source: string;
  description: string;
  activity: string;
  action: string;
};
const label = (c: Case) => c.label ?? c.expected;
const risk = (c: string) => ["ai_chat", "search", "solutions", "messenger"].includes(c);
function percent(n: number, total: number) {
  return total ? ((100 * n) / total).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%" : "—";
}
function metrics(rows: Case[], version: "previous" | "predicted") {
  let tp = 0,
    fp = 0,
    tn = 0,
    fn = 0,
    unknown = 0,
    correct = 0;
  for (const c of rows) {
    const truth = label(c),
      pred = c[version];
    if (pred === truth) correct++;
    if (["unreadable", "uncertain"].includes(pred)) unknown++;
    if (truth === "unreadable") continue;
    if (risk(truth)) {
      if (risk(pred)) tp++;
      else fn++;
    } else if (risk(pred)) fp++;
    else tn++;
  }
  return {
    tp,
    fp,
    tn,
    fn,
    unknown,
    correct,
    precision: percent(tp, tp + fp),
    recall: percent(tp, tp + fn),
    f1: percent(2 * tp, 2 * tp + fp + fn),
    fpr: percent(fp, fp + tn),
    accuracy: percent(correct, rows.length),
  };
}
function Choice({
  caption,
  options,
  value,
  change,
}: {
  caption: string;
  options: Record<string, string>;
  value: string;
  change: (k: string) => void;
}) {
  return (
    <select className={field} aria-label={caption} value={value} onChange={(e) => change(e.target.value)}>
      {Object.entries(options).map(([v, s]) => (
        <option key={v} value={v}>
          {s}
        </option>
      ))}
    </select>
  );
}
export function Laboratory({ demo }: { demo?: Case[] }) {
  const [tab, show] = useState("rules");
  return (
    <div className="mx-auto max-w-[1500px] space-y-3 text-xs">
      <nav className="flex flex-wrap gap-2">
        <button className={tab === "rules" ? picked : button} onClick={() => show("rules")}>
          Проверка правил
        </button>
        <button className={tab === "frames" ? picked : button} onClick={() => show("frames")}>
          Разметка кадров
        </button>
        <button className={tab === "control" ? picked : button} onClick={() => show("control")}>
          Контроль точности
        </button>
      </nav>
      {tab === "control" ? <ControlReview demo={!!demo} /> : tab === "frames" ? <FrameReview demo={!!demo} /> : <Rules demo={demo} />}
    </div>
  );
}
function Rules({ demo }: { demo?: Case[] }) {
  const { data, error, reload, setData } = useLoad(async () => demo ?? api<Case[]>(endpoint));
  const [filter, set] = useState(""),
    [query, search] = useState(""),
    [version, select] = useState<"predicted" | "previous">("predicted"),
    [selected, choose] = useState("giga"),
    [subset, only] = useState(""),
    [failure, fail] = useState(""),
    [writing, busy] = useState(false);
  if (!data || error) return <p className="p-5">{error || "Загружаем контрольные примеры…"}</p>;
  const cases = data.filter(
    (c) =>
      (!filter || filter === label(c)) &&
      (!query || c.application.toLowerCase().includes(query.toLowerCase())),
  );
  const shown = cases.filter(
    (c) =>
      !subset ||
      (subset === "errors"
        ? label(c) !== c[version]
        : subset === "changes"
          ? c.previous !== c.predicted
          : !!c.label),
  );
  const item = shown.find((c) => c.id === selected) ?? shown[0];
  const m = metrics(cases, version),
    old = metrics(cases, "previous"),
    now = metrics(cases, "predicted");
  const axis = predicted.filter((k) => cases.some((c) => label(c) === k || c[version] === k));
  async function mark(c: Case, v: string) {
    if (writing) return;
    busy(true);
    fail("");
    try {
      if (!demo) await api(endpoint + "/" + c.id, { method: "PUT", body: { expected: v || null } });
      setData((rows) => rows?.map((x) => (x.id === c.id ? { ...x, label: v || null } : x)) ?? null);
    } catch (e) {
      fail(errorText(e));
    } finally {
      busy(false);
    }
  }
  return (
    <main className="mx-auto max-w-[1500px] space-y-3 pb-5 text-xs tabular-nums text-fg">
      <header className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-brand/10 p-2.5 text-brand-text">
          <FlaskConical size={22} />
        </span>
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">Лаборатория ИИ</h1>
          <p className="text-fg-soft">Прокторинг · Интерпретация источников{demo ? " · Демонстрация" : ""}</p>
        </div>
        {!demo && <Link className={button} href="/dashboard/ai-lab/bank">Качество банка</Link>}
        <button onClick={() => select("previous")} className={version === "previous" ? picked : button}>
          Правила v3
        </button>
        <button onClick={() => select("predicted")} className={version === "predicted" ? picked : button}>
          Правила v4
        </button>
        <button className={button + " inline-flex items-center gap-2"} onClick={reload}>
          <RotateCcw size={13} />
          {demo ? "Сбросить демо" : "Повторить прогон"}
        </button>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={field}
          type="search"
          aria-label="Поиск по приложению"
          placeholder="Приложение или адрес"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <Choice
          caption="Эталон"
          value={filter}
          options={{
            "": "Все категории",
            ...Object.fromEntries(predicted.filter((x) => x !== "uncertain").map((x) => [x, classes[x]])),
          }}
          change={set}
        />
        <span className="ml-auto text-fg-soft">
          Синтетические наблюдения · без запуска Qwen и доступа к записям учеников
        </span>
      </div>
      <section className={box + " grid grid-cols-2 divide-line sm:grid-cols-4 lg:grid-cols-7 lg:divide-x"}>
        {Object.entries({
          Примеров: cases.length,
          "Верный класс": m.accuracy,
          "Точность флагов": m.precision,
          Полнота: m.recall,
          F1: m.f1,
          "Ложные тревоги": m.fpr,
          Неопределённые: m.unknown,
        }).map(([k, v]) => (
          <div key={k} className="p-3">
            <p className="mb-1 text-[11px] text-fg-soft">{k}</p>
            <strong className="text-xl">{v}</strong>
          </div>
        ))}
      </section>
      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <section className={box + " min-w-0 p-4"}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Матрица ошибок</h2>
            <p className="text-[11px] text-fg-soft">Эталон ↓ · Прогноз →</p>
          </div>
          <div className="mt-2 overflow-auto">
            <table className="w-full border-separate border-spacing-1 text-center text-[11px]">
              <thead>
                <tr>
                  <th />
                  {axis.map((k) => (
                    <th className="px-1 font-medium text-fg-soft" key={k}>
                      {classes[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {axis.map((a) => (
                  <tr key={a}>
                    <th className="text-left font-medium">{classes[a]}</th>
                    {axis.map((b) => {
                      const n = cases.filter((c) => label(c) === a && c[version] === b).length;
                      return (
                        <td
                          key={b}
                          className={
                            "rounded-md px-2 py-1.5 font-semibold " +
                            (!n
                              ? "bg-muted/50 text-fg-soft/50"
                              : a === b
                                ? "bg-brand/15 text-brand-text"
                                : "bg-danger/15 text-danger")
                          }
                        >
                          {n || "·"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className={box + " space-y-3 p-4"}>
          <h2 className="text-sm font-semibold">Сравнение версий</h2>
          {[old, now].map((x, i) => (
            <div key={i}>
              <div className="mb-1.5 flex justify-between">
                <span>Правила v{i + 3} · верный класс</span>
                <b>
                  {x.correct} из {cases.length} · {x.accuracy}
                </b>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  style={{ width: (100 * x.correct) / (cases.length || 1) + "%" }}
                  className={"h-full rounded-full " + (i ? "bg-brand" : "bg-school/60")}
                />
              </div>
            </div>
          ))}
          <div className="grid grid-cols-4 gap-1">
            {[
              ["TP", m.tp],
              ["FP", m.fp],
              ["TN", m.tn],
              ["FN", m.fn],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-muted p-2 text-center">
                <div className="text-fg-soft">{k}</div>
                <b className="text-base">{v}</b>
              </div>
            ))}
          </div>
          <p className="text-[11px] leading-relaxed text-fg-soft">
            Флаг — обнаружен источник для проверки. Нечитаемые эталоны исключены из бинарных метрик. Здесь
            измеряется работа правил на готовом описании, точность чтения экрана оценивается отдельно.
          </p>
        </section>
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[1.4fr_1fr]">
        <section className={box + " min-w-0 overflow-hidden"}>
          <header className="flex flex-wrap items-center gap-2 border-b border-line p-3">
            <b className="mr-auto text-sm">Примеры · {shown.length}</b>
            <Choice
              caption="Отбор примеров"
              options={{
                "": "Все примеры",
                changes: "Изменился прогноз",
                errors: "Ошибки",
                labels: "Моя разметка",
              }}
              value={subset}
              change={only}
            />
          </header>
          <div className="max-h-96 overflow-auto">
            <table className="w-full whitespace-nowrap text-left text-[11px]">
              <thead className="sticky top-0 bg-surface text-fg-soft">
                <tr>
                  {["Приложение", "Действие", "Эталон", "v3", "v4"].map((h) => (
                    <th className="px-3 py-2 font-medium" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => choose(c.id)}
                    className={
                      "cursor-pointer border-t border-line hover:bg-muted " +
                      (item?.id === c.id ? "bg-muted" : "")
                    }
                  >
                    <td className="px-3 py-2 font-medium">
                      <button>{c.application || "Нет данных"}</button>
                    </td>
                    <td className="px-3">
                      {c.action === "notification" ? "Уведомление" : activities[c.activity]}
                    </td>
                    <td className="px-3">
                      {classes[label(c)]}
                      {c.label ? " •" : ""}
                    </td>
                    {[c.previous, c.predicted].map((v, i) => (
                      <td
                        key={i}
                        className={
                          "px-3 " + (v === label(c) ? "text-brand-text" : "font-semibold text-danger")
                        }
                      >
                        {classes[v]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <p className="p-4">Нет примеров по выбранным условиям.</p>}
          </div>
        </section>
        {item && (
          <section className={box + " min-w-0 space-y-3 p-4"}>
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {item.application || "Нет источника"}
              <ArrowRight size={14} />
              {classes[item[version]]}
            </h2>
            <p className="rounded-lg bg-muted p-3">
              {actions[item.action]} · {activities[item.activity]}
              <br />
              {item.description}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <b className="mr-auto">Моя разметка</b>
              <Choice
                caption="Категория примера"
                options={{
                  "": "Исходный эталон",
                  ...Object.fromEntries(
                    predicted.filter((x) => x !== "uncertain").map((x) => [x, classes[x]]),
                  ),
                }}
                value={item.label ?? ""}
                change={(v) => void mark(item, v)}
              />
              <button
                disabled={writing || item[version] === "uncertain"}
                className={button + " flex items-center gap-1"}
                onClick={() => void mark(item, item[version])}
              >
                <Check size={14} />
                Верно
              </button>
            </div>
            <p className="text-[11px] text-fg-soft">
              Исходный эталон · {classes[item.expected]}. Правка меняет расчёт в вашей выборке. Обучение
              отключено.
            </p>
            {failure && (
              <p role="alert" className="text-danger">
                {failure}
              </p>
            )}
            <Replay key={item.id} c={item} demo={demo} />
          </section>
        )}
      </div>
    </main>
  );
}
function Replay({ c, demo }: { c: Case; demo?: Case[] }) {
  const [app, set] = useState(c.application),
    [action, act] = useState(c.action),
    [activity, change] = useState(c.activity),
    [text, show] = useState("");
  async function run() {
    try {
      const x = demo
        ? demo.find((r) => r.application === app && r.activity === activity && r.action === action)
        : await api<Case>(endpoint, { method: "POST", body: { application: app, activity, action } });
      show(
        x
          ? classes[x.previous] + " → " + classes[x.predicted] + " · " + x.description
          : "В демонстрации доступны только примеры из таблицы.",
      );
    } catch (e) {
      show(errorText(e));
    }
  }
  return (
    <div className="space-y-2 border-t border-line pt-3">
      <h3 className="font-semibold">Проверить наблюдение</h3>
      <div className="flex flex-wrap gap-2">
        <input
          className={field + " flex-1"}
          aria-label="Программа"
          value={app}
          maxLength={100}
          onChange={(e) => set(e.target.value)}
        />
        <Choice caption="Окно" options={actions} value={action} change={act} />
        <Choice caption="Действие" options={activities} value={activity} change={change} />
        <button className={picked + " flex items-center gap-1"} onClick={run}>
          <Play size={13} />
          Проверить
        </button>
      </div>
      {text && <p role="status">{text}</p>}
    </div>
  );
}
