"use client";
import { useState } from "react";
import { api, apiFile } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { Shot } from "../ai-review/detail";
import { box, button, field, picked, day, time } from "./types";
import { categories, measure, sources } from "./control-metrics";

type Batch = { order: string; created: string; model: string };
type Sample = {
  id: string;
  attempt: string;
  number: number;
  media_id: string;
  at_ms: number;
  label: string | null;
  predicted?: string;
};
type Data = { samples: Sample[]; excluded: number; complete: boolean };
const base = "/api/proctoring/admin/lab";
const pct = (v: number | null) =>
  v == null ? "—" : v.toLocaleString("ru-RU", { style: "percent", maximumFractionDigits: 1 });

function example(done: boolean): Data {
  const samples = Array.from({ length: 24 }, (_, i) => {
    const chat = i % 3 === 0;
    return {
      id: String(i),
      attempt: String(Math.floor(i / 3)),
      number: [18, 9, 3][i % 3],
      media_id: "demo-" + [18, 9, 3][i % 3] + "-" + i,
      at_ms: 42000 + i * 11200,
      label: done ? (chat ? "ai_chat" : "normal") : null,
      predicted:
        i === 0 ? "search" : i === 4 ? "ai_chat" : i === 9 ? "uncertain" : chat ? "ai_chat" : "normal",
    };
  });
  return { complete: done, excluded: 0, samples };
}
export function ControlReview({ demo }: { demo: boolean }) {
  const { data, error } = useLoad(async () =>
    demo
      ? [{ order: "demo", model: "Учебная выборка", created: "2026-12-26" }]
      : await api<Batch[]>(base + "/attempts"),
  );
  const [id, choose] = useState("");
  if (error || !data) return <p>{error || "Проверяем доступ…"}</p>;
  const batches = [...new Map(data.map((x) => [x.order, x])).values()];
  if (!batches.length) return <p>Пока нет завершённых заказов с доступными попытками.</p>;
  const order = id || batches[0].order;
  return (
    <section className="space-y-3 pb-5 text-fg tabular-nums">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Контроль точности</h1>
          <p className="text-fg-soft">
            {demo ? "Демонстрация · вымышленные кадры и показатели" : "Слепая разметка · текущий заказ"} ·
            один кадр на задание каждой попытки
          </p>
        </div>
        <select aria-label="Заказ" className={field} value={order} onChange={(e) => choose(e.target.value)}>
          {batches.map((x) => (
            <option key={x.order} value={x.order}>
              {day(x.created)} · {x.order.slice(-6)} · {x.model}
            </option>
          ))}
        </select>
      </header>
      <Control key={order} order={order} demo={demo} />
    </section>
  );
}
function Control({ order, demo }: { order: string; demo: boolean }) {
  const path = base + "/control/" + order;
  const { data, error, setData, reload } = useLoad(async () => (demo ? example(true) : api<Data>(path)));
  const [ready, loaded] = useState(""),
    [zoom, enlarge] = useState(false);
  const [source, filter] = useState(""),
    [focus, select] = useState(""),
    [pending, pick] = useState(""),
    [busy, start] = useState(false),
    [failure, fail] = useState("");
  if (error || !data) return <p>{error || "Собираем контрольную выборку…"}</p>;
  const { samples, complete, excluded } = data;
  if (!samples.length)
    return (
      <div className={box + " p-4"}>
        Нет подходящих кадров. Исключено заданий · {excluded}. Нужна новая работа с обновлённым Mac, доступной
        записью и без предварительной разметки.
      </div>
    );
  const left = samples.filter((x) => !x.label);
  const valid = samples.filter((x) => x.label === "normal" || sources.includes(x.label!));
  const mismatches = valid.filter(
    (x) => x.label !== x.predicted && (!source || [x.label, x.predicted].includes(source)),
  );
  const current = complete ? (mismatches.find((x) => x.id === focus) ?? mismatches[0]) : left[0];
  const m = measure(samples);
  async function save(x: Sample) {
    if (!pending || busy || !data || ready !== x.id) return;
    start(true);
    fail("");
    try {
      if (!demo)
        await api(path + "/" + x.id + "/" + x.media_id, { method: "PUT", body: { category: pending } });
      const next = samples.map((s) => (s.id === x.id ? { ...s, label: pending } : s));
      if (left.length === 1 && !demo) await reload();
      else setData({ ...data, samples: next, complete: left.length === 1 });
      pick("");
      enlarge(false);
    } catch (e) {
      fail(errorText(e));
    } finally {
      start(false);
    }
  }
  async function image(x: Sample) {
    if (!demo)
      return apiFile("/api/proctoring/orders/" + order + "/attempts/" + x.attempt + "/frames/" + x.media_id, {
        method: "GET",
      });
    return (await import("@/app/demo-ai/screen")).screen({
      ...x,
      recording_id: "demo",
      offset_ms: 0,
      width: 1600,
      height: 900,
      observation: {
        category: "normal",
        description: "Демонстрация",
        application: ["ГигаЧат", "LibreOffice Calc", "ТестМатика"][Number(x.id) % 3],
        activity: "solution",
      },
    });
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-fg-soft">
        <strong className="text-fg">
          {complete ? "Разметка завершена" : "Прогнозы скрыты"} · {samples.length - left.length} из{" "}
          {samples.length}
        </strong>
        <progress
          className="h-1.5 w-28 accent-brand-fill"
          max={samples.length}
          value={samples.length - left.length}
        />
        <span>Попыток · {new Set(samples.map((x) => x.attempt)).size}</span>
        <span>Исключено до отбора · {excluded}</span>
        {demo && (
          <button
            className={button + " ml-auto"}
            onClick={() => {
              setData(example(!complete));
              filter("");
              pick("");
              select("");
            }}
          >
            {complete ? "Попробовать разметку" : "Показать пример отчёта"}
          </button>
        )}
      </div>
      {complete && (
        <>
          <div className={box + " grid grid-cols-2 divide-line sm:grid-cols-4 lg:grid-cols-8 lg:divide-x"}>
            {Object.entries({
              "В расчёте": m.total,
              "Верный класс": pct(m.total ? m.exact / m.total : null),
              "Точность флагов": pct(m.precision),
              Полнота: pct(m.recall),
              F1: pct(m.f1),
              "Ложные тревоги": pct(m.fpr),
              Пропуски: m.fn,
              "Нет решения ИИ": m.abstained,
            }).map(([k, v]) => (
              <div key={k} className="p-3">
                <p className="text-[11px] text-fg-soft">{k}</p>
                <strong className="text-xl">{v}</strong>
              </div>
            ))}
          </div>
          <section className={box + " p-3"}>
            <h2 className="font-semibold">Распознавание источников</h2>
            <div className="overflow-auto">
              <table className="mt-2 w-full whitespace-nowrap text-right">
                <thead className="text-fg-soft">
                  <tr>
                    {[
                      "Источник",
                      "Эталон",
                      "Найдено верно",
                      "Ложные",
                      "Пропуски",
                      "Точность",
                      "Полнота",
                      "F1",
                    ].map((x, i) => (
                      <th key={x} className={"px-2 py-1 font-medium " + (!i ? "text-left" : "")}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {["", ...sources].map((k) => {
                    const r = measure(samples, k);
                    return (
                      <tr key={k} className={"border-t border-line " + (source === k ? "bg-brand/10" : "")}>
                        <td className="p-2 text-left">
                          <button
                            className="font-semibold text-brand-text hover:underline"
                            aria-pressed={source === k}
                            onClick={() => {
                              filter(k);
                              select("");
                            }}
                          >
                            {categories[k] ?? "Любой из четырёх"}
                          </button>
                        </td>
                        {[r.tp + r.fn, r.tp, r.fp, r.fn, pct(r.precision), pct(r.recall), pct(r.f1)].map(
                          (v, j) => (
                            <td
                              key={j}
                              className={
                                "px-2 " + ((j === 2 || j === 3) && v ? "font-semibold text-danger" : "")
                              }
                            >
                              {v}
                            </td>
                          ),
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-fg-soft">
              Без однозначной метки · {m.excluded}. Прочерк означает отсутствие данных. Неуверенный ответ ИИ
              на видимый источник считается пропуском. Распознавание источника не доказывает списывание.
            </p>
          </section>
        </>
      )}
      <div className="grid items-start gap-3 lg:grid-cols-[1fr_1.6fr]">
        {complete ? (
          <section className={box + " min-w-0 p-3"}>
            <h2 className="mb-2 font-semibold">
              Расхождения · {mismatches.length} · {categories[source] ?? "Все категории"}
            </h2>
            <p className="mb-2 text-fg-soft">Ручная оценка → прогноз ИИ</p>
            <div className="max-h-80 space-y-1 overflow-y-auto">
              {mismatches.map((x) => (
                <button
                  key={x.id}
                  onClick={() => select(x.id)}
                  className={
                    (x === current ? picked : button) + " flex w-full flex-wrap justify-between gap-1"
                  }
                >
                  <span>
                    №{x.number} · {time(x.at_ms)}
                  </span>
                  <span>
                    {categories[x.label!]} → {categories[x.predicted!]}
                  </span>
                </button>
              ))}
            </div>
            {!current && (
              <p>
                {!m.total
                  ? "Нет однозначной разметки"
                  : source && !valid.some((x) => x.label === source || x.predicted === source)
                    ? "Для этого источника нет примеров"
                    : "Нет расхождений по фильтру"}
              </p>
            )}
          </section>
        ) : (
          <section className={box + " space-y-3 p-4"}>
            <h2 className="font-semibold">Что видно на экране?</h2>
            <p>
              Оцените активное окно. Ссылки, уведомления и фоновые вкладки пропускайте. Если связь поиска с
              заданием неясна, выберите «Неясно».
            </p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(categories).map(([k, v]) => (
                <button
                  key={k}
                  disabled={busy || current?.id !== ready}
                  onClick={() => pick(k)}
                  className={pending === k ? picked : button}
                >
                  {v}
                </button>
              ))}
            </div>
            <p className="text-fg-soft">
              Оценка фиксируется один раз. После завершения откроются прогнозы и расхождения. Оценка ученика
              не меняется.
            </p>
            <button
              className={picked + " disabled:opacity-50"}
              disabled={!pending || busy || !current || current.id !== ready}
              onClick={() => current && save(current)}
            >
              {busy ? "Сохраняем…" : "Подтвердить и продолжить"}
            </button>
            {failure && (
              <p role="alert" className="text-danger">
                {failure}
              </p>
            )}
          </section>
        )}
        {current && (
          <section className={box + " min-w-0 overflow-hidden max-lg:order-first"}>
            <div className="flex flex-wrap justify-between gap-2 p-3">
              <b>
                Задание №{current.number} · {time(current.at_ms)}
              </b>
              <button
                className="text-brand-text font-semibold"
                aria-pressed={zoom}
                onClick={() => enlarge(!zoom)}
              >
                {zoom ? "Вписать" : "Исходный размер"}
              </button>
              <span>{demo ? "Учебный кадр" : "Попытка · " + current.attempt.slice(-6)}</span>
            </div>
            <div
              className={
                zoom ? "max-h-[70vh] overflow-auto bg-muted" : "grid aspect-video place-items-center bg-muted"
              }
              onLoadCapture={(e) => {
                if (e.target instanceof HTMLImageElement) loaded(current.id);
              }}
            >
              <Shot large={zoom} key={current.media_id} load={() => image(current)} />
            </div>
          </section>
        )}
      </div>
    </>
  );
}
