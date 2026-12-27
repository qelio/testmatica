"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { client, type Frame, type Report, type Task } from "../ai-review/client";
import { Shot } from "../ai-review/detail";
import { box, button, field, picked, day, time } from "./types";

type Attempt = { id: string; model: string; created: string };
type Sample = { report: Report; task: Task; frame: Frame; label?: string };
const base = "/api/proctoring/admin/lab";
import { categories as classes } from "./control-metrics";
export function FrameReview({ demo }: { demo: boolean }) {
  const { data, error } = useLoad(async () =>
    demo
      ? [{ id: "sample", model: "Контрольные кадры", created: "2026-12-10" }]
      : api<Attempt[]>(base + "/attempts"),
  );
  const [id, select] = useState("");
  if (!data || error) return <p className="p-3">{error || "Проверяем доступ к отчётам…"}</p>;
  if (!data.length)
    return (
      <p className="p-3">
        Нет завершённых проверок ваших работ. Для просмотра нужны доступные кадры и действующее согласие.
      </p>
    );
  const current = id || data[0].id;
  return (
    <section className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Проверка распознавания кадров</h1>
        <select
          aria-label="Попытка"
          value={current}
          onChange={(e) => select(e.target.value)}
          className={field}
        >
          {data.map((a) => (
            <option key={a.id} value={a.id}>
              {day(a.created)} · №{a.id.slice(-6)} · {a.model}
            </option>
          ))}
        </select>
      </header>
      <Frames key={current} id={current} demo={demo} />
    </section>
  );
}
function Frames({ id, demo }: { id: string; demo: boolean }) {
  const { data, error } = useLoad(async (): Promise<Sample[]> => {
    if (demo)
      return ["ГигаЧат", "ТестМатика", "LibreOffice Calc", "ГигаЧат"].map((app, i) => ({
        report: { order_id: "sample", attempt_id: "sample" } as Report,
        task: { id: "t", number: 18 } as Task,
        frame: {
          media_id: "frame-18-" + i,
          at_ms: 44000 + i * 15000,
          recording_id: "demo",
          offset_ms: 0,
          width: 1600,
          height: 900,
          observation: {
            application: app,
            category: ["ai_chat", "normal", "normal", "search"][i],
            activity: i === 0 ? "solution" : "request",
            description: [
              "Видно возможное готовое решение.",
              "Открыто задание.",
              "Работа в таблице.",
              "Возможен поиск условия.",
            ][i],
          },
        },
        label: ["ai_chat", "normal", "normal", "ai_chat"][i],
      }));
    const report = await client.report(id);
    return report.tasks.flatMap((t) =>
      (t.reel ?? []).map((frame) => ({ report, task: t, frame, label: t.frame_labels?.[frame.media_id] })),
    );
  });
  const [current, select] = useState(""),
    [subset, filter] = useState("all"),
    [edits, update] = useState<Record<string, string>>({}),
    [busy, start] = useState(false),
    [failure, fail] = useState("");
  if (error || !data) return <p>{error || "Загружаем наблюдения…"}</p>;
  const rows = data.map((x) => ({ ...x, label: edits[x.frame.media_id] ?? x.label })),
    rated = rows.filter((x) => x.label),
    wrong = rated.filter((x) => x.label !== x.frame.observation?.category);
  const shown = subset === "all" ? rows : subset === "missing" ? rows.filter((x) => !x.label) : wrong;
  const chosen = shown.find((x) => x.frame.media_id === current) ?? shown[0];
  async function mark(x: Sample, v: string) {
    start(true);
    fail("");
    try {
      if (!demo)
        await api(base + "/" + x.task.id + "/" + x.frame.media_id, {
          method: "PUT",
          body: { category: v || null },
        });
      update((old) => ({ ...old, [x.frame.media_id]: v }));
    } catch (e) {
      fail(errorText(e));
    } finally {
      start(false);
    }
  }
  return (
    <>
      <div className={box + " flex flex-wrap items-center gap-4 p-3"}>
        <b>Кадров · {rows.length}</b>
        <span>Размечено · {rated.length}</span>
        <span className="text-danger">Расхождения · {wrong.length}</span>
        <span>
          Совпадение категорий ·{" "}
          {rated.length ? Math.round((100 * (rated.length - wrong.length)) / rated.length) + "%" : "—"}
        </span>
        <select
          className={field + " ml-auto"}
          value={subset}
          aria-label="Фильтр кадров"
          onChange={(e) => filter(e.target.value)}
        >
          <option value="all">Все кадры</option>
          <option value="errors">Расхождения</option>
          <option value="missing">Без разметки</option>
        </select>
      </div>
      {chosen ? (
        <div className="grid items-start gap-3 lg:grid-cols-[2fr_1fr]">
          <div className={box + " min-w-0 overflow-hidden"}>
            <div className="flex justify-between gap-2 p-3">
              <b>
                №{chosen.task.number} · {time(chosen.frame.at_ms)}
              </b>
              <span>{demo ? "Вымышленный экран" : "Запись ученика"}</span>
            </div>
            <div className="aspect-video bg-muted">
              <Shot
                key={chosen.frame.media_id}
                load={async () =>
                  demo
                    ? (await import("@/app/demo-ai/screen")).screen(chosen.frame)
                    : client.frame(chosen.report, chosen.frame)
                }
              />
            </div>
            <div className="flex gap-2 overflow-auto p-3">
              {shown.map((x) => (
                <button
                  key={x.frame.media_id}
                  onClick={() => select(x.frame.media_id)}
                  className={x === chosen ? picked : button}
                >
                  {time(x.frame.at_ms)}
                </button>
              ))}
            </div>
          </div>
          <div className={box + " space-y-3 p-4"}>
            <h2 className="text-sm font-semibold">Наблюдение модели</h2>
            <p className="font-medium">
              {chosen.frame.observation?.application || "Источник не определён"} ·{" "}
              {classes[chosen.frame.observation?.category ?? ""] || "—"}
            </p>
            <p className="text-fg-soft">{chosen.frame.observation?.description}</p>
            <h3 className="border-t border-line pt-3 font-semibold">Моя оценка категории</h3>
            <div className="flex flex-wrap gap-2">
              {Object.entries(classes).map(([v, n]) => (
                <button
                  key={v}
                  disabled={busy}
                  onClick={() => void mark(chosen, v)}
                  className={chosen.label === v ? picked : button}
                >
                  {n}
                </button>
              ))}
            </div>
            <button
              className="text-brand-text"
              disabled={busy || !chosen.label}
              onClick={() => void mark(chosen, "")}
            >
              Снять разметку
            </button>
            {failure && <p role="alert">{failure}</p>}
            <p className="text-[11px] leading-relaxed text-fg-soft">
              {demo ? "Демонстрационные данные. " : ""}Показано совпадение только по размеченным кадрам этой
              попытки. Разметка не меняет отчёт и оценку ученика. Обучение отключено.
            </p>
          </div>
        </div>
      ) : (
        <p>{data.length ? "Нет кадров по фильтру" : "Срок хранения кадров истёк или экран не записан."}</p>
      )}
    </>
  );
}
