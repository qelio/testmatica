import { useState } from "react";
import { box, button, day, time, title, type Item, type Row } from "./types";
import { summary, peerComparison, type Entry } from "./profile-data";
const pct = (v: number | null) => (v == null ? "—" : Math.round(v) + "%");
const diff = (v: number | null, suffix = "%") =>
  v == null ? "—" : (Math.round(v) > 0 ? "+" : "") + Math.round(v) + suffix;
type Props = {
  rows: Row[];
  byRow: Map<string, Entry[]>;
  span: number;
  staff: boolean;
  open: (r: Row, t: Item) => void;
};
export function Periods({ rows, byRow, span, staff, open }: Props) {
  const [p, set] = useState(0);
  const total = Math.ceil(rows.length / 20);
  const page = Math.min(p, total - 1);
  const visible = rows
    .slice()
    .reverse()
    .slice(page * 20, page * 20 + 20);
  return (
    <section className={box + " min-w-0 overflow-hidden"}>
      <header className="flex flex-wrap items-center justify-between gap-2 p-3">
        <h3 className="font-semibold">Результаты по работам · {rows.length}</h3>
        <div className="flex flex-wrap gap-3 text-[11px]">
          {span > 0 && (
            <>
              <span className="flex gap-2">
                <i className="w-1 rounded bg-brand" />
                Сейчас · {day(rows.at(-span)!.at)} – {day(rows.at(-1)!.at)}
              </span>
              <span className="flex gap-2">
                <i className="w-1 rounded bg-sky" />
                Раньше · {day(rows.at(-span * 2)!.at)} – {day(rows.at(-span - 1)!.at)}
              </span>
            </>
          )}
        </div>
      </header>
      <div className="max-h-[520px] overflow-auto">
        <table className="w-full whitespace-nowrap text-right text-[11px]">
          <thead className="sticky top-0 z-10 bg-surface text-fg-soft">
            <tr>
              {[
                "Работа",
                "Верно",
                "Доля верных",
                "Время¹",
                "Медиана",
                "Возвр.",
                ...(staff ? ["К классу, п. п.", "Время к классу"] : []),
                "Разобрать ошибки",
              ].map((x, i) => (
                <th
                  key={x}
                  className={"px-3 py-2 font-medium " + (!i ? "sticky left-0 bg-surface text-left" : "")}
                >
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => {
              const items = byRow.get(row.id)!;
              const s = summary(items),
                peers = peerComparison(items);
              const recent = page * 20 + i;
              const missed = items.filter((e) => e.task.correct === false);
              return (
                <tr key={row.id} className="border-t border-line hover:bg-muted">
                  <td className="sticky left-0 max-w-48 bg-surface p-2 text-left">
                    <span
                      className={
                        "block truncate border-l-[3px] pl-2 " +
                        (recent < span ? "border-brand" : recent < 2 * span ? "border-sky" : "border-line")
                      }
                      title={row.name}
                    >
                      {row.name} · {row.number}
                      <br />
                      <span className="text-fg-soft">{day(row.at)}</span>
                    </span>
                  </td>
                  <td className="px-3">{s.graded ? s.right + " / " + s.graded : "—"}</td>
                  <td className="px-3">
                    <div className="flex min-w-28 items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-brand"
                          style={{ width: (s.rate ?? 0) + "%" }}
                        />
                      </div>
                      <b className="w-9">{pct(s.rate)}</b>
                    </div>
                  </td>
                  <td className="px-3" title={"Замеры · " + s.timed + " из " + s.count}>
                    {s.timed
                      ? time(items.reduce((a, e) => a + (e.duration ?? 0), 0)) +
                        (s.timed < s.count ? "*" : "")
                      : "—"}
                  </td>
                  <td className="px-3">{time(s.typical)}</td>
                  <td className="px-3">{s.returns ?? "—"}</td>
                  {staff && (
                    <>
                      <td className="px-3" title={"Сопоставлено заданий · " + peers.graded}>
                        {diff(peers.delta, "")}
                      </td>
                      <td className="px-3" title={"Сопоставлено заданий · " + peers.timed}>
                        {diff(peers.speed)}
                      </td>
                    </>
                  )}
                  <td className="px-3">
                    <div className="flex max-w-56 flex-wrap justify-end gap-1">
                      {missed.map(({ task }) => (
                        <button
                          key={task.id}
                          title={task.title}
                          className="max-w-32 truncate rounded bg-danger/10 px-2 py-1 text-danger hover:underline"
                          onClick={() => open(row, task)}
                        >
                          {title(task)}
                        </button>
                      ))}
                      {!missed.length && (
                        <span className="text-fg-soft">
                          {s.graded ? "Нет среди оценённых" : "Нет оценок"}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-line p-3 text-[11px] text-fg-soft">
        <span className="mr-auto">
          ¹ Сумма замеров в минутах и секундах. Звёздочкой отмечено неполное время. Нажмите номер ошибки для
          разбора.
        </span>
        {total > 1 && (
          <>
            <button className={button} disabled={!page} onClick={() => set(page - 1)}>
              Новее
            </button>
            {page + 1} / {total}
            <button className={button} disabled={page + 1 === total} onClick={() => set(page + 1)}>
              Старше
            </button>
          </>
        )}
      </footer>
    </section>
  );
}
