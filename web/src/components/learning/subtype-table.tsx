"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { box, field, time } from "./types";
import { followUp } from "./exam-links";
import { subtypeStats, type SubtypeFact } from "./subtype-stats";

export function SubtypeTable({
  groupId,
  examId,
  facts,
  personal = false,
}: {
  groupId: string;
  examId: string;
  facts: SubtypeFact[];
  personal?: boolean;
}) {
  const rows = useMemo(() => subtypeStats(facts), [facts]);
  const [n, set] = useState(0),
    [only, filter] = useState(false);
  const numbers = [...new Set(rows.map((r) => r.number))];
  const active = numbers.includes(n) ? n : 0;
  const shown = rows.filter((r) => (!active || r.number === active) && (!only || r.recipients.length));
  return (
    <section className={box + " overflow-hidden tabular-nums"}>
      <header className="flex flex-wrap items-center gap-3 p-3">
        <h2 className="mr-auto font-semibold">
          Результаты по подтипам{" "}
          <span className="ml-1 font-normal text-fg-soft">
            {shown.length} из {rows.length}
          </span>
        </h2>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="accent-brand"
            checked={only}
            onChange={(e) => filter(e.target.checked)}
          />
          С ошибками или пропусками в последней работе
        </label>
        <select
          aria-label="Номер задания"
          className={field}
          value={active}
          onChange={(e) => set(+e.target.value)}
        >
          <option value="0">Все номера</option>
          {numbers.map((v) => (
            <option key={v} value={v}>
              №{v}
            </option>
          ))}
        </select>
      </header>
      {shown.length ? (
        <div className="max-h-[55vh] overflow-auto">
          <table className="w-full whitespace-nowrap text-right text-xs [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
            <thead className="sticky top-0 bg-muted text-fg-soft">
              <tr>
                <th className="text-left">№</th>
                <th className="text-left">Подтип</th>
                {!personal && <th>Ученики</th>}
                <th>Верно</th>
                <th>Пропуски</th>
                <th>Без оценки</th>
                <th>Медиана</th>
                <th>Динамика</th>
                <th>Повторение</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.number + "|" + r.subtype} className="border-t border-line hover:bg-muted/50">
                  <td className="text-left font-semibold">{r.number}</td>
                  <td className="max-w-72 whitespace-normal text-left">
                    {r.subtype ? r.subtype[0].toUpperCase() + r.subtype.slice(1) : "Подтип не определён"}
                  </td>
                  {!personal && <td>{r.people}</td>}
                  <td>
                    <span className="text-fg-soft">
                      {r.right} / {r.graded}
                    </span>
                    <b className="ml-2 inline-block w-10">
                      {r.graded ? Math.round((100 * r.right) / r.graded) + "%" : "—"}
                    </b>
                  </td>
                  <td>{r.skipped}</td>
                  <td>{r.pending}</td>
                  <td>{time(r.median)}</td>
                  <td
                    title={"Учеников для сравнения · " + r.pairs}
                    className={
                      r.delta == null || !r.delta
                        ? "text-fg-soft"
                        : r.delta > 0
                          ? "text-brand-text"
                          : "text-danger"
                    }
                  >
                    {r.delta == null ? "—" : (r.delta > 0 ? "+" : "") + r.delta + " п. п."}
                  </td>
                  <td>
                    {r.recipients.length ? (
                      <Link
                        className="inline-flex items-center gap-1 font-medium text-brand-text hover:underline"
                        href={followUp(groupId, examId, r.number, r.recipients, r.subtype)}
                      >
                        {" "}
                        {r.subtype ? "Создать работу" : "По номеру"}
                        {!personal && " · " + r.recipients.length}
                        <ArrowUpRight size={13} />
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="p-3 text-fg-soft">Подходящих решений нет.</p>
      )}
      <footer className="space-y-1 border-t border-line px-3 py-2 text-[11px] text-fg-soft">
        <p>
          Доля верных рассчитана по оценённым ответам. Динамика сравнивает две равные части истории, от
          четырёх оценённых работ на ученика.
        </p>
        <p>
          В новую работу попадут ученики с ошибкой или пропуском в последней работе по подтипу. Перед выдачей
          можно изменить список.
        </p>
      </footer>
    </section>
  );
}
