"use client";
import { useEffect, useState } from "react";
import { Cpu, Laptop, RefreshCw, History } from "lucide-react";
import { api } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import type { Device } from "./types";
import { Meter, Stages } from "./progress";

type Personal = {
  order_id: string;
  assignment_id: string;
  prepared: number;
  checked: number;
  attempts_count: number;
  created_at: string;
};
type Entry = { device: string; order: string };
export type Activity = {
  at: string;
  devices: Device[];
  history: (Entry & { count: number; ms: number; last: string })[];
  work: (Entry & { checked: number; frames: number; started: string; tries: number })[];
  decisions: (Entry & { joined: boolean })[];
  orders: { order: string; checked: number; frames: number }[];
};
const base = "/api/compute/v1/devices";
const btn = "rounded-lg border border-line px-2.5 py-1.5 hover:bg-muted disabled:opacity-50";
function stamp(value: string) {
  return new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  return s >= 3600
    ? Math.floor(s / 3600) + " ч " + Math.floor((s % 3600) / 60) + " мин"
    : Math.floor(s / 60) + " мин " + (s % 60) + " с";
}
export function ActivityView({ demo }: { demo?: { activity: Activity; personal: Personal[] } }) {
  const { data, error, reload } = useLoad(
    async () => demo?.activity ?? api<Activity>("/api/compute/v1/activity"),
  );
  const personal = useLoad(async () => demo?.personal ?? api<Personal[]>("/api/proctoring/personal-orders"));
  const refresh = personal.reload;
  useEffect(() => {
    if (demo) return;
    const sync = () => {
      if (!document.hidden) {
        void reload();
        void refresh();
      }
    };
    const timer = setInterval(sync, 5000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [demo, reload, refresh]);
  const [code, setCode] = useState(""),
    [name, setName] = useState("Мой Mac"),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState("");
  useEffect(() => {
    if (demo) return;
    const read = () => {
      const value = window.location.hash.slice(1);
      if (/^[a-f0-9]{64}$/.test(value)) setCode(value);
    };
    const id = setTimeout(read, 0);
    window.addEventListener("hashchange", read);
    return () => {
      clearTimeout(id);
      window.removeEventListener("hashchange", read);
    };
  }, [demo]);
  async function act(device?: Device, action?: string) {
    if (demo || busy || (action === "revoke" && !confirm("Отключить компьютер и отозвать его ключ?"))) return;
    setBusy(true);
    setFailure("");
    try {
      await api(base + (device ? "/" + device.id : ""), {
        method: "POST",
        body: device ? { action } : { fingerprint: code, name },
      });
      if (!device) {
        setCode("");
        window.history.replaceState(null, "", window.location.pathname);
      }
      await reload();
    } catch (e) {
      setFailure(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-4 pb-8 text-xs">
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">Мои устройства</h1>
          <p className="mt-1 text-fg-soft">
            ТестМатика ИИ-анализ ·{" "}
            {demo ? "Демонстрационные данные" : data ? "Обновлено " + stamp(data.at) : "Подключение…"}
          </p>
        </div>
        <button
          className={btn + " flex items-center gap-2"}
          disabled={!!demo}
          onClick={() => {
            void reload();
            void refresh();
          }}
        >
          <RefreshCw size={13} />
          Обновить
        </button>
      </header>
      {(error || failure || personal.error) && (
        <p role="alert" className="text-danger">
          {error || failure || personal.error} {data && "Показаны последние полученные данные."}
        </p>
      )}
      {code && (
        <section className="space-y-3 rounded-xl border border-brand bg-surface p-4">
          <h2 className="font-semibold">Новый компьютер · {code.slice(0, 10).toUpperCase()}</h2>
          <p>Подтверждайте только свой код. Устройство получит доступ к кадрам ваших заявок.</p>
          <input
            aria-label="Название компьютера"
            className={btn + " mr-2 bg-surface"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
          />
          <button
            className="rounded-lg bg-brand-fill px-3 py-2 text-on-brand"
            disabled={busy || !name.trim()}
            onClick={() => act()}
          >
            Код совпадает, подключить
          </button>
        </section>
      )}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Cpu size={16} />
          Текущие заказы {personal.data?.length ? "· " + personal.data.length : ""}
        </h2>
        {personal.data?.length === 0 && (
          <p className="text-fg-soft">Нет активных заказов на своих устройствах.</p>
        )}
        {personal.data?.map((o) => {
          const frames = data?.orders.find((x) => x.order === o.order_id);
          const busy = data?.work.some((x) => x.order === o.order_id);
          const cpu = o.prepared < o.attempts_count;
          return (
            <article key={o.order_id} className="space-y-3 rounded-xl border border-line bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong>№{o.order_id.slice(-6)}</strong>
                <span className="text-fg-soft">{stamp(o.created_at)}</span>
                <span className="rounded-full bg-muted px-2 py-1 font-medium text-brand-text">
                  {cpu
                    ? "На сервере"
                    : busy
                      ? "На устройстве"
                      : frames && frames.checked < frames.frames
                        ? "В очереди"
                        : "Передача данных"}
                </span>
                {!demo && (
                  <a
                    className="ml-auto text-brand-text hover:underline"
                    href={"/dashboard/assignments/" + o.assignment_id}
                  >
                    К работе ↗
                  </a>
                )}
              </div>
              <Stages order={o} personal live frames={frames} processing={busy} />
              {frames && (
                <Meter label="Все кадры заказа" total={frames.frames} value={frames.checked} running={busy} />
              )}
            </article>
          );
        })}
      </section>
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Laptop size={16} />
          Компьютеры {data && "· " + data.devices.length}
        </h2>
        {data?.devices.map((d) => {
          const online = d.seen && Date.parse(data.at) - Date.parse(d.seen) < 30000;
          const active = data.work.find((x) => x.device === d.id);
          const rows = data.history.filter((x) => x.device === d.id);
          const count = rows.reduce((n, r) => n + r.count, 0),
            ms = rows.reduce((n, r) => n + r.ms, 0);
          const state = d.paused
            ? "Пауза"
            : !online
              ? d.seen
                ? "Нет связи"
                : "Подключение"
              : active
                ? "Анализирует"
                : "На связи";
          return (
            <article key={d.id} className="rounded-xl border border-line bg-surface">
              <div className="flex flex-wrap items-center gap-2 p-3">
                <div className="mr-auto">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="break-all text-sm">{d.name}</strong>
                    <span className="flex items-center gap-1.5">
                      <i
                        className={
                          "size-2 rounded-full " +
                          (d.paused ? "bg-sun" : online ? "bg-brand" : "bg-fg-soft/50")
                        }
                      />
                      {state}
                    </span>
                  </div>
                  <p className="mt-1 text-fg-soft">
                    {d.chip || "Mac"}
                    {d.ram > 0 && " · " + d.ram + " ГБ"}
                    {d.version && " · v" + d.version} ·{" "}
                    {d.network ? "Сеть и свои заявки" : "Только свои заявки"}
                  </p>
                </div>
                <span title="Меняется в приложении на Mac" className="mr-2">
                  Автоприём {d.auto ? "включён" : "выключен"}
                </span>
                <button
                  className={btn}
                  disabled={busy || !!demo}
                  onClick={() => act(d, d.paused ? "resume" : "pause")}
                >
                  {d.paused ? "Возобновить" : "Пауза"}
                </button>
                <button
                  className={btn + " text-danger"}
                  disabled={busy || !!demo}
                  onClick={() => act(d, "revoke")}
                >
                  Отозвать
                </button>
              </div>
              <div className="space-y-2 border-y border-line bg-muted/40 p-3">
                {active ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <b>
                        №{active.order.slice(-6)} · {online ? "Анализ задания" : "Последнее задание"}
                      </b>
                      <span>
                        Кадров проверено {active.checked} из {active.frames} · попытка {active.tries}
                      </span>
                    </div>
                    <Meter
                      label={"Задание на " + d.name}
                      value={active.checked}
                      total={active.frames}
                      running={!!online && !d.paused}
                    />
                    <p className="text-fg-soft">Начало текущего кадра · {stamp(active.started)}</p>
                  </>
                ) : (
                  <p>
                    {d.paused
                      ? "Выдача заданий приостановлена"
                      : !online
                        ? "Нет актуальных данных с компьютера"
                        : "Нет выполняемых заданий"}
                  </p>
                )}
                {data.orders
                  .filter((x) => x.checked < x.frames && x.order !== active?.order)
                  .map((x) => {
                    const choice = data.decisions.find((y) => y.order === x.order && y.device === d.id);
                    return (
                      <p key={x.order}>
                        №{x.order.slice(-6)} ·{" "}
                        {choice
                          ? choice.joined
                            ? "Принято"
                            : "Отклонено"
                          : d.auto
                            ? "Автоприём"
                            : "Ожидает решения в приложении"}{" "}
                        · осталось {x.frames - x.checked} кадров
                      </p>
                    );
                  })}
              </div>
              <div className="grid grid-cols-2 gap-3 p-3 tabular-nums sm:grid-cols-4">
                {[
                  ["Кадры за 24 ч", count],
                  ["Время обработки", duration(ms)],
                  ["На кадр", count ? (ms / count / 1000).toFixed(1).replace(".", ",") + " с" : "—"],
                  ["Последний сигнал", d.seen ? stamp(d.seen) : "—"],
                ].map(([label, v]) => (
                  <div key={label}>
                    <div className="mb-1 text-[11px] text-fg-soft">{label}</div>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              {rows.length > 0 && (
                <details className="border-t border-line p-3" open>
                  <summary className="cursor-pointer font-medium">
                    <History size={14} className="mr-1 inline" />
                    История за 24 часа · {rows.length}
                  </summary>
                  <div className="mt-2 hidden gap-2 text-fg-soft sm:grid sm:grid-cols-4">
                    <span>Заказ</span>
                    <span>Последний кадр</span>
                    <span>Кадры</span>
                    <span>Время обработки</span>
                  </div>
                  {rows.map((r) => (
                    <div
                      key={r.order}
                      className="mt-1 grid grid-cols-2 gap-2 border-t border-line pt-1.5 tabular-nums sm:grid-cols-4"
                    >
                      <strong>№{r.order.slice(-6)}</strong>
                      <span>{stamp(r.last)}</span>
                      <span>
                        <span className="text-fg-soft sm:hidden">Кадры · </span>
                        {r.count}
                      </span>
                      <span>
                        <span className="text-fg-soft sm:hidden">Время · </span>
                        {duration(r.ms)}
                      </span>
                    </div>
                  ))}
                </details>
              )}
            </article>
          );
        })}
        {!code && (
          <p className="text-fg-soft">
            Чтобы добавить компьютер, откройте «ТестМатика ИИ-анализ» на Mac, нажмите «Подключить» и сверьте
            код. Автоприём настраивается в приложении.
          </p>
        )}
      </section>
    </main>
  );
}
