"use client";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Info,
  Layers,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { assessment, type Exam, type ExamItem, type TaskFull } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorText, useLoad } from "@/lib/hooks";
import { TASK_TYPE_LABELS, DIFFICULTY_LABELS } from "@/lib/format";
import { ImportSuccess } from "@/components/import-success";
import { TaskNumber } from "@/components/task-number";
import { STATUS_LABELS } from "@/components/course-view";
import { Alert, Spinner } from "@/components/ui";
import { families, TaskPassports, visibleTags } from "./task-passport";
import { SimilarTasks } from "./similar-tasks";
import { Presentation, Solution, Statement } from "./task-workspace";
import { box, button, field, picked } from "./types";

const root = "/dashboard/exam-bank";
const size = 10;
const windowPages = 5;
type Index = Awaited<ReturnType<typeof assessment.examIndex>>;
type Filters = Record<string, string>;
type Go = (change: Filters) => void;
const rail =
  "sticky top-[5.25rem] max-h-[calc(100dvh-6rem)] min-w-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]";
const brand = "bg-brand/10 font-medium text-brand-text";
const reset = { q: "", skill: "", difficulty: "", type: "", family: "" };

export function ExamBank() {
  const params = useSearchParams();
  const scope = params.get("scope") === "mine" || params.get("imported") === "1" ? "mine" : "public";
  const { activeRole, user } = useAuth();
  const staff = activeRole === "admin" || activeRole === "moderator";
  const exams = useLoad(() => assessment.exams(), []);
  return (
    <div className="@container mx-auto max-w-[1680px] space-y-3 text-xs">
      <ImportSuccess />
      <header className="flex flex-wrap items-center gap-1.5">
        <h1 className="mr-auto flex w-full items-center gap-2 text-lg font-semibold tracking-tight sm:w-auto">
          <span className="rounded-xl bg-brand/10 p-2 text-brand-text">
            <BookOpenCheck size={18} />
          </span>
          Банк ЕГЭ и ОГЭ
        </h1>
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
        <Catalogue key={scope} scope={scope} exams={exams.data} memory={"exam-bank:" + user?.id} />
      ) : (
        <Spinner />
      )}
    </div>
  );
}

function Catalogue({ scope, exams, memory }: { scope: "mine" | "public"; exams: Exam[]; memory: string }) {
  const params = useSearchParams();
  const index = useLoad(() => assessment.examIndex(scope), [scope]);
  const exam =
    exams.find((e) => e.id === params.get("exam")) ??
    exams.find((e) => e.items.some((i) => i.id === params.get("item")));
  const item = exam?.items.find((i) => i.id === params.get("item"));
  const q = params.get("q") || "";
  const skill = params.get("skill") || "";
  const type = params.get("type") || "";
  const difficulty = params.get("difficulty") || "";
  const family = item ? params.get("family") || "" : "";
  const [advanced, toggleAdvanced] = useState(false);
  const extras = [type, skill, difficulty].filter(Boolean).length;
  const skills = [
    ...new Set(
      (exam
        ? exam.items.filter((i) => !item || i.id === item.id).map((i) => index.data?.[i.id])
        : Object.values(index.data ?? {})
      ).flatMap((i) => i?.skills ?? []),
    ),
  ].sort((a, b) => a.localeCompare(b, "ru"));
  const subtypes = Object.entries((item && index.data?.[item.id]?.families) || {}).sort(([a], [b]) =>
    a.localeCompare(b, "ru", { numeric: true }),
  );

  function url(change: Filters) {
    const values: Filters = {
      scope,
      exam: exam?.id ?? "",
      item: item?.id ?? "",
      q,
      skill,
      type,
      difficulty,
      family,
      ...change,
    };
    return root + "?" + new URLSearchParams(Object.entries(values).filter(([, v]) => v));
  }
  function go(change: Filters) {
    const next = url(change);
    if (next === window.location.pathname + window.location.search) return;
    window.history.replaceState(null, "", next);
    window.scrollTo(0, 0);
  }
  const filters = {
    scope,
    exam_id: exam?.id ?? "",
    exam_item_id: item?.id ?? "",
    q,
    skill,
    type,
    difficulty,
    tag: family ? "шаблон:" + family : "",
  };
  const page = Math.min(100000, Math.max(1, Math.trunc(Number(params.get("page"))) || 1));
  const query = new URLSearchParams(filters).toString();
  const title = item ? "№" + item.number + " · " + item.title : (exam?.title ?? "Все экзамены");
  const choose = (id: string) => go({ exam: id, item: "", skill: "", family: "" });
  const chooseNumber = (id: string) => go({ item: id, skill: "", family: "" });
  return (
    <>
      <div className={box + " flex flex-wrap items-center gap-1.5 p-2"}>
        <div className="inline-flex rounded-lg bg-muted p-0.5">
          {(["public", "mine"] as const).map((s) => (
            <button
              key={s}
              onClick={() => go({ scope: s, skill: "", family: "" })}
              aria-pressed={scope === s}
              aria-label={s === "public" ? "Публичные" : "Мои задания"}
              className={
                "rounded-md px-2.5 py-1.5 font-medium " +
                (scope === s ? "bg-surface shadow-sm" : "text-fg-soft")
              }
            >
              {s === "public" ? (
                "Публичные"
              ) : (
                <>
                  Мои<span className="hidden @sm:inline"> задания</span>
                </>
              )}
            </button>
          ))}
        </div>
        <select
          className={field + " min-w-0 flex-[1_1_120px] @sm:flex-[1_1_165px] @[68rem]:max-w-[220px]"}
          aria-label="Экзамен"
          value={exam?.id ?? ""}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">Все экзамены</option>
          {exams.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        <form
          key={q}
          className="flex min-w-0 flex-[3_1_195px] rounded-lg border border-line bg-surface focus-within:border-brand"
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
            placeholder="Условие, название или номер"
          />
          <button aria-label="Найти" className="px-2 text-brand-text">
            <Search size={15} />
          </button>
        </form>
        <button
          className={button + " inline-flex items-center gap-1 @[53rem]:hidden"}
          aria-expanded={advanced}
          aria-label="Фильтры"
          onClick={() => toggleAdvanced(!advanced)}
        >
          <SlidersHorizontal size={14} />
          <span className="hidden @sm:inline">Фильтры</span>
          {extras > 0 && <span className="text-brand-text">{extras}</span>}
        </button>
        <div className={(advanced ? "flex" : "hidden") + " w-full flex-wrap gap-1.5 @[53rem]:contents"}>
          <select
            aria-label="Навык"
            className={field + " min-w-0 flex-[1_1_130px]"}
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
            className={field + " min-w-0 flex-[1_1_115px]"}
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
        </div>
        {(skill || q || type || difficulty || family) && (
          <button className={button} aria-label="Сбросить фильтры" onClick={() => go(reset)}>
            <X size={14} className="@sm:hidden" />
            <span className="hidden @sm:inline">Сбросить</span>
          </button>
        )}
      </div>
      {index.error && (
        <Alert>
          {index.error}{" "}
          <button className="underline" onClick={index.reload}>
            Обновить список номеров
          </button>
        </Alert>
      )}
      <div className="flex flex-wrap gap-1.5 @[53rem]:hidden">
        <select
          aria-label="Номер задания"
          className={field + " min-w-0 flex-[1_1_120px]"}
          value={item?.id ?? ""}
          onChange={(e) => {
            const selected = e.target.value;
            const source = exams.find((t) => t.items.some((i) => i.id === selected));
            if (source) go({ exam: source.id, item: selected, skill: "", family: "" });
            else chooseNumber("");
          }}
        >
          <option value="">Все номера</option>
          {(exam ? [exam] : exams).map((e) => (
            <optgroup label={e.title} key={e.id}>
              {e.items.map((i) => (
                <option key={i.id} value={i.id}>
                  №{i.number} · {i.title} ({index.data?.[i.id]?.count ?? 0})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {item && (subtypes.length > 0 || family) && (
          <select
            aria-label="Подтип задания"
            className={field + " min-w-0 flex-[1_1_120px]"}
            value={family}
            onChange={(e) => go({ family: e.target.value })}
          >
            <option value="">Все подтипы</option>
            {subtypes.map(([f, n]) => (
              <option value={f} key={f}>
                {f} ({n})
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="grid items-start gap-3 @[53rem]:grid-cols-[12rem_minmax(0,1fr)_15rem] @[68rem]:grid-cols-[14rem_minmax(0,1fr)_17.5rem] @[82rem]:grid-cols-[15rem_minmax(0,1fr)_19rem]">
        <nav className={rail + " hidden space-y-2.5 @[53rem]:block"} aria-label="Номера и подтипы">
          <div className={box + " space-y-2 p-2.5"}>
            <h2 className="flex items-center justify-between gap-1 font-semibold">
              Номера
              {(exam || item) && (
                <button
                  className="font-medium text-brand-text hover:underline"
                  onClick={() => (item ? chooseNumber("") : choose(""))}
                >
                  {item ? "Все номера" : "Все экзамены"}
                </button>
              )}
            </h2>
            <div className="divide-y divide-line">
              {(exam ? [exam] : exams).map((e) => (
                <NumberGrid key={e.id} exam={e} item={item} index={index.data} go={go} />
              ))}
            </div>
          </div>
          {item && (
            <div className={box + " p-2"}>
              <h3 className="px-1.5 py-1 text-[13px] font-semibold leading-snug">{title}</h3>
              {subtypes.length > 0 && (
                <div className="mt-1.5 space-y-0.5 border-t border-line pt-1.5">
                  {[["", index.data?.[item.id]?.count ?? 0] as const, ...subtypes].map(([value, count]) => (
                    <button
                      key={value}
                      aria-pressed={value === family}
                      onClick={() => go({ family: value })}
                      className={
                        "flex w-full items-baseline justify-between gap-1 rounded-lg px-1.5 py-1.5 text-left leading-snug " +
                        (value === family ? brand : "hover:bg-muted")
                      }
                    >
                      <span className="first-letter:uppercase [overflow-wrap:anywhere]">
                        {value || "Все подтипы"}
                      </span>
                      <span className="text-[11px] tabular-nums text-fg-soft">{count}</span>
                    </button>
                  ))}
                  <p className="px-1.5 pt-1.5 text-[11px] text-fg-soft">Количество до фильтрации</p>
                </div>
              )}
              {index.data && !subtypes.length && (
                <p className="px-1.5 py-1 text-fg-soft">В этом номере пока нет подтипов</p>
              )}
            </div>
          )}
        </nav>
        <Feed
          key={query + "|" + page + "|" + params.get("at")}
          query={query}
          page={page}
          focus={params.get("at")}
          memory={memory}
          base={url({})}
          item={item?.id}
          title={title}
          family={family}
          go={go}
        />
      </div>
    </>
  );
}

function NumberGrid({ exam, item, index, go }: { exam: Exam; item?: ExamItem; index: Index | null; go: Go }) {
  const populated = exam.items.some((i) => index?.[i.id]?.count);
  return (
    <section className="py-2 first:pt-0 last:pb-0">
      <button
        className="flex w-full items-center justify-between gap-1 py-1 text-left font-medium hover:text-brand-text"
        onClick={() => go({ exam: exam.id, item: "", skill: "", family: "" })}
      >
        {exam.title} <ArrowUpRight size={13} className="shrink-0 text-brand-text" />
      </button>
      {populated || item ? (
        <div className="mt-1 grid grid-cols-6 gap-1">
          {exam.items.map((i) => {
            const selected = i.id === item?.id;
            const count = index?.[i.id]?.count ?? 0;
            const label = exam.title + " №" + i.number + " · " + i.title + " · " + count;
            return (
              <button
                key={i.id}
                title={label}
                aria-label={label}
                aria-pressed={selected}
                onClick={() => go({ exam: exam.id, item: i.id, skill: "", family: "" })}
                className={
                  "h-7 rounded-md font-medium tabular-nums " +
                  (selected
                    ? "bg-brand-text text-on-brand"
                    : count
                      ? "bg-muted hover:bg-brand/15"
                      : "text-fg-soft hover:bg-muted")
                }
              >
                {i.number}
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

type Position = { id: string; top: number; page: number; search: string };
type Batch = { page: number; tasks: TaskFull[] };
type FeedProps = {
  query: string;
  page: number;
  focus: string | null;
  memory: string;
  base: string;
  title: string;
  family: string;
  item?: string;
  go: Go;
};

// На возврате загружаем сразу нужный десяток задач. Условия и ключи в памяти браузера не сохраняем.
function initialPosition(memory: string, page: number, focus: string | null) {
  const fallback = { id: focus ?? "", page, top: 106, search: "" };
  try {
    const saved: Position = JSON.parse(sessionStorage.getItem(memory) || "null");
    if (
      saved &&
      (saved.search === location.search || saved.id === focus) &&
      Number.isInteger(saved.page) &&
      saved.page > 0 &&
      saved.page <= 100000 &&
      Number.isFinite(saved.top)
    )
      return saved;
  } catch {
    /* В приватном режиме хранилище может быть недоступно. */
  }
  return fallback;
}

function Feed({ query, page, focus, memory, base, title, family, item, go }: FeedProps) {
  const [start] = useState(() => initialPosition(memory, page, focus));
  const [batches, setBatches] = useState<Batch[]>([]);
  const [total, setTotal] = useState<number>();
  const [request, load] = useState<number | null>(start.page);
  const [failure, fail] = useState<{ page: number; message: string }>();
  const [active, select] = useState(start.id);
  const [info, setInfo] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLButtonElement>(null);
  const beginning = useRef<HTMLButtonElement>(null);
  const restore = useRef<Position | null>(start);
  const pinned = useRef(start.id);
  const first = batches[0]?.page ?? start.page;
  const last = batches.at(-1)?.page ?? start.page;
  const selected = batches.find((b) => b.tasks.some((t) => t.id === active)) ?? batches[0];
  const task = selected?.tasks.find((t) => t.id === active) ?? selected?.tasks[0];
  const suffix = (n: number, id: string) => base.slice(root.length) + "&page=" + n + "&at=" + id;
  const { activeRole } = useAuth();
  const teacher = activeRole === "teacher";

  const remember = useCallback(
    (el: HTMLElement) => {
      const anchor = {
        id: el.dataset.id!,
        page: Number(el.dataset.page),
        top: Math.round(el.getBoundingClientRect().top),
        search: location.search,
      };
      try {
        sessionStorage.setItem(memory, JSON.stringify(anchor));
      } catch {
        /* Достаточно параметров ссылки. */
      }
    },
    [memory],
  );
  const activate = useCallback(
    (el: HTMLElement, details = false) => {
      pinned.current = el.dataset.id!;
      select(el.dataset.id!);
      remember(el);
      if (details) setInfo(true);
    },
    [remember],
  );

  useEffect(() => {
    if (!request) return;
    let stop = false;
    const run = async () => {
      // Пропускаем уже отменённый запрос при повторном монтировании в режиме разработки.
      if (stop) return;
      try {
        const response = await assessment.search({
          ...Object.fromEntries(new URLSearchParams(query)),
          bank: "exam",
          full: true,
          limit: size,
          offset: (request - 1) * size,
        });
        if (stop) return;
        if (!response.details?.length && request > 1 && request > Math.ceil(response.total / size)) {
          // После удаления последних задач сохранённой страницы может уже не быть.
          load(Math.max(1, Math.ceil(response.total / size)));
          return;
        }
        const visible = list.current?.querySelectorAll<HTMLElement>("article[data-id]");
        const anchor = visible && Array.from(visible).find((el) => el.getBoundingClientRect().bottom > 124);
        if (anchor)
          restore.current = {
            id: anchor.dataset.id!,
            top: anchor.getBoundingClientRect().top,
            page: Number(anchor.dataset.page),
            search: "",
          };
        setBatches((current) => {
          const next = { page: request, tasks: response.details ?? [] };
          // Окно не растёт вместе с пройденным каталогом. При движении назад
          // удаляем дальний конец, при движении вперёд — начало.
          if (current.some((b) => b.page === request))
            return current.map((b) => (b.page === request ? next : b));
          return current[0] && request < current[0].page
            ? [next, ...current].slice(0, windowPages)
            : [...current, next].slice(-windowPages);
        });
        setTotal(response.total);
      } catch (e) {
        if (!stop) fail({ page: request, message: errorText(e) });
      }
      if (!stop) load(null);
    };
    queueMicrotask(run);
    return () => {
      stop = true;
    };
  }, [query, request]);

  useLayoutEffect(() => {
    if (!batches.length || !list.current) return;
    const current = restore.current;
    restore.current = null;
    const cards = Array.from(list.current.querySelectorAll<HTMLElement>("article[data-id]"));
    const target = current?.id && cards.find((el) => el.dataset.id === current.id);
    if (target) window.scrollBy(0, target.getBoundingClientRect().top - current.top);
    let frame = 0;
    function inspect() {
      const shown = cards.filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.bottom > 124 && rect.top < innerHeight - 20;
      });
      const next =
        shown.find((el) => el.dataset.id === pinned.current) ??
        shown.find((el) => el.getBoundingClientRect().bottom > Math.min(innerHeight / 3, 245)) ??
        shown[0];
      if (!next) return;
      if (pinned.current !== next.dataset.id) pinned.current = "";
      select(next.dataset.id!);
      remember(next);
    }
    function onScroll() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(inspect);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [batches, remember]);

  useEffect(() => {
    if (request || failure || !batches.length || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          load(entry.target === end.current ? last + 1 : first - 1);
          break;
        }
      },
      { rootMargin: "-95px 0px 370px" },
    );
    if (end.current) observer.observe(end.current);
    if (beginning.current) observer.observe(beginning.current);
    return () => observer.disconnect();
  }, [batches, request, failure, first, last]);
  const seen = new Set<string>();
  const nav = task && suffix(selected.page, task.id);
  const waiting = (
    <div role="status" className="flex items-center justify-center gap-2 p-3 text-fg-soft">
      <Spinner /> Загружаем задания…
    </div>
  );
  const retry = failure && (
    <Alert>
      {failure.message}{" "}
      <button
        className="underline"
        onClick={() => {
          fail(undefined);
          load(failure.page);
        }}
      >
        Повторить
      </button>
    </Alert>
  );
  return (
    <>
      <section className="min-w-0 space-y-2" aria-label="Лента заданий">
        <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="mr-auto text-sm font-semibold [overflow-wrap:anywhere]">{title}</h2>
          {family && (
            <button
              className={"inline-flex items-center gap-1 rounded-md px-2 py-1 " + brand}
              aria-label="Снять фильтр подтипа"
              onClick={() => go({ family: "" })}
            >
              {family}
              <X size={12} />
            </button>
          )}
          {total !== undefined && (
            <span className="tabular-nums text-fg-soft" aria-live="polite">
              Найдено · {total.toLocaleString("ru-RU")}
            </span>
          )}
        </header>
        {first > 1 &&
          !!batches.length &&
          (failure && failure.page < first ? (
            retry
          ) : (
            <button
              ref={beginning}
              disabled={!!request || !!failure}
              onClick={() => load(first - 1)}
              className={button + " w-full"}
            >
              {request && request < first ? "Загружаем задания…" : "Предыдущие задания"}
            </button>
          ))}
        <div ref={list} className="space-y-2.5">
          {batches.flatMap((b) =>
            b.tasks.map((t, index) => {
              if (seen.has(t.id)) return null;
              seen.add(t.id);
              return (
                <BankCard
                  key={t.id}
                  task={t}
                  page={b.page}
                  position={(b.page - 1) * size + index + 1}
                  teacher={teacher}
                  active={t.id === task?.id}
                  activate={activate}
                  href={root + "/" + t.id + suffix(b.page, t.id)}
                />
              );
            }),
          )}
        </div>
        {total === 0 && (
          <div className={box + " space-y-2 p-4"}>
            <b>Нет заданий по выбранным условиям</b>
            <p>Проверьте раздел, номер и фильтры.</p>
            <button className={button} onClick={() => go({ ...reset, item: "", exam: "" })}>
              Показать все задания раздела
            </button>
          </div>
        )}
        {failure && (!batches.length || failure.page >= first) && retry}
        {request && (!batches.length || request >= first) && waiting}
        {!failure &&
          !request &&
          !!total &&
          (last * size < total ? (
            <button ref={end} className={button + " w-full"} onClick={() => load(last + 1)}>
              Загрузить ещё
            </button>
          ) : (
            <p className="py-2 text-center text-fg-soft">Конец списка · {total.toLocaleString("ru-RU")}</p>
          ))}
        {last > 1 && (
          <button className={button + " flex items-center gap-1"} onClick={() => window.scrollTo(0, 0)}>
            <ArrowUp size={13} />К фильтрам
          </button>
        )}
      </section>
      {task && (
        <>
          <aside
            key={task.id}
            aria-label="Сведения о выбранном задании"
            className={rail + " hidden @[53rem]:block"}
          >
            <Information key={task.id} task={task} item={item} back={nav} />
          </aside>
          {info && (
            <MobileInformation
              key={"mobile-" + task.id}
              task={task}
              item={item}
              back={nav}
              close={() => setInfo(false)}
            />
          )}
        </>
      )}
    </>
  );
}

const BankCard = memo(function BankCard({
  task: t,
  page,
  position,
  active,
  teacher,
  href,
  activate,
}: {
  task: TaskFull;
  page: number;
  position: number;
  active: boolean;
  teacher: boolean;
  href: string;
  activate: (el: HTMLElement, details?: boolean) => void;
}) {
  const subtype = families(t).join(" · ");
  return (
    <article
      data-id={t.id}
      data-page={page}
      aria-current={active ? "true" : undefined}
      aria-labelledby={"task-" + t.id}
      className={
        "min-w-0 space-y-3 rounded-xl border bg-surface p-3.5 [overflow-wrap:anywhere] " +
        (active ? "border-brand/60 ring-1 ring-brand/10" : "border-line hover:border-brand/35")
      }
      onFocus={(e) => activate(e.currentTarget)}
      onClick={(e) => activate(e.currentTarget)}
    >
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-[11px] text-fg-soft tabular-nums">{position}.</span>
          {t.exam_items.map((i) => (
            <span key={i.id} className={"rounded-md px-1.5 py-0.5 " + brand}>
              {i.label}
            </span>
          ))}
          {!!subtype && <span className="text-[11px] text-fg-soft first-letter:uppercase">{subtype}</span>}
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px]">
            {DIFFICULTY_LABELS[t.difficulty]}
          </span>
          {t.status !== "published" && <span className="text-fg-soft">{STATUS_LABELS[t.status].text}</span>}
          <button
            className={
              "ml-auto hidden items-center gap-1 rounded-md px-1.5 py-1 text-[11px] hover:bg-muted @[53rem]:inline-flex " +
              (active ? "text-brand-text" : "text-fg-soft")
            }
            aria-pressed={active}
          >
            <Info size={13} />
            Сведения
          </button>
          <button
            className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-brand-text hover:bg-muted @[53rem]:hidden"
            aria-haspopup="dialog"
            onClick={(e) => activate(e.currentTarget.closest("article")!, true)}
          >
            <Info size={13} />
            Сведения
          </button>
        </div>
        <Link
          id={"task-" + t.id}
          prefetch={false}
          href={href}
          className="block text-[15px] font-semibold leading-snug hover:text-brand-text hover:underline"
        >
          <TaskNumber n={t.number} />
          {t.title} <ArrowUpRight size={13} className="inline text-fg-soft" />
        </Link>
      </header>
      <Statement t={t} compact />
      <Solution t={t} compact />
      <footer className="flex flex-wrap items-center gap-1.5">
        <Presentation t={t} />
        {teacher && t.status !== "removed" && (
          <Link
            prefetch={false}
            href={"/dashboard/tests/new?task=" + t.id}
            className={button + " inline-flex items-center gap-1.5"}
          >
            <ClipboardList size={13} />
            Создать тест
          </Link>
        )}
        <Link
          prefetch={false}
          href={href}
          className="ml-auto inline-flex items-center gap-1 font-medium text-brand-text hover:underline"
        >
          Открыть
          <ArrowUpRight size={13} />
        </Link>
      </footer>
    </article>
  );
});

type InfoProps = { task: TaskFull; item?: string; back?: string };
function Information({ task, item, back }: InfoProps) {
  const [similar, toggle] = useState(false);
  return (
    <div className="min-w-0 space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Info size={15} className="text-brand-text" />
        Сведения <TaskNumber n={task.number} />
      </h2>
      <TaskPassports task={task} bank item={item} back={back} />
      {visibleTags(task) && (
        <p className="px-2 text-fg-soft [overflow-wrap:anywhere]">Теги · {visibleTags(task)}</p>
      )}
      {task.exam_items.length === 1 && task.status !== "removed" && (
        <div className="space-y-2">
          <button
            className={button + " flex w-full items-center gap-1.5 text-brand-text"}
            onClick={() => toggle(!similar)}
            aria-expanded={similar}
          >
            <Layers size={14} />
            Похожие задания
            {similar ? (
              <ChevronUp className="ml-auto" size={14} />
            ) : (
              <ChevronDown className="ml-auto" size={14} />
            )}
          </button>
          {similar && <SimilarTasks id={task.id} back={back} showEmpty />}
        </div>
      )}
    </div>
  );
}

function MobileInformation({ close, ...props }: InfoProps & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      aria-label="Сведения о задании"
      className="fixed inset-0 m-auto max-h-[88dvh] w-[min(94vw,28rem)] overscroll-contain rounded-xl border border-line bg-surface p-3 text-fg backdrop:bg-fg/30"
      onClose={close}
      ref={ref}
    >
      <button
        className={button + " float-right flex items-center gap-1"}
        onClick={() => ref.current?.close()}
      >
        <X size={13} />
        Закрыть
      </button>
      <Information {...props} />
    </dialog>
  );
}
