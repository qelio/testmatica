"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Markdown } from "../markdown";
import { Modal } from "../ui";
import { box, button, field } from "./types";
import { Reason } from "./practice-reason";
import { replacements, type variant } from "./practice-support";
import type { BuilderSettings } from "./practice-data";
import { assessment, type Exam } from "@/lib/api";

type Row = ReturnType<typeof variant> & { problem: string };
type Props = {
  rows: Row[];
  exam: Pick<Exam, "id" | "kind" | "subject_name"> & Partial<Pick<Exam, "items">>;
  settings: BuilderSettings;
  disabled?: string[];
  toggle?: (id: string) => void;
  replace?: (row: Row, i: number, id: string) => void;
  regenerate?: (row: Row) => void;
  demo?: boolean;
};
const levels = ["", "Базовый", "Средний", "Сложный"];
const tones = ["", "bg-brand/10 text-brand-text", "bg-sun/20 text-fg", "bg-grape/15 text-fg"];
function explain(slot: Row["slots"][number]) {
  if (!slot.last) return "Пока нет проверенных решений. Это задание поможет определить начальный уровень.";
  if (!slot.last.answered) return "В прошлый раз ответа не было. Дадим ещё одну попытку с новым условием.";
  if (slot.wrong) return slot.evidence;
  if (slot.reason === "Темп")
    return "В прошлый раз решение заняло много времени. Это задание поможет потренировать скорость.";
  if (slot.reason === "Повторение")
    return "После последнего решения прошло " + slot.gap + " дн. Пора повторить тему.";
  return slot.evidence;
}

export function PracticeMatrix({ rows, exam, settings, disabled, toggle, replace, regenerate, demo }: Props) {
  const [selected, select] = useState<{ person: string; position: number } | null>(null);
  const active = rows.find((r) => r.person.id === selected?.person);
  const position = selected?.position ?? 0;
  const task = active?.tasks[position];
  const slot = active?.slots[position];
  const numbers = Array.from(
    {
      length: Math.max(
        exam.kind === "oge" ? 16 : 27,
        ...(exam.items ?? []).map((t) => t.number),
        ...settings.allowed,
      ),
    },
    (_, i) => i + 1,
  );
  const choices =
    active && task && replace
      ? replacements(active, position, settings)
          .filter((s) => s.n === task.number)
          .flatMap((s) => s.candidates.map((c) => c.task))
      : [];
  const reason = slot?.candidates.find((c) => c.task.id === task?.id);
  const edited = task?.id !== active?.assigned[position]?.candidates[0]?.task.id;
  return (
    <section className={box + " min-w-0 overflow-hidden"}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <b>Варианты учеников · {rows.length}</b>
        <span className="text-[11px] text-fg-soft">
          Нажмите на уровень, чтобы увидеть задание и причину выбора
        </span>
      </div>
      <div className="max-h-[60vh] overflow-auto">
        <table
          aria-label="Варианты по номерам экзамена"
          className="w-full border-separate border-spacing-0 text-center text-[11px] tabular-nums"
        >
          <thead className="sticky top-0 z-20 bg-muted">
            <tr>
              <th className="sticky left-0 z-10 bg-muted px-3 py-2 text-left">Ученик</th>
              {numbers.map((n) => (
                <th
                  key={n}
                  title={exam.items?.find((i) => i.number === n)?.title}
                  className={
                    "min-w-5 border-l border-line px-0.5 py-2 " +
                    (settings.allowed.includes(n) ? "bg-brand/10 text-brand-text" : "text-fg-soft")
                  }
                >
                  {n}
                </th>
              ))}
              <th className="px-2">Задач</th>
              <th className="px-2">Мин</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = row.person.id;
              const included = !disabled?.includes(id);
              return (
                <tr key={id} className={"group hover:bg-muted/50 " + (!included ? "text-fg-soft" : "")}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 min-w-36 max-w-56 border-t border-line bg-surface px-2 py-2 text-left text-xs font-medium group-hover:bg-muted"
                  >
                    <label className="flex items-center gap-2">
                      {toggle && (
                        <input
                          className="accent-brand"
                          type="checkbox"
                          checked={included}
                          onChange={() => toggle(id)}
                        />
                      )}
                      <span className="truncate" title={row.person.name}>
                        {row.person.name}
                      </span>
                    </label>
                    {row.problem && <div className="mt-1 text-[10px] text-danger">{row.problem}</div>}
                  </th>
                  {numbers.map((n) => {
                    const matches = row.tasks.flatMap((t, i) => (t.number === n ? [i] : []));
                    const i = matches[0];
                    const t = row.tasks[i];
                    const mixed = matches.some((j) => row.tasks[j].level !== t?.level);
                    const label = t ? (mixed ? "Разные" : levels[t.level]) : "";
                    return (
                      <td key={n} className="border-l border-t border-line p-0.5">
                        {t ? (
                          <button
                            className={
                              "block min-h-7 w-full whitespace-nowrap rounded-md px-1 font-medium hover:ring-1 hover:ring-brand-text " +
                              (!included || mixed ? "bg-muted" : tones[t.level])
                            }
                            aria-label={
                              row.person.name + ", №" + n + ", " + label + ", заданий " + matches.length
                            }
                            title={matches
                              .map((j) => "#" + row.tasks[j].code + " · " + levels[row.tasks[j].level])
                              .join("\n")}
                            onClick={() => select({ person: id, position: i })}
                          >
                            {label}
                            {matches.length > 1 && " ×" + matches.length}
                          </button>
                        ) : (
                          <span className="text-fg-soft/40">–</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="border-t border-line px-2">{row.tasks.length}</td>
                  <td
                    className={
                      "border-t border-line px-2 " +
                      (row.minutes > settings.minutes ? "font-bold text-danger" : "")
                    }
                  >
                    {row.minutes}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="p-3">Никого не нашли</p>}
      </div>
      {active && task && slot && (
        <Modal
          compact
          wide
          open
          onClose={() => select(null)}
          title={active.person.name + " · №" + task.number}
        >
          <div className="max-h-[70vh] space-y-3 overflow-auto text-xs">
            {active.tasks.filter((t) => t.number === task.number).length > 1 && (
              <div className="flex flex-wrap gap-1">
                {active.tasks.map(
                  (t, i) =>
                    t.number === task.number && (
                      <button
                        key={t.id}
                        className={
                          button +
                          (i === position
                            ? " bg-muted font-semibold text-brand-text ring-1 ring-brand-text"
                            : "")
                        }
                        aria-pressed={i === position}
                        onClick={() => select({ person: active.person.id, position: i })}
                      >
                        {i + 1}. {levels[t.level]} · {t.code}
                      </button>
                    ),
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-sm">{task.title}</b>
              <span className="font-semibold text-brand-text">№{task.code}</span>
              <span className={"rounded-md px-2 py-1 " + tones[task.level]}>{levels[task.level]}</span>
              <span className="text-fg-soft">{slot.minutes} мин</span>
            </div>
            {slot.subtype && <p>Подтип · {slot.subtype}</p>}
            <div className="space-y-1 rounded-lg bg-muted p-3 leading-relaxed">
              <b>Почему это задание</b>
              <p>
                {edited
                  ? "Вы выбрали это задание вручную. "
                  : settings.subtypes[task.number]?.length
                    ? "Вы задали подтипы для №" + task.number + ". "
                    : settings.distribution === "common"
                      ? "Вы включили №" + task.number + " в работу. "
                      : ""}
                {explain(slot)} {slot.last?.answered && reason?.rationale}
              </p>
            </div>
            <Statement key={"statement-" + task.id} task={task} demo={demo} />
            {!demo && (
              <Link
                className="inline-block font-medium text-brand-text"
                target="_blank"
                rel="noopener"
                href={"/dashboard/exam-bank/" + task.id}
              >
                Открыть задание целиком ↗
              </Link>
            )}
            {replace && (
              <details className="border-t border-line pt-2">
                <summary className="cursor-pointer font-medium text-brand-text">Заменить задание</summary>
                <select
                  className={field + " mt-2 w-full"}
                  aria-label="Другое задание этого номера"
                  value={task.id}
                  onChange={(e) => replace(active, position, e.target.value)}
                >
                  {choices.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} · {levels[t.level]} · {t.subtype || t.title}
                    </option>
                  ))}
                </select>
                {choices.length < 2 && <p className="mt-1 text-fg-soft">Других подходящих условий нет.</p>}
                {active.changes > 0 && regenerate && (
                  <button
                    className="mt-2 text-brand-text"
                    onClick={() => {
                      regenerate(active);
                      select(null);
                    }}
                  >
                    Вернуть исходный вариант ученика
                  </button>
                )}
              </details>
            )}
            <details className="border-t border-line pt-2" key={task.id}>
              <summary className="cursor-pointer text-fg-soft">История решений и подробности подбора</summary>
              <div className="mt-2 space-y-2">
                <Reason
                  info={slot}
                  current={task}
                  exam={exam}
                  timer={settings.minutes}
                  personal={settings.distribution === "individual"}
                  edited={edited}
                  count={active.tasks.filter((t) => t.number === task.number).length}
                />
              </div>
            </details>
          </div>
        </Modal>
      )}
    </section>
  );
}

// В подборке возвращаются только первые 450 символов. Загружаем условие
// открытой задачи отдельно, чтобы не обрезать таблицу или формулу.
function Statement({ task, demo }: { task: Row["tasks"][number]; demo?: boolean }) {
  const [text, setText] = useState<string | null>(() =>
    demo || Array.from(task.excerpt).length < 450 ? task.excerpt : null,
  );
  useEffect(() => {
    if (text !== null) return;
    let active = true;
    assessment.task(task.id).then(
      (full) => {
        if (active) setText(full.statement);
      },
      () => {
        if (active) setText("");
      },
    );
    return () => {
      active = false;
    };
  }, [task.id, text]);
  if (text === null) return <p role="status">Загружаем условие…</p>;
  if (!text) return <p role="status">Не удалось загрузить условие. Откройте задачу в банке.</p>;
  return (
    <div className="practice-statement overflow-x-auto break-words [&_th]:bg-muted [&_td]:align-top">
      <Markdown text={text} compact />
    </div>
  );
}
