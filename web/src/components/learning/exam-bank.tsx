"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BookOpenCheck, Search } from "lucide-react";
import { assessment, type Exam } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLoad } from "@/lib/hooks";
import { TASK_TYPE_LABELS, DIFFICULTY_LABELS } from "@/lib/format";
import { ImportSuccess } from "@/components/import-success";
import { TaskBankCard } from "@/components/task-bank-card";
import { Alert, Spinner } from "@/components/ui";
import { button, field, picked } from "./types";

const root = "/dashboard/exam-bank";
const size = 10;
type Filters = Record<string, string>;
export function ExamBank() {
  const params = useSearchParams();
  const scope = params.get("scope") === "mine" || params.get("imported") === "1" ? "mine" : "public";
  const { activeRole } = useAuth();
  const staff = activeRole === "admin" || activeRole === "moderator";
  const exams = useLoad(() => assessment.exams(), []);
  return (
    <div className="mx-auto max-w-[1500px] space-y-3 text-xs">
      <ImportSuccess />
      <header className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2">
          <span className="rounded-xl bg-brand/10 p-2 text-brand-text">
            <BookOpenCheck size={19} />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">Банк ЕГЭ и ОГЭ</h1>
        </div>
        <Link className={button} href="/dashboard/tasks">
          Общий банк
        </Link>
        {staff && (
          <Link className={button} href="/dashboard/tasks/exams">
            Справочник номеров
          </Link>
        )}
        <Link className={button} href="/dashboard/tasks/import">
          Импорт из PDF
        </Link>
        <Link
          className={picked}
          href={
            "/dashboard/tasks/new?bank=exam" +
            (params.get("item") ? "&item=" + encodeURIComponent(params.get("item")!) : "")
          }
        >
          + Новое задание
        </Link>
      </header>
      {exams.error ? (
        <Alert>{exams.error}</Alert>
      ) : exams.data ? (
        <Catalogue key={scope} scope={scope} exams={exams.data} />
      ) : (
        <Spinner />
      )}
    </div>
  );
}

function Catalogue({ scope, exams }: { scope: "mine" | "public"; exams: Exam[] }) {
  const params = useSearchParams();
  const index = useLoad(() => assessment.examIndex(scope), [scope]);
  const exam = exams.find((e) => e.id === params.get("exam"));
  const item = exam?.items.find((i) => i.id === params.get("item"));
  const page = Math.min(100000, Math.max(1, Math.trunc(Number(params.get("page"))) || 1));
  const q = params.get("q") || "";
  const skill = params.get("skill") || "";
  const type = params.get("type") || "";
  const difficulty = params.get("difficulty") || "";
  const skills = [
    ...new Set(
      (exam
        ? exam.items.filter((i) => !item || i.id === item.id).map((i) => index.data?.[i.id])
        : Object.values(index.data ?? {})
      ).flatMap((i) => i?.skills ?? []),
    ),
  ].sort((a, b) => a.localeCompare(b, "ru"));
  function url(change: Filters) {
    const values: Filters = {
      scope,
      exam: exam?.id ?? "",
      item: item?.id ?? "",
      q,
      skill,
      type,
      difficulty,
      ...change,
    };
    const qs = new URLSearchParams(Object.entries(values).filter(([, v]) => v));
    return root + "?" + qs;
  }
  // Фильтры обрабатываются на клиенте. Не ждём загрузки маршрута при смене экзамена.
  function go(change: Filters) {
    window.history.replaceState(null, "", url(change));
    if (window.scrollY > 160) window.scrollTo(0, 0);
  }
  const filters = {
    scope,
    exam_id: exam?.id ?? "",
    exam_item_id: item?.id ?? "",
    q,
    skill,
    type,
    difficulty,
  };
  const reset = { q: "", skill: "", difficulty: "", type: "" };
  const selected = (id: string) => (id === (exam?.id ?? "") ? picked : button);
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-surface p-2">
        <div className="mr-2 inline-flex rounded-lg bg-muted p-0.5">
          {(["public", "mine"] as const).map((s) => (
            <button
              key={s}
              onClick={() => go({ scope: s, skill: "" })}
              aria-pressed={scope === s}
              className={
                "rounded-md px-2.5 py-1.5 font-medium " +
                (scope === s ? "bg-surface shadow-sm" : "text-fg-soft")
              }
            >
              {s === "public" ? "Публичные" : "Мои задания"}
            </button>
          ))}
        </div>
        <button
          className={selected("") + " hidden sm:block"}
          aria-pressed={!exam}
          onClick={() => go({ exam: "", item: "", skill: "" })}
        >
          Все экзамены
        </button>
        {exams.map((e) => (
          <button
            key={e.id}
            className={selected(e.id) + " hidden sm:block"}
            aria-pressed={exam === e}
            onClick={() => go({ exam: e.id, item: "", skill: "" })}
          >
            {e.title}
          </button>
        ))}
        <select
          className={field + " w-full sm:hidden"}
          aria-label="Экзамен"
          value={exam?.id ?? ""}
          onChange={(e) => go({ exam: e.target.value, item: "", skill: "" })}
        >
          <option value="">Все экзамены</option>
          {exams.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
      </div>
      {index.error && <Alert>{index.error}</Alert>}
      <div className={exam ? "grid gap-3 lg:grid-cols-[16rem_minmax(0,1fr)]" : ""}>
        {exam && (
          <aside>
            <div className="hidden max-h-[calc(100vh-7rem)] overflow-y-auto rounded-xl border border-line bg-surface p-1.5 lg:sticky lg:top-4 lg:block">
              <button
                className={
                  "flex w-full items-center justify-between rounded-lg px-2 py-2 text-left font-semibold " +
                  (!item ? "bg-brand/10 text-brand-text" : "hover:bg-muted")
                }
                onClick={() => go({ item: "", skill: "" })}
              >
                Все номера<span className="text-[10px] font-normal text-fg-soft">До фильтров</span>
              </button>
              {exam.items.map((i) => (
                <button
                  key={i.id}
                  onClick={() => go({ item: i.id, skill: "" })}
                  aria-pressed={i === item}
                  className={
                    "grid w-full grid-cols-[1.4rem_1fr_auto] items-baseline gap-1 rounded-lg px-2 py-1.5 text-left leading-snug " +
                    (i === item ? "bg-brand/10 font-medium text-brand-text" : "hover:bg-muted")
                  }
                >
                  <span className="font-semibold tabular-nums text-brand-text">{i.number}</span>
                  <span>{i.title}</span>
                  <span className="text-[11px] tabular-nums text-fg-soft">
                    {index.data ? (index.data[i.id]?.count ?? 0) : "…"}
                  </span>
                </button>
              ))}
            </div>
            <select
              className={field + " w-full lg:hidden"}
              aria-label="Номер задания"
              value={item?.id ?? ""}
              onChange={(e) => go({ item: e.target.value, skill: "" })}
            >
              <option value="">Все номера</option>
              {exam.items.map((i) => (
                <option value={i.id} key={i.id}>
                  №{i.number} · {i.title} ({index.data?.[i.id]?.count ?? 0})
                </option>
              ))}
            </select>
          </aside>
        )}
        <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <form
              key={q}
              className="flex min-w-0 flex-[2_1_210px] rounded-lg border border-line bg-surface focus-within:border-brand"
              onSubmit={(e) => {
                e.preventDefault();
                go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
              }}
            >
              <input
                aria-label="Поиск по заданиям"
                className="min-w-0 flex-1 bg-transparent px-2 py-1.5 outline-none"
                defaultValue={q}
                type="search"
                maxLength={100}
                name="q"
                placeholder="Название, условие или номер задачи"
              />
              <button aria-label="Найти" className="px-2 text-brand-text">
                <Search size={15} />
              </button>
            </form>
            <select
              aria-label="Навык"
              className={field + " min-w-0 flex-[1_1_155px]"}
              value={skill}
              onChange={(e) => go({ skill: e.target.value })}
            >
              <option value="">Все навыки</option>
              {skill && !skills.includes(skill) && <option>{skill}</option>}
              {skills.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select
              aria-label="Тип ответа"
              className={field + " min-w-0 flex-[1_1_120px]"}
              value={type}
              onChange={(e) => go({ type: e.target.value })}
            >
              <option value="">Тип ответа</option>
              {Object.entries(TASK_TYPE_LABELS).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
            <select
              aria-label="Сложность"
              className={field + " min-w-0 flex-[1_1_105px]"}
              value={difficulty}
              onChange={(e) => go({ difficulty: e.target.value })}
            >
              <option value="">Сложность</option>
              {Object.entries(DIFFICULTY_LABELS).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
            {(skill || q || type || difficulty) && (
              <button className={button} onClick={() => go(reset)}>
                Сбросить
              </button>
            )}
          </div>
          <Results
            key={JSON.stringify([filters, page])}
            scope={scope}
            title={item ? "№" + item.number + " · " + item.title : (exam?.title ?? "Все экзамены")}
            filters={filters}
            page={page}
            link={(n) => url({ page: String(n) })}
          />
        </section>
      </div>
    </>
  );
}

function Results({
  filters,
  scope,
  title,
  page,
  link,
}: {
  filters: Filters;
  scope: "mine" | "public";
  title: string;
  page: number;
  link: (n: number) => string;
}) {
  const { data, error, reload } = useLoad(() =>
    assessment.search({ ...filters, bank: "exam", full: true, limit: size, offset: (page - 1) * size }),
  );
  if (error)
    return (
      <Alert>
        {error}{" "}
        <button className="underline" onClick={reload}>
          Повторить
        </button>
      </Alert>
    );
  if (!data) return <Spinner />;
  const pages = Math.ceil(data.total / size);
  const pager =
    pages > 1 || page > 1 ? (
      <nav className="flex items-center justify-center gap-2 tabular-nums" aria-label="Страницы">
        {page > 1 && (
          <Link className={button} href={link(1)} aria-label="Первая страница">
            «
          </Link>
        )}
        {page > 1 && (
          <Link className={button} href={link(page - 1)} aria-label="Предыдущая страница">
            ←
          </Link>
        )}
        <span>
          {page} из {pages || 1}
        </span>
        {page < pages && (
          <Link className={button} href={link(page + 1)} aria-label="Следующая страница">
            →
          </Link>
        )}
        {page < pages && (
          <Link className={button} href={link(pages)} aria-label="Последняя страница">
            »
          </Link>
        )}
      </nav>
    ) : null;
  return (
    <>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="mr-auto text-fg-soft">Найдено · {data.total.toLocaleString("ru-RU")}</span>
        {pager}
      </header>
      {data.details?.length ? (
        data.details.map((t) => (
          <TaskBankCard
            task={t}
            scope={scope}
            key={t.id}
            href={root + "/" + t.id + link(page).slice(root.length)}
          />
        ))
      ) : (
        <p className="rounded-xl border border-line bg-surface p-5">
          {page > 1
            ? "На этой странице больше нет заданий. Вернитесь на первую."
            : "Заданий не найдено. Проверьте раздел, номер и фильтры."}
        </p>
      )}
      {pager}
    </>
  );
}
