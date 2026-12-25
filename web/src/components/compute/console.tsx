"use client";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ChevronRight,
  CirclePause,
  Clock3,
  Cpu,
  Frame,
  Gauge,
  Laptop,
  Layers3,
  Monitor,
  Network,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Unplug,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import type { Device, Snapshot, Unit } from "./types";

const base = "/api/compute/v1";
const card = "rounded-2xl border border-line bg-surface";
const btn =
  "inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 font-medium hover:bg-muted disabled:opacity-50";
const fmt = (n: number) => n.toLocaleString("ru-RU");
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
const sum = (units: Unit[], field: "checked" | "frames") =>
  units.reduce((s, u) => s + u[field], 0);
const names = ["Заняты", "Свободны", "На паузе", "Не в сети", "Отключены"];
const colors = [
  "var(--brand)",
  "var(--sky)",
  "var(--sun)",
  "var(--line)",
  "var(--danger)",
];

function Chart({ values, labels }: { values: number[]; labels: string[] }) {
  const [hover, setHover] = useState<number>();
  const peak = Math.max(1, ...values);
  const x = (i: number) => (i * 720) / (values.length - 1);
  const y = (n: number) => 130 - (n * 118) / peak;
  const path = values
    .map((n, i) =>
      i === 0
        ? "M0 " + y(n)
        : "C" +
          [x(i - 0.5), y(values[i - 1]), x(i - 0.5), y(n), x(i), y(n)].join(
            " ",
          ),
    )
    .join(" ");
  const idx =
    hover != null && hover < values.length ? hover : values.length - 1;
  return (
    <div className="mt-3 flex gap-3 text-[11px] text-fg-soft">
      <div className="flex h-[134px] flex-col justify-between pt-1 text-right">
        {[1, 0.66, 0.33, 0].map((f) => (
          <span key={f}>{fmt(Math.round(peak * f))}</span>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        <svg
          viewBox="0 0 720 136"
          preserveAspectRatio="none"
          className="h-[136px] w-full overflow-visible"
          role="img"
          aria-label="Обработанные кадры по часам"
        >
          <defs>
            <linearGradient id="throughput" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--brand)" stopOpacity=".32" />
              <stop offset="1" stopColor="var(--brand)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {[12, 51, 91, 130].map((h) => (
            <path
              key={h}
              d={"M0 " + h + "H720"}
              stroke="var(--line)"
              strokeDasharray="4 4"
            />
          ))}
          <path d={path + " V130 H0 Z"} fill="url(#throughput)" />
          <path
            d={path}
            fill="none"
            stroke="var(--brand)"
            strokeWidth="2.6"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={"M" + x(idx) + " 10V130"}
            stroke="var(--brand)"
            strokeDasharray="3 3"
          />
        </svg>
        <div
          className="absolute inset-x-0 top-0 flex h-[136px] justify-between"
          onMouseLeave={() => setHover(undefined)}
        >
          {values.map((n, i) => (
            <button
              key={i}
              aria-label={labels[i] + " · " + n + " кадров"}
              className="flex-1"
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onClick={() => setHover(i)}
            />
          ))}
        </div>
        <span
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-brand shadow"
          style={{ left: x(idx) / 7.2 + "%", top: y(values[idx]) }}
        />
        <span
          className="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded-md bg-fg px-2 py-1 text-surface"
          style={{
            left: Math.max(9, Math.min(91, x(idx) / 7.2)) + "%",
            top:
              y(values[idx]) < 34 ? y(values[idx]) + 10 : y(values[idx]) - 32,
          }}
        >
          {labels[idx]} · {fmt(values[idx])}
        </span>
        <div className="mt-1 flex justify-between">
          {labels
            .filter(
              (_, i) =>
                i % (values.length === 24 ? 4 : 2) === 0 ||
                i === values.length - 1,
            )
            .map((l) => (
              <span key={l}>{l}</span>
            ))}
        </div>
      </div>
    </div>
  );
}

export default function Console({ demo }: { demo?: Snapshot }) {
  const { data, error, reload, setData } = useLoad(() =>
    demo ? Promise.resolve(demo) : api<Snapshot>(base + "/admin"),
  );
  const [live, setLive] = useState(true),
    [range, setRange] = useState(24),
    [tab, setTab] = useState(0),
    [filter, setFilter] = useState(-1),
    [query, setQuery] = useState(""),
    [selected, select] = useState(""),
    [order, showOrder] = useState(""),
    [busy, lock] = useState(false),
    [failure, fail] = useState("");
  useEffect(() => {
    if (!live || demo) return;
    const timer = setInterval(() => {
      if (!document.hidden) void reload();
    }, 12000);
    return () => clearInterval(timer);
  }, [demo, live, reload]);
  useEffect(() => {
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") select("");
    }
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  if (!data)
    return <p className="p-5">{error || "Загружаем состояние сети…"}</p>;
  const { devices, units, orders, history } = data,
    now = Date.parse(data.at);
  const active = (u: Unit) =>
    !!u.until && Date.parse(u.until) > now && !u.finished;
  const state = (d: Device) =>
    d.revoked
      ? 4
      : d.paused
        ? 2
        : !d.seen || now - Date.parse(d.seen) > 60000
          ? 3
          : units.some((u) => u.device === d.id && active(u))
            ? 0
            : 1;
  const counts = names.map(
    (_, i) => devices.filter((d) => state(d) === i).length,
  );
  const tasks = orders.map((o) => {
    const items = units.filter((u) => u.order === o.id),
      total = sum(items, "frames"),
      done = sum(items, "checked"),
      workers = devices.filter((d) =>
        items.some((u) => active(u) && u.device === d.id),
      );
    return {
      ...o,
      items,
      done,
      total,
      workers,
      pc: total ? Math.round((done / total) * 100) : 0,
    };
  });
  const pending = tasks.filter((o) => o.state === "open" && o.done < o.total);
  const buckets = Array.from(
    { length: range },
    (_, i) => Math.floor(now / 3600000) - range + i + 1,
  );
  const period = history.filter(
    (h) => Date.parse(h.hour) >= buckets[0] * 3600000,
  );
  const values = buckets.map((b) =>
    period.reduce(
      (n, h) =>
        n + (Math.floor(Date.parse(h.hour) / 3600000) === b ? h.count : 0),
      0,
    ),
  );
  const frames = values.reduce((a, b) => a + b, 0);
  const seconds = (n: number, ms: number) =>
    n ? (ms / n / 1000).toFixed(1).replace(".", ",") + " с" : "—";
  const metrics = [
    {
      title: "В сети",
      value: counts[0] + counts[1] + " / " + devices.length,
      sub: counts[1] + " свободно",
      icon: Monitor,
      style: "bg-brand/10 text-brand-text",
    },
    {
      title: "Активные заявки",
      value: pending.filter((o) => o.workers.length).length,
      sub: pending.filter((o) => !o.workers.length).length + " в очереди",
      icon: Layers3,
      style: "bg-grape/10 text-grape",
    },
    {
      title: "Кадры за " + range + " ч",
      value: fmt(frames),
      sub: "Пик " + fmt(Math.max(...values)) + " в час",
      icon: Frame,
      style: "bg-sky/10 text-sky",
    },
    {
      title: "Время на кадр",
      value: seconds(
        frames,
        period.reduce((a, h) => a + h.ms, 0),
      ),
      sub: "Среднее за " + range + " ч",
      icon: Gauge,
      style: "bg-sun/15 text-tutor",
    },
    {
      title: "Осталось кадров",
      value: fmt(pending.reduce((a, o) => a + o.total - o.done, 0)),
      sub: units.filter((u) => active(u)).length + " заданий в работе",
      icon: Cpu,
      style: "bg-school/10 text-school",
    },
  ];
  const picked = devices.find((d) => d.id === selected);
  function deviceInfo(d: Device) {
    const h = period.filter((h) => h.device === d.id),
      count = h.reduce((a, v) => a + v.count, 0);
    const unit = units.find((u) => u.device === d.id && active(u));
    return {
      count,
      speed: seconds(
        count,
        h.reduce((a, v) => a + v.ms, 0),
      ),
      unit,
    };
  }
  async function change(d: Device, action: string) {
    if (!data || busy) return;
    if (
      ["revoke", "grant", "remove"].includes(action) &&
      !confirm(
        (
          {
            revoke: "Отключить устройство и отозвать его ключ?",
            grant: "Разрешить обработку чужих заявок на этом устройстве?",
            remove: "Снять допуск к заявкам сети?",
          } as Record<string, string>
        )[action],
      )
    )
      return;
    lock(true);
    fail("");
    try {
      if (demo) {
        const patch = (
          {
            pause: { paused: true },
            resume: { paused: false },
            grant: { network: true },
            remove: { network: false },
            revoke: { revoked: true, network: false },
          } as Record<string, Partial<Device>>
        )[action];
        setData({
          ...data,
          devices: devices.map((v) => (v.id === d.id ? { ...d, ...patch } : v)),
          units: units.map((u) =>
            u.device === d.id &&
            !u.finished &&
            ["remove", "pause", "revoke"].includes(action)
              ? { ...u, device: null, until: null }
              : u,
          ),
        });
      } else {
        await api(base + "/devices/" + d.id, {
          method: "POST",
          body: { action },
        });
        await reload();
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock(false);
    }
  }
  const badge = (d: Device) => (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <i
        className="size-2 rounded-full"
        style={{ background: colors[state(d)] }}
      />
      {["В работе", "Свободно", "Пауза", "Не в сети", "Отключено"][state(d)]}
    </span>
  );
  const rows = devices.filter(
    (d) =>
      (filter === -1 || state(d) === filter) &&
      [d.name, d.chip, d.version]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1536px] space-y-4 text-[13px] tabular-nums text-fg">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-brand-fill p-3 text-on-brand">
            <Network size={24} />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Вычислительная сеть
            </h1>
            <p className="text-xs text-fg-soft">
              ТестМатика ИИ-анализ · {time(data.at)} МСК{" "}
              {demo && "· Демонстрация"}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          {demo ? (
            <button className={btn} onClick={() => setData(demo)}>
              <RefreshCw size={14} />
              Исходные данные
            </button>
          ) : (
            <>
              <button className={btn} onClick={() => setLive(!live)}>
                <span
                  className={
                    "size-2 rounded-full " + (live ? "bg-brand" : "bg-sun")
                  }
                />
                {live ? "Обновление каждые 12 с" : "Обновление на паузе"}
              </button>
              <button aria-label="Обновить" className={btn} onClick={reload}>
                <RefreshCw size={15} />
              </button>
            </>
          )}
        </div>
      </header>
      {(error || failure) && (
        <p role="alert" className="text-danger">
          {error || failure}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {metrics.map(({ title, value, sub, icon: Icon, style }, i) => (
          <section
            key={title}
            className={
              card + " p-4 " + (i === 4 ? "col-span-2 lg:col-span-1" : "")
            }
          >
            <div className="flex items-center justify-between gap-1 font-medium text-fg-soft">
              {title}
              <Icon
                size={28}
                className={"shrink-0 rounded-lg p-1.5 " + style}
              />
            </div>
            <b className="block text-[26px] font-semibold tracking-tight">
              {value}
            </b>
            <p className="text-xs text-fg-soft">{sub}</p>
          </section>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.8fr_1fr]">
        <section className={card + " min-w-0 p-4"}>
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold">
              <Activity size={17} className="text-brand" />
              Кадры по часам
            </h2>
            <div className="flex gap-1 rounded-lg bg-muted p-1">
              {[6, 12, 24].map((n) => (
                <button
                  key={n}
                  aria-pressed={range === n}
                  className={
                    "rounded-md px-2.5 py-1 text-xs " +
                    (range === n
                      ? "bg-surface font-semibold shadow-sm"
                      : "text-fg-soft")
                  }
                  onClick={() => setRange(n)}
                >
                  {n} ч
                </button>
              ))}
            </div>
          </div>
          <Chart
            values={values}
            labels={buckets.map((b) =>
              time(new Date(b * 3600000).toISOString()),
            )}
          />
        </section>
        <section className={card + " p-4"}>
          <h2 className="flex items-center gap-2 font-semibold">
            <Cpu size={17} className="text-brand" />
            Состояние устройств
          </h2>
          <div className="mt-4 flex items-center justify-around gap-4">
            <button
              className="relative size-32 shrink-0 xl:size-36"
              aria-label="Все устройства"
              onClick={() => {
                setFilter(-1);
                setTab(0);
              }}
            >
              <svg viewBox="0 0 120 120" className="-rotate-90">
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  stroke="var(--muted)"
                  strokeWidth="11"
                  fill="none"
                />
                {counts.map(
                  (n, i) =>
                    n > 0 && (
                      <circle
                        key={i}
                        cx="60"
                        cy="60"
                        r="52"
                        fill="none"
                        stroke={colors[i]}
                        strokeWidth="11"
                        pathLength={100}
                        strokeDasharray={
                          Math.max(0.1, (n / devices.length) * 100 - 0.8) +
                          " 100"
                        }
                        strokeDashoffset={
                          (-counts.slice(0, i).reduce((a, b) => a + b, 0) *
                            100) /
                          devices.length
                        }
                      />
                    ),
                )}
              </svg>
              <span className="absolute inset-0 grid place-content-center text-xs text-fg-soft">
                <b className="text-3xl font-semibold text-fg">
                  {devices.length}
                </b>
                Всего
              </span>
            </button>
            <div className="max-w-56 flex-1">
              {counts.map(
                (n, i) =>
                  (n > 0 || i < 4) && (
                    <button
                      key={i}
                      onClick={() => {
                        setTab(0);
                        setFilter(i);
                        setQuery("");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-1.5 py-2 hover:bg-muted"
                    >
                      <span
                        className="size-2.5 rounded-sm"
                        style={{ background: colors[i] }}
                      />
                      {names[i]}
                      <strong className="ml-auto">{n}</strong>
                    </button>
                  ),
              )}
            </div>
          </div>
        </section>
      </div>
      <section className={card + " overflow-hidden"}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap gap-3">
            {["Устройства", "Заявки", "Повторные выдачи"].map((t, i) => (
              <button
                key={i}
                aria-pressed={tab === i}
                onClick={() => setTab(i)}
                className={
                  "border-b-2 pb-1.5 font-semibold " +
                  (tab === i
                    ? "border-brand text-brand-text"
                    : "border-transparent text-fg-soft")
                }
              >
                {t}{" "}
                <span className="ml-1 rounded-md bg-muted px-1.5 py-0.5 text-xs">
                  {
                    [
                      devices.length,
                      orders.length,
                      units.filter((u) => u.tries > 1).length,
                    ][i]
                  }
                </span>
              </button>
            ))}
          </div>
          {tab === 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-2">
                <Search size={14} />
                <input
                  className="w-40 bg-transparent outline-none"
                  placeholder="Устройство, чип, версия"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                aria-label="Состояние"
                className={btn + " bg-surface"}
                value={filter}
                onChange={(e) => setFilter(+e.target.value)}
              >
                <option value="-1">Все состояния</option>
                {names.map((n, i) => (
                  <option value={i} key={i}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div className="overflow-auto">
          <table className="w-full whitespace-nowrap text-left [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-2.5 [&_th]:font-medium">
            <thead className="bg-muted/70 text-xs text-fg-soft">
              <tr>
                {(tab === 0
                  ? [
                      "Устройство",
                      "Состояние",
                      "Контур",
                      "Заявка",
                      "Кадры",
                      "Время / кадр",
                      "Автоприём",
                      "Связь, МСК",
                      "",
                    ]
                  : tab === 1
                    ? [
                        "Заявка",
                        "Очередь",
                        "Статус",
                        "Устройств",
                        "Заданий",
                        "Кадры",
                        "Прогресс",
                        "Создана",
                      ]
                    : [
                        "Заявка",
                        "Задание",
                        "Выдач",
                        "Кадры",
                        "Исполнитель",
                        "Статус",
                      ]
                ).map((n) => (
                  <th key={n}>{n}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {tab === 0 &&
                rows.map((d) => {
                  const { count, speed, unit } = deviceInfo(d);
                  return (
                    <tr key={d.id} className="hover:bg-muted/40">
                      <td>
                        <button
                          className="flex items-center gap-2.5 text-left"
                          onClick={() => select(d.id)}
                        >
                          <Laptop
                            size={30}
                            className="rounded-lg bg-muted p-1.5 text-fg-soft"
                          />
                          <span>
                            <b className="font-semibold">{d.name}</b>
                            <span className="block text-xs text-fg-soft">
                              {d.chip || "Нет данных"}
                              {d.ram
                                ? " · " + d.ram + " ГБ · v" + d.version
                                : ""}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td>{badge(d)}</td>
                      <td>{d.network ? "Сеть" : "Личный"}</td>
                      <td>
                        {unit ? (
                          <button
                            className="text-brand-text"
                            onClick={() => {
                              showOrder(unit.order);
                              setTab(1);
                            }}
                          >
                            №{unit.order.slice(-6)}
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{fmt(count)}</td>
                      <td>{speed}</td>
                      <td>
                        <span className={d.auto?"font-medium text-brand-text":"text-fg-soft"} title="Настраивается только на этом компьютере">{d.auto?"Включён":"Вручную"}</span>
                      </td>
                      <td>{d.seen ? time(d.seen) : "—"}</td>
                      <td>
                        <button
                          className="rounded-lg p-1 hover:bg-muted"
                          aria-label={"Подробнее · " + d.name}
                          onClick={() => select(d.id)}
                        >
                          <ChevronRight size={17} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              {tab === 1 &&
                tasks.map((o) => (
                  <tr
                    key={o.id}
                    className={order === o.id ? "bg-brand/10" : ""}
                  >
                    <td>
                      <button
                        onClick={() => showOrder(o.id === order ? "" : o.id)}
                        className="font-semibold text-brand-text"
                      >
                        №{o.id.slice(-6)}
                      </button>
                    </td>
                    <td>{o.scope === "personal" ? "Личная" : "Сеть"}</td>
                    <td>
                      {o.state === "open"
                        ? o.done === o.total
                          ? "Сборка отчёта"
                          : o.workers.length
                            ? "В работе"
                            : "Ожидает"
                        : o.state === "completed"
                          ? "Готово"
                          : o.state === "expired"
                            ? "Истекла"
                            : o.state === "failed"
                              ? "Ошибка"
                              : "Отменена"}
                    </td>
                    <td>{o.workers.length}</td>
                    <td>
                      {o.items.filter((u) => u.finished).length} /{" "}
                      {o.items.length}
                    </td>
                    <td>
                      {fmt(o.done)} / {fmt(o.total)}
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 rounded bg-muted">
                          <div
                            className="h-full rounded bg-brand"
                            style={{ width: o.pc + "%" }}
                          />
                        </div>
                        {o.pc}%
                      </div>
                    </td>
                    <td>{time(o.created)}</td>
                  </tr>
                ))}
              {tab === 2 &&
                units
                  .filter((u) => u.tries > 1)
                  .map((u) => (
                    <tr key={u.id}>
                      <td>№{u.order.slice(-6)}</td>
                      <td>{u.id.slice(-8)}</td>
                      <td>{u.tries}</td>
                      <td>
                        {u.checked} / {u.frames}
                      </td>
                      <td>
                        {devices.find((d) => d.id === u.device)?.name || "—"}
                      </td>
                      <td>
                        {u.finished
                          ? "Готово"
                          : active(u)
                            ? "В работе"
                            : "Ожидает"}
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
        {![rows.length, tasks.length, units.filter((u) => u.tries > 1).length][
          tab
        ] && (
          <p className="p-6 text-center text-fg-soft">
            Нет данных для отображения
          </p>
        )}
        {tab === 1 &&
          tasks
            .filter((o) => o.id === order)
            .map((o) => (
              <div
                key={o.id}
                className="flex flex-wrap items-center gap-2 border-t border-line p-4"
              >
                <b>№{o.id.slice(-6)} · Исполнители</b>
                {o.workers.length
                  ? o.workers.map((d) => (
                      <button
                        key={d.id}
                        onClick={() => select(d.id)}
                        className={btn}
                      >
                        <Cpu size={15} />
                        {d.name}
                      </button>
                    ))
                  : "Нет активных устройств"}
                <button
                  className="ml-auto"
                  onClick={() => showOrder("")}
                  aria-label="Свернуть"
                >
                  <X size={15} />
                </button>
              </div>
            ))}
      </section>
      {picked && (
        <div
          className="fixed inset-0 z-[100] flex justify-end bg-fg/25"
          onClick={() => select("")}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={picked.name}
            onClick={(e) => e.stopPropagation()}
            className="h-full w-full max-w-[410px] space-y-5 overflow-auto bg-surface p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <button
                className="flex items-center gap-2 text-fg-soft"
                onClick={() => select("")}
              >
                <ArrowLeft size={17} />К списку
              </button>
              {badge(picked)}
            </div>
            <div>
              <h2 className="flex items-center gap-2 text-xl font-semibold">
                <Monitor size={21} />
                {picked.name}
              </h2>
              <p className="mt-1 text-fg-soft">
                {picked.chip} · {picked.ram} ГБ ·{" "}
                {picked.version || "Версия неизвестна"}
              </p>
            </div>
            <dl className={card + " divide-y divide-line px-4"}>
              {[
                [
                  "Последний сигнал",
                  picked.seen ? time(picked.seen) + " МСК" : "Нет",
                ],
                ["Кадров за " + range + " ч", fmt(deviceInfo(picked).count)],
                ["Среднее на кадр", deviceInfo(picked).speed],
                [
                  "Активная заявка",
                  deviceInfo(picked).unit?.order.slice(-6) || "—",
                ],
                [
                  "Доступ к сети",
                  picked.network ? "Разрешён" : "Только свои заявки",
                ],
                ["Автоприём", picked.auto ? "Включён" : "Выключен"],
              ].map(([key, v]) => (
                <div className="flex justify-between py-3" key={key}>
                  <dt className="text-fg-soft">{key}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
            {!picked.revoked && (
              <div className="grid gap-2">
                <button
                  className={btn}
                  disabled={busy}
                  onClick={() =>
                    change(picked, picked.paused ? "resume" : "pause")
                  }
                >
                  {picked.paused ? (
                    <Play size={16} />
                  ) : (
                    <CirclePause size={16} />
                  )}
                  {picked.paused
                    ? "Возобновить"
                    : "Приостановить и освободить задачу"}
                </button>
                <p className="text-xs text-fg-soft">Автоприём настраивается только в приложении на самом компьютере.</p>
                <button
                  className={btn}
                  disabled={busy || (!picked.network && data.network_enabled === false)}
                  onClick={() =>
                    change(picked, picked.network ? "remove" : "grant")
                  }
                >
                  <ShieldCheck size={16} />
                  {picked.network
                    ? "Снять допуск к сети"
                    : "Разрешить работу в сети"}
                </button>
                <button
                  className={btn + " text-danger"}
                  disabled={busy}
                  onClick={() => change(picked, "revoke")}
                >
                  <Unplug size={16} />
                  Отозвать ключ устройства
                </button>
              </div>
            )}
            {failure && (
              <p role="alert" className="text-danger">
                {failure}
              </p>
            )}
            <p className="flex gap-2 text-xs text-fg-soft">
              <Clock3 className="shrink-0" size={15} />
              При потере связи незавершённое задание освободится через две
              минуты после последнего продления.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
