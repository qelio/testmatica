"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpenCheck, ChevronRight, RefreshCw, Paperclip } from "lucide-react";
import { api, assessment } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import { Markdown } from "@/components/markdown";
import { Pager } from "@/components/pager";
import { DIFFICULTY_LABELS } from "@/lib/format";
import { box, button, field, picked } from "./types";
import guide from "./practice-guide.json";
import { SimilarTasks } from "./similar-tasks";
const endpoint = "/api/assessment/admin/bank-quality";
type Entry = {
  type: string;
  id: string;
  code: number;
  title: string;
  kind: string;
  n: number;
  level: 1 | 2 | 3;
  state: string;
  source: string;
  skills: string[];
  files: number;
  flags: string[];
  pending: boolean;
  edition: string | null;
  family: string;
  duplicate?: string;
  stats: null | {
    count: number;
    compared: number;
    percent: number | null;
    gap: number | null;
    seconds: number | null;
  };
};
type Report = { total: number; rows: Entry[]; model: boolean };
const names: Record<string, string> = {
  author: "Редакция",
  model: "Модель",
  rules: "Правила",
  catalog: "Каталог",
};
const state: Record<string, string> = {
  published: "Публичное",
  private: "Личное",
  pending: "Модерация",
  rejected: "Отклонено",
};
const exams: Record<string, string> = { ege: "ЕГЭ", oge: "ОГЭ" };
const pageSize = 14;
function Preview({ row, copies }: { row: Entry; copies: Entry[] }) {
  const { data, error, reload } = useLoad(() => assessment.task(row.id), [row.id]);
  const source = guide.numbers[(row.kind[0] + row.n) as keyof typeof guide.numbers];
  const stats = row.stats;
  const [part, choose] = useState(0);
  return (
    <aside id="bank-entry" className="min-w-0 scroll-mt-24 space-y-3">
      <button
        className={button + " xl:hidden"}
        onClick={() => document.getElementById("bank-list")?.scrollIntoView()}
      >
        ↑ К списку задач
      </button>
      <section className={box + " space-y-2.5 p-3"}>
        <div className="flex items-center justify-between gap-2">
          <b className="text-brand-text">
            {row.n ? exams[row.kind] + " №" + row.n : "Вне экзамена"} · {row.code}
          </b>
          <Link
            className="inline-flex items-center gap-1 font-medium text-brand-text hover:underline"
            href={"/dashboard/tasks/" + row.id}
          >
            В банк <ChevronRight size={13} />
          </Link>
        </div>
        <h2 className="text-sm font-semibold wrap-anywhere">{row.title}</h2>
        <div className="flex flex-wrap gap-1">
          {row.skills.map((s) => (
            <span className="rounded-md bg-brand/10 px-2 py-1 text-brand-text" key={s}>
              {s}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {["Паспорт", "Условие", "Разбор", "Аналоги"].map((x, i) => (
            <button key={x} className={i === part ? picked : button} onClick={() => choose(i)}>
              {x}
            </button>
          ))}
        </div>
        {part === 0 ? (
          <>
            <dl className="grid grid-cols-2 gap-2 border-y border-line py-2 text-[11px]">
              {[
                ["Подтип", /^[0-9a-f]{10}$/.test(row.family) ? "По структуре текста" : row.family],
                ["Источник", names[row.source] || row.source],
                [
                  "Надёжность разметки",
                  !row.skills.length
                    ? "Нет разметки"
                    : row.flags.some((f) => f.includes("формат") || f.includes("импорта"))
                      ? "Нужна сверка"
                      : row.source === "author"
                        ? "Задана при создании"
                        : "Предварительная",
                ],
                [
                  "Режим проверки",
                  row.type === "long"
                    ? "Проверяет учитель"
                    : row.type === "code"
                      ? "Тесты Python"
                      : row.type === "robot"
                        ? "Поля Робота"
                        : "Автоматически",
                ],
                ["Уровень", DIFFICULTY_LABELS[row.level]],
                ["Публикация", state[row.state]],
                ["Файлов", row.files],
                ["Ориентир", source ? source.minutes + " мин" : "—"],
                ["Первых решений", stats?.count ?? 0],
                ["Доля баллов", stats?.percent != null ? stats.percent + "%" : "—"],
                ["Медиана верных", stats?.seconds ? stats.seconds + " с" : "—"],
                [
                  "Разница по сложности",
                  stats?.gap != null ? (stats.gap > 0 ? "+" : "") + stats.gap + " п. п." : "—",
                ],
              ].map(([label, v]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-fg-soft">{label}</dt>
                  <dd className="mt-0.5 font-medium wrap-anywhere">{v}</dd>
                </div>
              ))}
            </dl>
            {source && (
              <>
                <p>
                  <b>Типичная ошибка по номеру</b>
                  <br />
                  {source.error}
                </p>
                <p>
                  <b>Как проверить перенос</b>
                  <br />
                  {source.transfer}
                </p>
                <p className="text-fg-soft">
                  Основы ·{" "}
                  {source.base.map((k) => guide.skills[k as keyof typeof guide.skills].name).join(", ")}
                </p>
              </>
            )}
            <details className="text-[11px] text-fg-soft">
              <summary className="cursor-pointer">
                Как считается сложность · сравнений {stats?.compared ?? 0}
              </summary>
              <p className="mt-2">
                Берём первое проверенное решение каждого ученика. Доля баллов и медиана времени видны от пяти
                наблюдений. Для сравнения нужны 10 учеников с историей от пяти других задач этого экзамена.
                Плюс означает снижение результата на этом задании. Для малой выборки разницу сглаживаем.
              </p>
            </details>
          </>
        ) : part === 3 ? (
          <SimilarTasks id={row.id} showEmpty />
        ) : error ? (
          <button className={button} onClick={reload}>
            Обновить задание
          </button>
        ) : data ? (
          <div className="max-h-[55vh] overflow-auto wrap-anywhere">
            <Markdown text={part === 1 ? data.statement : data.explanation || "Разбор пока не заполнен."} />
          </div>
        ) : (
          "Загружаем задание…"
        )}
        {copies.length > 0 && (
          <div className="flex flex-wrap gap-2">
            То же условие
            {copies.map((r) => (
              <Link className="text-brand-text underline" key={r.id} href={"/dashboard/tasks/" + r.id}>
                №{r.code}
              </Link>
            ))}
          </div>
        )}
        {row.flags.map((s) => (
          <p className="rounded-lg bg-sun/10 px-2 py-1 text-fg" key={s}>
            {s}
          </p>
        ))}
      </section>
    </aside>
  );
}
function Dashboard({ report, reload }: { report: Report; reload: () => void }) {
  const [kind, pick] = useState("ege"),
    [n, num] = useState(0),
    [filter, setFilter] = useState(""),
    [query, search] = useState(""),
    [page, move] = useState(0),
    [id, focus] = useState(""),
    [message, tell] = useState(""),
    [busy, setBusy] = useState(false);
  const rows = report.rows;
  const base = useMemo(() => rows.filter((r) => kind === "all" || r.kind === kind), [rows, kind]);
  const flags = useMemo(() => [...new Set(rows.flatMap((r) => r.flags))].sort(), [rows]);
  const matched = useMemo(
    () =>
      base
        .filter(
          (r) =>
            (!filter ||
              (filter === "issues"
                ? r.flags.length
                : filter === "new"
                  ? r.edition
                  : filter === "files"
                    ? r.files
                    : filter === "checked"
                      ? r.stats?.gap != null
                      : r.flags.includes(filter))) &&
            [r.title, r.family, r.code, ...r.skills]
              .join(" ")
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
        )
        .sort((a, b) => a.n - b.n || b.code - a.code),
    [base, filter, query],
  );
  const filtered = useMemo(() => matched.filter((r) => !n || r.n === n), [matched, n]);
  const data = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const current = data.find((r) => r.id === id) ?? data[0];
  const eligible = filtered.filter((r) => r.source !== "author" && r.n && !r.pending).slice(0, 100);
  function reset() {
    move(0);
    focus("");
    tell("");
  }
  async function check(model: boolean) {
    setBusy(true);
    try {
      const result = await api<{ updated: number; queued: number }>(endpoint + "/recheck", {
        method: "POST",
        body: { ids: eligible.map((r) => r.id), model },
      });
      tell("Обновлено " + result.updated + " · отправлено модели " + result.queued);
      reload();
    } catch (e) {
      tell(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-[1580px] space-y-3 pb-5 text-xs tabular-nums text-fg">
      <header className="flex flex-wrap items-center gap-2">
        <BookOpenCheck size={22} className="text-brand-text" />
        <div className="mr-auto">
          <h1 className="text-lg font-semibold">Качество банка</h1>
          <p className="text-[11px] text-fg-soft">
            Информатика · {rows.length} из {report.total} задач платформы
          </p>
        </div>
        <Link className={button} href="/dashboard/ai-lab">
          Лаборатория ИИ
        </Link>
        <button className={button} onClick={reload} aria-label="Обновить банк">
          <RefreshCw size={14} />
        </button>
      </header>
      <section className={box + " space-y-2.5 p-3"}>
        <div className="flex flex-wrap gap-1">
          {[
            ["ege", "ЕГЭ"],
            ["oge", "ОГЭ"],
            ["", "Без номера"],
            ["all", "Вся информатика"],
          ].map(([k, label]) => (
            <button
              key={k}
              className={kind === k ? picked : button}
              onClick={() => {
                pick(k);
                num(0);
                setFilter("");
                search("");
                reset();
              }}
            >
              {label} · {k === "all" ? rows.length : rows.filter((r) => r.kind === k).length}
            </button>
          ))}
        </div>
        {exams[kind] && (
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: kind === "ege" ? 28 : 17 }, (_, i) => {
              const entries = i ? matched.filter((t) => t.n === i) : matched;
              const count = entries.filter((t) => t.flags.length).length;
              return (
                <button
                  key={i}
                  title={entries.length + " задач · замечаний к задачам " + count}
                  onClick={() => {
                    num(i);
                    reset();
                  }}
                  className={
                    "relative min-w-9 flex-1 rounded-lg border px-1 py-1.5 " +
                    (i === n ? "border-brand bg-brand text-on-brand" : "border-line hover:bg-muted")
                  }
                >
                  <b>{i || "Все"}</b>
                  <span className="block text-[10px] opacity-80">{entries.length}</span>
                  {count > 0 && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-sun" />}
                </button>
              );
            })}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-2 sm:grid-cols-6">
          {[
            ["Задач", filtered.length],
            ["С навыками", filtered.filter((r) => r.skills.length).length],
            ["С разбором", filtered.filter((r) => !r.flags.includes("Нет разбора")).length],
            ["С файлами", filtered.filter((r) => r.files).length],
            ["Шаблонов", new Set(filtered.map((t) => t.kind + t.n + "|" + t.family)).size],
            ["С замечаниями", filtered.filter((r) => r.flags.length).length],
          ].map(([label, value]) => (
            <div key={label}>
              <p className="text-fg-soft">{label}</p>
              <b className="text-base">{value}</b>
            </div>
          ))}
        </div>
      </section>
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1.9fr)_minmax(330px,1fr)]">
        <section id="bank-list" className={box + " min-w-0 scroll-mt-24 overflow-hidden"}>
          <div className="flex flex-wrap gap-2 p-2">
            <input
              className={field + " min-w-0 flex-1"}
              aria-label="Поиск по банку"
              placeholder="Номер задачи, название, навык…"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                reset();
              }}
            />
            <select
              className={field}
              aria-label="Состояние карточек"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                reset();
              }}
            >
              <option value="">Все карточки</option>
              <option value="new">Комплект 2027</option>
              <option value="issues">С замечаниями</option>
              <option value="files">С файлами</option>
              <option value="checked">С оценкой сложности</option>
              {flags.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1 border-y border-line bg-muted/40 p-2 text-[11px]">
            <span className="mr-auto">
              Найдено {filtered.length} · к перепроверке {eligible.length}
            </span>
            <button disabled={busy || !eligible.length} className={button} onClick={() => check(false)}>
              Проверить правилами
            </button>
            {report.model && (
              <button disabled={busy || !eligible.length} className={button} onClick={() => check(true)}>
                В очередь ИИ
              </button>
            )}
          </div>
          {message && (
            <p role="status" className="p-2">
              {message}
            </p>
          )}
          <div className="divide-y divide-line">
            {data.map((r) => (
              <button
                key={r.id}
                aria-pressed={r.id === current?.id}
                onClick={() => {
                  focus(r.id);
                  if (window.matchMedia("(max-width: 1279px)").matches)
                    requestAnimationFrame(() => document.getElementById("bank-entry")?.scrollIntoView());
                }}
                className={
                  "grid w-full grid-cols-[52px_1fr_auto] items-center gap-2 px-3 py-2 text-left sm:grid-cols-[54px_1.2fr_1fr_80px] " +
                  (r.id === current?.id ? "bg-brand/10" : "hover:bg-muted")
                }
              >
                <span className="font-medium text-brand-text">{r.code}</span>
                <span className="min-w-0">
                  <b className="block truncate">{r.title}</b>
                  <span className="block truncate text-[11px] text-fg-soft">
                    {r.n ? exams[r.kind] + " №" + r.n : "Без номера"} · {DIFFICULTY_LABELS[r.level]}{" "}
                    {r.files > 0 && (
                      <>
                        <Paperclip className="inline" size={11} /> {r.files}
                      </>
                    )}
                  </span>
                </span>
                <span className="hidden min-w-0 truncate text-[11px] sm:block" title={r.skills.join(", ")}>
                  {r.skills.join(" · ") || "—"}
                </span>
                <span className="text-right text-[11px]">
                  {r.pending ? "В очереди" : names[r.source]}
                  <span className="block text-fg-soft">
                    {r.flags.length ? "Замечаний " + r.flags.length : "Без замечаний"}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {!data.length && <p className="p-4">Ничего не найдено. Измените фильтр или номер.</p>}
          <div className="px-2">
            <Pager page={page} onPage={move} hasNext={filtered.length > (page + 1) * pageSize} />
          </div>
        </section>
        {current && (
          <Preview
            row={current}
            key={current.id}
            copies={
              current.duplicate
                ? rows.filter((r) => r.id !== current.id && r.duplicate === current.duplicate)
                : []
            }
          />
        )}
      </div>
    </main>
  );
}
export function BankLab() {
  const { data, error, reload } = useLoad(() => api<Report>(endpoint));
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button className={button} onClick={reload}>
          Обновить
        </button>
      </p>
    );
  return data ? <Dashboard report={data} reload={reload} /> : <p>Проверяем банк информатики…</p>;
}
