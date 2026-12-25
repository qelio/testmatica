"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ShieldCheck, RefreshCw, Settings2, ChevronRight, Search, Plus } from "lucide-react";
import { useLoad, errorText } from "@/lib/hooks";
import { client, type Client, type Summary, type Student, type Order, type Risk } from "./client";
import { btn, clock, date, field, levels, Metrics, money, primary, risks, Tag, Window } from "./shared";
import { SelectAttempts, Settings } from "./setup";
import { Stages } from "../compute/progress";
import { Detail } from "./detail";

type Page = "class" | "new" | "orders" | "settings" | "report";
type Context = { reports: Summary[]; open: (page: Page, id?: string, task?: string) => void };
const ReviewContext = createContext<Context | null>(null);
export function Badges({ student }: { student: string }) {
  const ctx = useContext(ReviewContext);
  if (!ctx) return null;
  return (
    <>
      {ctx.reports
        .filter((r) => r.student_id === student)
        .map((r) => (
          <button
            key={r.attempt_id}
            className="mr-1 inline-flex items-center gap-1 text-[11px] hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              ctx.open("report", r.attempt_id);
            }}
            title={"Отчёт · попытка №" + r.attempt_number}
          >
            {r.demo ? "Демо" : "ИИ"} · {r.attempt_number}
            <Tag risk={r.risk} />
          </button>
        ))}
    </>
  );
}
export function ReviewBar() {
  const ctx = useContext(ReviewContext);
  if (!ctx) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-2 text-xs">
      <button className={primary} onClick={() => ctx.open("class")}>
        <ShieldCheck size={16} />
        ИИ-проверка прокторинга
      </button>
      {levels.map((k) => {
        const n = ctx.reports.filter((r) => r.risk === k).length;
        return n ? (
          <span key={k} className="flex items-center gap-1">
            <Tag risk={k} />
            {n}
          </span>
        ) : null;
      })}
      <button className={btn + " ml-auto"} onClick={() => ctx.open("orders")}>
        Заказы
      </button>
    </div>
  );
}
const names: Record<string, string> = {
  pending: "Ожидает запуска",
  paying: "Подтверждение",
  paid: "Оплачен",
  waiting_mac: "Ожидает решения на Mac",
  queued: "В обработке",
  completed: "Готово",
  failed: "Ошибка",
  expired: "Истёк",
  canceled: "Отменён",
};
const active = (o: Order) => ["pending", "paying", "paid", "queued", "waiting_mac"].includes(o.status);
function Roster({ reports, students, open }: { reports: Summary[]; students: Student[]; open: Context["open"] }) {
  const [risk, setRisk] = useState<Risk>();
  const [query, search] = useState("");
  const [sort, order] = useState("risk");
  const name = (r: Summary) => students.find((s) => s.student_id === r.student_id)?.full_name ?? "Ученик";
  const rows = reports
    .filter((r) => (!risk || r.risk === risk) && name(r).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) =>
      sort === "name"
        ? name(a).localeCompare(name(b), "ru")
        : sort === "risk"
          ? levels.indexOf(a.risk) - levels.indexOf(b.risk)
          : sort === "away"
            ? (b.metrics?.away_ms ?? 0) - (a.metrics?.away_ms ?? 0)
            : (b.metrics?.pastes ?? 0) - (a.metrics?.pastes ?? 0),
    );
  const total = (key: Exclude<keyof NonNullable<Summary["metrics"]>, "grid">) =>
    rows.reduce((n, r) => n + (r.metrics?.[key] ?? 0), 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 rounded-lg border border-line px-2">
          <Search size={14} />
          <input
            className="w-36 py-1.5 text-xs! outline-none"
            placeholder="Найти ученика"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className={!risk ? primary : btn} onClick={() => setRisk(undefined)}>
          Все {reports.length}
        </button>
        {levels.map((k) => (
          <button
            key={k}
            aria-pressed={risk === k}
            onClick={() => setRisk(risk === k ? undefined : k)}
            className={btn + (risk === k ? " ring-1 ring-brand" : "")}
          >
            <span className={"size-2 rounded-full " + risks[k][2]} />
            {risks[k][0]} {reports.filter((r) => r.risk === k).length}
          </button>
        ))}
        <select
          className={field + " ml-auto"}
          aria-label="Сортировка"
          value={sort}
          onChange={(e) => order(e.target.value)}
        >
          <option value="risk">По риску</option>
          <option value="name">По фамилии</option>
          <option value="away">Вне окна</option>
          <option value="paste">По вставкам</option>
        </select>
      </div>
      <Metrics
        items={[
          ["Учеников", new Set(rows.map((r) => r.student_id)).size],
          ["Попыток", rows.length],
          ["Кадров", total("frames").toLocaleString("ru-RU")],
          ["Уходов со вкладки", total("tabs")],
          ["Вставок", total("pastes")],
          ["Проверено вами", total("reviewed") + " / " + total("tasks")],
        ]}
      />
      <div className="max-h-[58dvh] overflow-auto rounded-xl border border-line">
        <table className="w-full whitespace-nowrap text-right text-xs tabular-nums [&_td]:px-2 [&_td]:py-2.5 [&_th]:p-3 [&_th]:font-medium">
          <thead className="sticky top-0 bg-muted text-fg-soft">
            <tr>
              <th className="text-left">Ученик</th>
              <th className="text-left">Вывод ИИ</th>
              <th className="text-left">Задания ЕГЭ</th>
              <th>На заданиях</th>
              <th>Вне окна</th>
              <th>Уходы</th>
              <th>Вставки</th>
              <th>Кадры</th>
              <th>Отзывы</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const m = r.metrics;
              return (
                <tr
                  key={r.attempt_id}
                  className="cursor-pointer border-t border-line hover:bg-brand/5"
                  onClick={() => open("report", r.attempt_id)}
                >
                  <td className="text-left">
                    <button className="font-semibold hover:text-brand-text">{name(r)}</button>{" "}
                    <span className="text-[11px] text-fg-soft">· №{r.attempt_number}</span>
                  </td>
                  <td className="text-left">
                    <Tag risk={r.risk} /> {r.demo && "Демо"}
                  </td>
                  <td>
                    <div className="flex max-w-[330px] flex-wrap gap-1">
                      {m?.grid?.map((t, index) => {
                        const label =
                          "№" +
                          t.number +
                          " · " +
                          risks[t.risk][0] +
                          " · " +
                          clock(t.duration_ms) +
                          " · кадров " +
                          t.frames +
                          (t.reviewed ? " · Есть отзыв" : "");
                        return (
                          <button
                            key={t.id}
                            title={label}
                            aria-label={name(r) + " · " + label + " · позиция " + (index + 1)}
                            onClick={(e) => {
                              e.stopPropagation();
                              open("report", r.attempt_id, t.id);
                            }}
                            className={
                              "inline-flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-semibold hover:ring-1 hover:ring-brand " +
                              risks[t.risk][1] +
                              (t.reviewed ? " underline" : "")
                            }
                          >
                            {t.number}
                          </button>
                        );
                      }) ?? "—"}
                    </div>
                  </td>
                  <td>{clock(m?.duration_ms)}</td>
                  <td>{clock(m?.away_ms)}</td>
                  <td>{m?.tabs}</td>
                  <td>{m?.pastes}</td>
                  <td>{m?.frames}</td>
                  <td>{m?.reviewed}</td>
                  <td>
                    <ChevronRight size={14} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && (
          <p className="p-5 text-fg-soft">
            {reports.length
              ? "Нет совпадений"
              : "Готовых отчётов пока нет. Откройте новую проверку или посмотрите ход заказов."}
          </p>
        )}
      </div>
      <p className="text-[11px] text-fg-soft">
        Нажмите на номер для просмотра кадров. Подчёркнутые задания уже оценены вами. Уходы и вставки сами по себе
        не доказывают списывание. Решение принимает учитель.
      </p>
    </div>
  );
}
export function ReviewProvider({
  id,
  students,
  admin,
  title,
  api = client,
  children,
  preview = false,
}: {
  id: string;
  students: Student[];
  admin: boolean;
  title: string;
  api?: Client;
  children: ReactNode;
  preview?: boolean;
}) {
  const [page, show] = useState<Page | undefined>(preview ? "class" : undefined);
  const [attempt, pick] = useState("");
  const [failure, fail] = useState("");
  const [running, run] = useState("");
  const reports = useLoad(() => api.summaries(id), [id]);
  const history = useLoad(() => api.history(id), [id]);
  const rows = reports.error ? [] : (reports.data ?? []);
  const orders = history.data?.orders ?? [];
  const canCreate = history.data?.test_mode || history.data?.personal_enabled;
  const live = orders.some(active);
  const refresh = () => {
    void reports.reload();
    void history.reload();
  };
  const { reload: reloadHistory } = history,
    { reload: reloadReports } = reports;
  useEffect(() => {
    if (!live && !page) return;
    const timer = setInterval(
      () => {
        if (!document.hidden) {
          void reloadHistory();
          void reloadReports();
        }
      },
      live ? 4000 : 30000,
    );
    return () => clearInterval(timer);
  }, [live, page, reloadHistory, reloadReports]);
  const [task, go] = useState<string>();
  function open(next: Page, key?: string, task?: string) {
    go(task);
    if (key) pick(key);
    show(next);
    fail("");
    refresh();
  }
  async function launch(o: Order) {
    run(o.order_id);
    try {
      await api.launch(o.order_id);
      refresh();
    } catch (e) {
      fail(errorText(e));
    } finally {
      run("");
    }
  }
  const selected = rows.find((r) => r.attempt_id === attempt);
  const head =
    page === "report"
      ? students.find((s) => s.student_id === selected?.student_id)?.full_name
      : "ИИ-проверка прокторинга";
  return (
    <ReviewContext.Provider value={{ reports: rows, open }}>
      {children}
      {page && (
        <Window close={() => show(undefined)} title={head ?? "Отчёт"}>
          <div className="p-3 sm:p-5">
            <header className="mb-4 flex flex-wrap items-center gap-3 border-b border-line pb-3 pr-12">
              <div className="mr-auto flex items-center gap-2">
                <span className="rounded-xl bg-brand/10 p-2 text-brand-text">
                  <ShieldCheck size={21} />
                </span>
                <div>
                  <h2 className="text-base font-semibold">{head}</h2>
                  <p className="text-[11px] text-fg-soft">
                    {title}
                    {preview ? " · Учебные данные" : ""}
                  </p>
                </div>
              </div>
              {page !== "report" && (
                <>
                  <button className={page === "class" ? primary : btn} onClick={() => open("class")}>
                    Отчёты · {rows.length}
                  </button>
                  <button className={page === "orders" ? primary : btn} onClick={() => open("orders")}>
                    Заказы · {orders.length}
                  </button>
                  {admin && (
                    <button aria-label="Настройки" className={btn} onClick={() => open("settings")}>
                      <Settings2 size={15} />
                    </button>
                  )}
                  <button className={btn} onClick={refresh} aria-label="Обновить отчёты">
                    <RefreshCw size={14} />
                  </button>
                  {canCreate && (
                    <button className={primary} onClick={() => open("new")}>
                      <Plus size={14} />
                      Новая проверка
                    </button>
                  )}
                </>
              )}
            </header>
            {(failure || reports.error || history.error) && (
              <p role="alert" className="mb-2 text-danger">
                {failure || reports.error || history.error}
              </p>
            )}
            {page === "class" && <Roster reports={rows} students={students} open={open} />}
            {page === "orders" && (
              <div className="space-y-2">
                {orders.map((o) => (
                  <div
                    key={o.order_id}
                    className="space-y-3 rounded-xl border border-line bg-surface p-3"
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <strong>{date(o.created_at)} · №{o.order_id.slice(-6)}</strong>
                    <span>{o.status === "queued" ? (o.prepared < o.attempts_count ? "Подготовка записей" : o.checked ? "Идёт проверка" : "Кадры готовы") : o.status === "paid" && !o.amount_kop ? "Принят" : names[o.status]}</span>
                    <span>{money(o.amount_kop)}{!o.amount_kop ? " · свои устройства" : history.data?.test_mode ? " · тест" : ""}</span>
                    {!o.amount_kop && !preview && (
                      <a className="ml-auto text-brand-text hover:underline" href="/dashboard/compute-devices" target="_blank" rel="noopener">Мои устройства ↗</a>
                    )}
                    </div>
                    <Stages order={o} personal={!o.amount_kop} live={o.status === "queued"} />
                    {o.status === "pending" && history.data?.test_mode && (
                      <button disabled={!!running} className={primary} onClick={() => void launch(o)}>
                        Продолжить без списания
                      </button>
                    )}
                  </div>
                ))}
                {!orders.length && "Заказов пока нет"}
              </div>
            )}
            {page === "new" && canCreate && (
              <SelectAttempts
                personalOnly={!history.data?.test_mode}
                api={api}
                id={id}
                students={students}
                refresh={refresh}
                done={() => open("orders")}
              />
            )}
            {page === "settings" && admin && <Settings api={api} />}
            {page === "report" &&
              (selected ? (
                <Detail
                  key={attempt}
                  api={api}
                  id={id}
                  attempt={attempt}
                  initial={task}
                  back={() => open("class")}
                  refresh={refresh}
                />
              ) : (
                <button className={btn} onClick={() => open("class")}>
                  Отчёт недоступен · К классу
                </button>
              ))}
          </div>
        </Window>
      )}
    </ReviewContext.Provider>
  );
}
