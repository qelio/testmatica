"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Clock3, UsersRound, ChartColumn, ChevronRight } from "lucide-react";
import { api, assessment, type Exam } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import type { Classroom, Person } from "./class-data";
import { passportStats, route, type Passport, type ExamRef } from "./passport-data";
import { box, field, button, picked, methods, time } from "./types";

const empty: Classroom = { works: [], students: [], rows: [], limited: false, incomplete: false };
type Page = { items: Passport[]; total: number };
type Demo = { history: Classroom; items: Passport[]; exam: Exam };
const percent = (n: number | null) => (n == null ? "—" : Math.round(n * 100) + "%");
const levels = ["", "Базовая", "Средняя", "Высокая"];
const label = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export function PassportDirectory({ item, task, demo }: { item?: string; task?: string; demo?: Demo }) {
  const exams = useLoad(async () => (demo ? [demo.exam] : assessment.exams()));
  const groups = useLoad(async () =>
    demo ? [{ name: "10 А · пример", id: "demo" }] : api<Person[]>("/api/analytics/classes"),
  );
  const [choice, choose] = useState(""),
    [group, pick] = useState("");
  const catalog = exams.data ?? [];
  const exam =
    catalog.find((e) => e.id === choice) ??
    catalog.find((e) => e.items.some((i) => i.id === item)) ??
    catalog.find((e) => e.kind === "ege" && e.subject_name === "Информатика") ??
    catalog[0];
  if (!exam)
    return <p>{exams.error || (!exams.data ? "Загружаем экзамены…" : "В каталоге пока нет экзаменов.")}</p>;
  const gid = group || groups.data?.[0]?.id || "";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Паспорта заданий</h2>
        <select
          aria-label="Экзамен"
          className={field}
          value={exam.id}
          onChange={(e) => choose(e.target.value)}
        >
          {catalog.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
        {!!groups.data?.length && (
          <select aria-label="Класс" className={field} value={gid} onChange={(e) => pick(e.target.value)}>
            {groups.data.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <Link
          className={picked}
          href={
            demo
              ? "/demo-learning/practice"
              : `/dashboard/exams?view=practice&examId=${exam.id}&groupId=${gid}`
          }
        >
          Подобрать работу →
        </Link>
      </div>
      {groups.error && <p>Статистика классов временно недоступна.</p>}
      <Directory key={exam.id + gid} exam={exam} group={gid} task={!choice ? task : undefined} demo={demo} />
    </div>
  );
}
function Directory({ exam, group, task, demo }: { exam: Exam; group: string; task?: string; demo?: Demo }) {
  const history = useLoad(
    async () => demo?.history ?? (group ? api<Classroom>("/api/analytics/classes/" + group) : empty),
  );
  const [number, filter] = useState(""),
    [term, search] = useState(""),
    [offset, move] = useState(0),
    [only, limit] = useState(task);
  const params = new URLSearchParams({ offset: String(offset) });
  if (number) params.set("number", number);
  if (term) params.set("q", term);
  if (only) params.set("task", only);
  return (
    <div className="space-y-3">
      <div className={box + " flex flex-wrap items-center gap-2 p-2"}>
        <select
          className={field + " min-w-0"}
          value={number}
          aria-label="Номер экзамена"
          onChange={(e) => {
            filter(e.target.value);
            move(0);
            limit(undefined);
          }}
        >
          <option value="">Все номера</option>
          {exam.items.map((t) => (
            <option key={t.id} value={t.number}>
              №{t.number} · {t.title}
            </option>
          ))}
        </select>
        <input
          aria-label="Поиск задач"
          maxLength={100}
          placeholder="Номер задачи или фраза из условия"
          className={field + " min-w-0 flex-1 basis-56"}
          value={term}
          onChange={(e) => {
            search(e.target.value);
            move(0);
            limit(undefined);
          }}
        />
        {(only || number || term) && (
          <button
            className={button}
            onClick={() => {
              limit(undefined);
              filter("");
              search("");
              move(0);
            }}
          >
            Показать все
          </button>
        )}
      </div>
      {history.error && <p>Статистика класса временно недоступна.</p>}
      <Results
        key={params.toString()}
        path={"/api/assessment/exams/" + exam.id + "/practice/catalog?" + params}
        history={history.data ?? empty}
        exam={exam}
        offset={offset}
        move={move}
        demo={demo?.items.filter(
          (t) =>
            (!number || t.number === +number) &&
            [String(t.code), t.title, t.excerpt]
              .join(" ")
              .toLowerCase()
              .includes(term.trim().replace(/^№/, "").toLowerCase()),
        )}
      />
    </div>
  );
}
function Results({
  path,
  exam,
  history,
  demo,
  offset,
  move,
}: {
  path: string;
  exam: ExamRef;
  history: Classroom;
  demo?: Passport[];
  offset: number;
  move: (n: number) => void;
}) {
  const { data, error, reload } = useLoad(async () => {
    if (demo) return { items: demo.slice(offset, offset + 30), total: demo.length };
    if (path.includes("&q=")) await new Promise((r) => setTimeout(r, 220));
    return api<Page>(path);
  });
  const [idx, select] = useState(0);
  const stats = useMemo(() => passportStats(history, exam.id), [history, exam]);
  if (error)
    return (
      <p>
        {error}{" "}
        <button className={button} onClick={reload}>
          Повторить
        </button>
      </p>
    );
  if (!data) return <p>Получаем паспорта…</p>;
  const t = data.items[idx] ?? data.items[0];
  if (!t)
    return (
      <p className={box + " p-5"}>По этим условиям задач нет. Попробуйте выбрать другой номер или экзамен.</p>
    );
  const s = stats(t.id, t.number),
    guide = route(exam, t.number);
  const heading = exam.kind === "ege" ? "ЕГЭ" : "ОГЭ";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <b>Задач · {data.total}</b>
        <span className="mr-auto text-fg-soft">Свои и опубликованные · первая сдача каждого ученика</span>
        {data.total > 30 && (
          <>
            <button className={button} disabled={!offset} onClick={() => move(offset - 30)}>
              ←
            </button>
            {offset + 1}–{offset + data.items.length}
            <button className={button} disabled={offset + 30 >= data.total} onClick={() => move(offset + 30)}>
              →
            </button>
          </>
        )}
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(330px,0.9fr)_minmax(0,1.4fr)]">
        <section className={box + " min-w-0 overflow-hidden"}>
          <div className="grid grid-cols-[1fr_54px_48px_14px] gap-2 bg-muted p-3 text-fg-soft">
            <span>Задача</span>
            <span>Верно</span>
            <span>Время</span>
          </div>
          <div className="max-h-80 overflow-y-auto lg:max-h-[640px]">
            {data.items.map((row, i) => {
              const f = stats(row.id, row.number);
              return (
                <button
                  key={row.id + row.number}
                  aria-pressed={t === row}
                  className={
                    "grid w-full grid-cols-[1fr_54px_48px_14px] items-center gap-2 border-t border-line p-3 text-left hover:bg-muted " +
                    (row === t ? "bg-brand/10 text-brand-text" : "")
                  }
                  onClick={() => select(i)}
                >
                  <span className="min-w-0">
                    <span className="text-[11px] text-fg-soft">
                      {heading} №{row.number} · {row.code}
                    </span>
                    <b className="block truncate">{row.title}</b>
                  </span>
                  <b>{percent(f.rate)}</b>
                  <span>
                    {time(f.time)}
                    {f.time && !f.exact ? "*" : ""}
                  </span>
                  <ChevronRight size={14} />
                </button>
              );
            })}
          </div>
          <p className="border-t border-line p-2 text-[11px] text-fg-soft">
            * Ориентир по другим условиям этого номера. Прочерк означает, что данных пока мало.
          </p>
        </section>
        <section className={box + " min-w-0 space-y-4 p-4"}>
          <header className="flex flex-wrap items-center gap-2">
            <b className="rounded-md bg-brand/10 px-2 py-1 text-brand-text">
              {heading} №{t.number}
            </b>
            <span className="mr-auto text-fg-soft">
              {t.topic} · {t.code}
            </span>
            {!demo && (
              <Link className={button} href={"/dashboard/exam-bank/" + t.id}>
                Открыть задачу ↗
              </Link>
            )}
          </header>
          <h3 className="break-words text-base font-semibold">{t.title}</h3>
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            {(
              [
                [UsersRound, "Сдавали", s.count + " уч."],
                [ChartColumn, "Верно", percent(s.rate)],
                [Clock3, "Время", time(s.time)],
                [BookOpen, "Сложность", s.difficulty],
              ] as const
            ).map(([Icon, k, v]) => (
              <div key={k} className="rounded-lg bg-muted p-2.5">
                <span className="flex items-center gap-1 text-fg-soft">
                  <Icon size={13} />
                  {k}
                </span>
                <b className="mt-1 block text-sm">{v}</b>
              </div>
            ))}
          </div>
          <div className="space-y-2">
            <h4 className="font-semibold">Что проверяет задача</h4>
            <div className="flex flex-wrap gap-1">
              {(t.skills.length ? t.skills : [t.topic]).map((x) => (
                <span key={x} className="rounded-md bg-brand/10 px-2 py-1 text-brand-text">
                  {label(x)}
                </span>
              ))}
            </div>
            <span className="block text-[11px] text-fg-soft">
              {t.source === "model"
                ? "Автоматический разбор · ИИ и правила"
                : t.source === "rules"
                  ? "По формулировке условия"
                  : t.source === "author" ? "Разметка редакции" : "По каталогу экзамена"}
              {t.files ? " · Учтено вложений " + t.files : ""}
            </span>
          </div>
          {guide && (
            <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-fg-soft">Возможный способ</p>
                <b>{guide[0]}</b>
              </div>
              <div>
                <p className="mb-1 text-fg-soft">Чем можно воспользоваться</p>
                <b>{guide[1]}</b>
              </div>
            </div>
          )}
          <div className="space-y-2 border-t border-line pt-3">
            <h4 className="font-semibold">Как решал класс</h4>
            <div className="flex h-2 overflow-hidden rounded-full bg-muted">
              <span className="bg-brand" style={{ width: percent(s.graded ? s.correct / s.graded : 0) }} />
            </div>
            <p>
              Полный балл · {s.correct} из {s.graded} проверенных　 Пропуски · {s.omitted}　 Возвраты ·{" "}
              {s.visits ? s.returns + " из " + s.visits : "—"}
            </p>
            <p className="text-fg-soft">
              {s.exact
                ? "Медиана по задаче · " + s.timed + " замеров"
                : s.time
                  ? "Время оценено по этому номеру экзамена"
                  : "Для оценки времени нужно хотя бы пять учеников с замерами"}{" "}
              · Сложность автора · {levels[t.level]}
            </p>
            {(
              [
                ["Инструменты", s.tools],
                ["Способы", s.methods],
              ] as const
            ).map(([k, items]) => (
              <div key={k} className="flex flex-wrap items-center gap-1.5">
                <span className="text-fg-soft">{k}</span>
                {items.length
                  ? items.map(([name, n]) => (
                      <span key={name} className="rounded-md bg-muted px-2 py-1">
                        {methods[name] ?? name} · {n}
                      </span>
                    ))
                  : "Пока нет наблюдений"}
              </div>
            ))}
            <p className="text-[11px] text-fg-soft">
              По доступным наблюдениям. У одного ученика может быть несколько способов.
              {history.limited ? " Учтены 60 последних назначений." : ""}
              {history.incomplete ? " Часть наблюдений недоступна." : ""}
            </p>
          </div>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3 leading-relaxed">
            {t.excerpt}
          </p>
        </section>
      </div>
    </div>
  );
}
