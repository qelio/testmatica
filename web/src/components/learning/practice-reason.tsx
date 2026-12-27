import { Clock3, Compass, History } from "lucide-react";
import { useState } from "react";
import type { Exam } from "@/lib/api";
import { day, methods, time } from "./types";
import { skills, type Candidate, type Draft } from "./practice-data";
import { nextStep } from "./practice-support";
import guide from "./practice-guide.json";

type Slot = Draft["ranked"][number];
const rate = (x: number | null) => (x == null ? "—" : Math.round(x * 100) + "%");
const levels = ["", "Базовая", "Средняя", "Высокая"];
function Trail({ slot }: { slot: Slot }) {
  const items = slot.recent;
  const earlier = slot.last && !items.includes(slot.last) ? slot.last : null;
  const [pick, set] = useState(-1);
  const selected = items[pick] ?? items.find((t) => t === slot.last) ?? items.at(-1);
  if (!selected) return null;
  const tags = skills(selected.passport);
  return (
    <section className="space-y-1.5">
      <h4 className="flex items-center gap-1 font-semibold">
        <History size={13} />
        {slot.targeted ? "История подтипа" : "История №" + slot.n}
        <span className="ml-auto text-[10px] font-normal text-fg-soft">Первые попытки</span>
      </h4>
      {earlier && (
        <p className="text-[11px] text-fg-soft">
          Основание подбора · {day(new Date(earlier.at).toISOString())} · {rate(earlier.score)}
        </p>
      )}
      <div className="flex gap-1">
        {items.map((t, i) => {
          const color =
            !t.answered || t.score == null
              ? "bg-muted"
              : t.score === 1
                ? "bg-brand/10 text-brand-text"
                : t.score > 0
                  ? "bg-sun/20"
                  : "bg-danger/10";
          const result = !t.answered ? "Пропуск" : t.score == null ? "Ждём" : rate(t.score);
          const date = day(new Date(t.at).toISOString());
          return (
            <button
              type="button"
              key={i}
              aria-pressed={selected === t}
              title={date + " · " + result + " · " + (skills(t.passport).join(", ") || "Без меток")}
              onClick={() => set(i)}
              className={
                "min-w-0 flex-1 rounded-md border py-1 text-[10px] tabular-nums " +
                color +
                (selected === t ? " border-brand-text" : " border-transparent")
              }
            >
              <span className="block truncate">{date}</span>
              <b className="block truncate text-[11px]">{result}</b>
              <span>{time(t.ms)}</span>
              {slot.focus && (
                <span
                  className={
                    "mx-auto mt-0.5 block h-0.5 w-4 rounded-full " +
                    (skills(t.passport).includes(slot.focus) ? "bg-brand-text" : "bg-transparent")
                  }
                />
              )}
            </button>
          );
        })}
      </div>
      {slot.focus && (
        <div className="flex items-center gap-1 text-[10px] text-fg-soft">
          <span className="h-0.5 w-4 rounded-full bg-brand-text" />
          Тот же навык · {slot.focus}
        </div>
      )}
      <div className="text-[11px] text-fg-soft" aria-live="polite">
        {selected.passport && <b className="mr-1 text-fg">{selected.passport.code}</b>}
        {tags.join(", ") || "Навыки не определены"}
        {!selected.firstText && " · повтор условия"}
        {selected.returns != null && " · возвратов " + selected.returns}
        <div>
          {[
            ...new Set([
              ...(selected.tools ?? []),
              ...(selected.correction ? [selected.correction] : (selected.methods ?? [])).map(
                (m) => methods[m] ?? m,
              ),
            ]),
          ].join(" · ")}
        </div>
      </div>
    </section>
  );
}
export function Reason({
  info: x,
  current: t,
  exam,
  timer,
  personal,
  edited,
  count,
}: {
  timer: number;
  personal: boolean;
  edited: boolean;
  count: number;
  info: Slot;
  current: Candidate;
  exam: Pick<Exam, "id" | "kind" | "subject_name">;
}) {
  const c = x.candidates.find((y) => y.task.id === t.id)!;
  const step = nextStep(guide, exam, x);
  return (
    <>
      <section className="space-y-1.5 rounded-lg border border-brand/20 bg-brand/5 p-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-brand-text">
          <Compass size={14} />
          {c.stage}
          <span title={c.timing} className="ml-auto inline-flex items-center gap-1 whitespace-nowrap">
            <Clock3 size={12} />
            {c.minutes} мин
          </span>
        </div>
        <h4 className="text-sm font-semibold">
          №{t.number} · {x.subtype || t.title}
        </h4>
        <p className="text-[11px] text-fg-soft">
          {edited ? "Выбрано вручную" : personal ? "Индивидуальный подбор" : "Номер выбран педагогом"} · В
          варианте №{t.number} × {count}
        </p>
        <p className="text-[11px] leading-relaxed">
          {x.targeted
            ? "По этому подтипу есть история. "
            : x.subtype && x.last
              ? "По этому подтипу нет результата, учтены другие задания номера. "
              : ""}
          {x.focus && <b>Навык · {x.focus}. </b>}
          {x.evidence} {c.rationale}
        </p>
        <div className="grid grid-cols-3 gap-1 border-t border-brand/15 pt-1.5 text-[11px] tabular-nums">
          {[
            [rate(x.rate), "Доля баллов"],
            [x.focus ? x.independent : "—", "Успешных шаблонов"],
            [x.gap == null ? "—" : x.gap, "Дней с попытки"],
          ].map(([value, label]) => (
            <div
              key={label}
              title={
                label === "Успешных шаблонов"
                  ? "Успешные решения на разных шаблонах в разных работах"
                  : undefined
              }
            >
              <p className="text-fg-soft">{label}</p>
              <b>{value}</b>
            </div>
          ))}
        </div>
      </section>
      <Trail slot={x} />
      <div className="space-y-1.5 border-t border-line pt-2">
        <h4 className="font-semibold">
          {t.title} <span className="text-[11px] font-normal text-fg-soft">· {t.code}</span>
        </h4>
        <p className="break-words text-[11px] leading-relaxed text-fg-soft">{t.excerpt}</p>
        <div className="flex flex-wrap gap-1 text-[10px]">
          {skills(t).map((s) => (
            <span
              key={s}
              className={
                "rounded px-1.5 py-0.5 " + (s === x.focus ? "bg-brand/15 text-brand-text" : "bg-muted")
              }
            >
              {s}
            </span>
          ))}
        </div>
        <p className="text-[11px] text-fg-soft">
          {t.mine ? "Моя задача" : "Общий банк"} · {levels[t.level]} ·{" "}
          {c.similar ? "Знакомый шаблон" : "Другой шаблон"}
        </p>
      </div>
      {step && (
        <section className="space-y-1 rounded-lg bg-muted p-2.5 text-[11px]">
          <b>Что проверить с учеником</b>
          <p>{step.probe}</p>
          <details className="pt-1">
            <summary className="cursor-pointer font-medium text-brand-text">
              Методика №{t.number} · {step.title}
            </summary>
            <div className="mt-2 space-y-1.5">
              {step.basis.map((b) => (
                <p key={b.name}>
                  <b>{b.name}</b> · {b.probe}
                </p>
              ))}
              {step.prior.map((p) => (
                <p key={p.name}>
                  <b>Предварительно</b> · {p.probe}
                </p>
              ))}
              <p>
                <b>Типичная ошибка</b> · {step.error}
              </p>
              <p>
                <b>Следующий шаг</b> · {step.transfer}
              </p>
            </div>
          </details>
        </section>
      )}
      <details className="text-[11px] text-fg-soft">
        <summary className="cursor-pointer font-medium">Оценка времени · {c.minutes} мин</summary>
        <p className="mt-1">
          {c.timing}. {t.minutes && "ФИПИ " + guide.year + " · " + t.minutes + " мин. "}Медианы успешных
          решений — ученик {time(x.ms)}, класс по номеру {time(x.base)}. На всю работу отведено {timer} мин.
          Отдельного таймера на задание нет.
        </p>
      </details>
    </>
  );
}
