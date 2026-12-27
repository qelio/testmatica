"use client";
import Link from "next/link";
import { useLoad } from "@/lib/hooks";
import { api } from "@/lib/api";
import { DIFFICULTY_LABELS } from "@/lib/format";
import { box, button } from "./types";
type Match = {
  id: string;
  code: number;
  title: string;
  level: 1 | 2 | 3;
  shared: string[];
  changed: boolean;
};
export function SimilarTasks({
  id,
  showEmpty = false,
  back = "",
}: {
  id: string;
  showEmpty?: boolean;
  back?: string;
}) {
  const { data, error, reload } = useLoad(
    () => api<Match[]>("/api/assessment/tasks/" + id + "/similar"),
    [id],
  );
  if (error)
    return (
      <button className={button} onClick={reload}>
        Повторить поиск аналогов
      </button>
    );
  if (!data) return showEmpty ? <p>Ищем похожие задания…</p> : null;
  if (!data.length)
    return showEmpty ? (
      <p>Среди доступных задач этого номера пока нет другого условия с совпадающими навыками.</p>
    ) : null;
  return (
    <section className={box + " p-3 text-xs"}>
      <h3 className="mb-2 font-semibold">Похожие задания · {data.length}</h3>
      <div className="divide-y divide-line">
        {data.map((m) => (
          <Link
            prefetch={false}
            className="block py-2 [overflow-wrap:anywhere] hover:text-brand-text"
            key={m.id}
            href={"/dashboard/exam-bank/" + m.id + back}
          >
            <b className="text-brand-text">№{m.code}</b> {m.title}
            <p className="mt-1 text-[11px] text-fg-soft">
              {DIFFICULTY_LABELS[m.level]} · {m.changed ? "Другой подтип" : "Тот же подтип"} ·{" "}
              {m.shared.join(", ") || "Совпадает номер экзамена"}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
