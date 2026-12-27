"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import { time, median, button, box, picked } from "./types";
import type { TrainingBatch } from "./practice-history";

export type ResultCell = {
  student: string;
  name: string;
  number: number;
  answered: boolean;
  credit: number;
  skills: string[];
  ms: number | null;
};
export type Repeat = { number: number; students: string[]; group: string; exam: string };

export function ResultPane({ batch, repeat }: { batch: TrainingBatch; repeat: (choice: Repeat) => void }) {
  const { data, error, reload } = useLoad(
    async () => batch.results ?? (await api<ResultCell[]>("/api/assessment/practice-history/" + batch.id)),
  );
  const [number, pick] = useState(0);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button className={button} onClick={reload}>
          Обновить
        </button>
      </p>
    );
  if (!data) return <p role="status">Собираем результаты первых попыток…</p>;
  if (!data.length)
    return <p className="text-fg-soft">Разбор по номерам появится после проверки первых попыток.</p>;
  const unique = new Set<string>();
  const byNumber = new Map<number, ResultCell[]>();
  for (const t of data) {
    const key = t.student + "|" + t.number;
    if (unique.has(key)) continue;
    unique.add(key);
    if (!byNumber.has(t.number)) byNumber.set(t.number, []);
    byNumber.get(t.number)!.push(t);
  }
  const rows = [...byNumber]
    .map(([n, items]) => {
      const mistakes = items.filter((t) => t.credit < 1);
      const skips = items.filter((t) => !t.answered);
      const ms = median(items.filter((t) => t.answered && t.ms && t.ms > 0).map((t) => t.ms));
      return { n, items, mistakes, skips, ms };
    })
    .sort((a, b) => a.n - b.n);
  const chosen =
    rows.find((r) => r.n === number) ?? [...rows].sort((a, b) => b.mistakes.length - a.mistakes.length)[0];
  const display = chosen.items
    .slice()
    .sort((a, b) => a.credit - b.credit || a.name.localeCompare(b.name, "ru"));
  return (
    <section className={box + " space-y-2 p-3"}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h4 className="font-semibold">Результаты по номерам</h4>
        <span className="text-[11px] text-fg-soft">Полный балл / проверенные первые попытки</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {rows.map((r) => (
          <button
            key={r.n}
            aria-pressed={r === chosen}
            onClick={() => pick(r.n)}
            className={
              "min-w-16 rounded-lg border px-2 py-1 text-left text-[11px] " +
              (r === chosen ? "border-brand-text bg-brand/10" : "border-line hover:bg-muted")
            }
          >
            <span className="font-semibold">№{r.n}</span>{" "}
            <span className="ml-1 tabular-nums text-fg-soft">
              {r.items.length - r.mistakes.length}/{r.items.length}
            </span>
            <div className="mt-1 flex h-1 overflow-hidden rounded-full bg-sun/40">
              <div
                className="bg-brand"
                style={{ width: (100 * (r.items.length - r.mistakes.length)) / r.items.length + "%" }}
              />
              <div
                className="ml-auto bg-fg-soft/35"
                style={{ width: (100 * r.skips.length) / r.items.length + "%" }}
              />
            </div>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <b>№{chosen.n}</b>
        <span>Неполный балл · {chosen.mistakes.length - chosen.skips.length}</span>
        <span>Пропуск · {chosen.skips.length}</span>
        <span>Медиана времени · {time(chosen.ms)}</span>
        {chosen.mistakes.length > 0 && (
          <button
            className={picked + " ml-auto text-[11px]"}
            onClick={() =>
              repeat({
                number: chosen.n,
                students: chosen.mistakes.map((t) => t.student),
                group: batch.group_id,
                exam: batch.exam_id,
              })
            }
          >
            Подобрать повторение · {chosen.mistakes.length}
          </button>
        )}
      </div>
      <div className="grid max-h-40 gap-x-3 overflow-y-auto md:grid-cols-2">
        {display.map((t) => (
          <div key={t.student} className="flex items-center gap-2 border-t border-line py-1 text-[11px]">
            <span className="w-28 shrink-0 truncate" title={t.name}>
              {t.name}
            </span>
            <b
              className={
                "w-14 shrink-0 " +
                (!t.answered ? "text-fg-soft" : t.credit === 1 ? "text-brand-text" : "text-danger")
              }
            >
              {t.answered ? Math.round(t.credit * 100) + "%" : "Пропуск"}
            </b>
            <span className="min-w-0 flex-1 truncate text-fg-soft" title={t.skills.join(", ")}>
              {t.skills.join(", ") || "Без меток"}
            </span>
            <span className="tabular-nums">{time(t.ms)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
