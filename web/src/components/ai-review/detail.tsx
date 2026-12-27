import { useEffect, useState, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Play,
  Check,
  Flag,
  ImageOff,
  Clock3,
  Monitor,
  MessageSquare,
  ArrowLeft,
} from "lucide-react";
import { useLoad, errorText } from "@/lib/hooks";
import type { Client, Frame, Report, Task, Verdict } from "./client";
import { btn, clock, date, field, levels, Metrics, primary, risks, Tag, Window } from "./shared";

const labels: Record<string, string> = {
  tool: "Инструмент",
  task: "ТестМатика",
  source: "Открыт сервис",
  request: "Запрос по заданию",
  solution: "Возможно решение",
  copied: "Признак копирования",
  unknown: "Окно не определено",
  focus_lost: "Смена окна",
  focus_back: "Возврат в окно",
  tab_hidden: "Уход со вкладки",
  tab_visible: "Возврат на вкладку",
  paste: "Вставка",
  answer_delta: "Изменение ответа",
  answer_saved: "Ответ сохранён",
  screen_start: "Начало показа",
  screen_gap: "Разрыв записи",
  task_open: "Открытие задания",
  answer_submitted: "Отправка ответа",
  task_enter: "Открытие задания",
  task_leave: "Выход из задания",
  task_close: "Выход из задания",
  task_view: "Просмотр задания",
  task_switch: "Переход к заданию",
};
export function Shot({ load, large = false }: { load: () => Promise<Blob>; large?: boolean }) {
  const { data, error, reload } = useLoad(load);
  const [src, set] = useState("");
  useEffect(() => {
    if (!data) return;
    const url = URL.createObjectURL(data);
    const t = requestAnimationFrame(() => set(url));
    return () => {
      cancelAnimationFrame(t);
      URL.revokeObjectURL(url);
    };
  }, [data]);
  if (error)
    return (
      <span
        className="flex items-center justify-center gap-1"
        onClick={(e) => {
          e.stopPropagation();
          void reload();
        }}
      >
        <ImageOff size={16} />
        Повторить
      </span>
    );
  // Защищённые кадры открываем из временного Blob, без публичного URL.
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt="Кадр записи экрана" src={src} className={large ? "max-w-none" : "size-full object-contain"} />
  ) : (
    <span>Загрузка…</span>
  );
}
// В хронологии может быть несколько сотен событий. Загружаем только видимую часть.
const episodeLabels: Record<string, string> = {
  source: "Только окно", request: "Запрос по условию", solution: "Возможно решение",
  copied: "Возможно копирование", unrelated: "Связь с условием не подтверждена",
  unresolved: "Адрес не подтверждён", ambiguous: "Число не удалось сверить",
  matched: "Число совпало со сданным", possible: "Совпадение требует сверки",
  different: "Сдан другой ответ",
};
const imageLabels: Record<string, string> = {
  source: "Окно", request: "Запрос", solution: "Решение", copied: "Фрагмент",
  task: "Возврат", unknown: "Сверить",
};
function Thumbnail({ load, wide }: { load: () => Promise<Blob>; wide?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <span
      ref={ref}
      className={wide ? "block aspect-video overflow-hidden rounded bg-muted" :
        "hidden h-6 w-11 shrink-0 overflow-hidden rounded border border-line bg-muted sm:block"}
    >
      {visible && <Shot load={load} />}
    </span>
  );
}
function Movie({ load, frame }: { load: () => Promise<string | null | undefined>; frame: Frame }) {
  const { data, error } = useLoad(async () => ({ url: await load() }));
  const [failed, fail] = useState(false);
  if (failed) return <p className="p-5">Не удалось воспроизвести фрагмент. Откройте запись повторно.</p>;
  return data?.url ? (
    <video
      className="max-h-[80vh] w-full"
      controls
      autoPlay
      src={data.url}
      onError={() => fail(true)}
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = frame.offset_ms / 1000;
      }}
    />
  ) : (
    <p className="p-6">{error ?? (!data ? "Загрузка фрагмента…" : "Запись недоступна")}</p>
  );
}
function Evidence({
  frames,
  selected,
  loadFrame,
  select,
  task,
  report,
  api,
  id,
}: {
  frames: Frame[];
  selected: Frame;
  loadFrame: (f: Frame) => Promise<Blob>;
  select: (f: Frame) => void;
  task: Task;
  report: Report;
  api: Client;
  id: string;
}) {
  const [view, setView] = useState<"image" | "video">();
  const index = frames.indexOf(selected);
  const start = Math.max(0, Math.min(index - 2, frames.length - 5));
  const move = (d: number) => {
    if (frames[index + d]) select(frames[index + d]);
  };
  const controls = (
    <div className="flex items-center gap-1 tabular-nums">
      <button className={btn} aria-label="Предыдущий кадр" disabled={!index} onClick={() => move(-1)}>
        <ChevronLeft size={13} />
      </button>
      <span className="min-w-14 text-center">
        {index + 1} / {frames.length}
      </span>
      <button
        className={btn}
        aria-label="Следующий кадр"
        disabled={index === frames.length - 1}
        onClick={() => move(1)}
      >
        <ChevronRight size={13} />
      </button>
    </div>
  );
  const o = selected.observation;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="flex items-center gap-1.5">
          <Monitor size={15} />
          Кадры экрана
        </strong>
        {controls}
        <button className={btn} disabled={!selected.recording_id} onClick={() => setView("video")}>
          <Play size={13} />
          Запись с {clock(selected.at_ms)}
        </button>
      </div>
      <button
        className="group relative grid aspect-video w-full place-items-center overflow-hidden rounded-lg border border-line bg-muted"
        onClick={() => setView("image")}
        aria-label="Увеличить кадр"
      >
        <Shot key={selected.media_id} load={() => loadFrame(selected)} />
        <span className="absolute right-2 bottom-2 flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-1 font-semibold tabular-nums shadow-sm">
          {clock(selected.at_ms)} <Maximize2 size={14} />
        </span>
      </button>
      <div className="grid grid-cols-5 gap-1.5">
        {frames.slice(start, start + 5).map((f) => (
          <button
            key={f.media_id}
            onClick={() => select(f)}
            className={
              "min-w-0 overflow-hidden rounded-md border-2 text-[11px] tabular-nums " +
              (selected === f ? "border-brand bg-brand/10 font-bold text-brand-text" : "border-line text-fg-soft")
            }
          >
            <span className="grid aspect-video place-items-center overflow-hidden">
              <Shot load={() => loadFrame(f)} />
            </span>
            {clock(f.at_ms)}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-fg-soft">
        <b className="text-fg">{[o?.application, o?.alongside].filter(Boolean).join(" · ") || "Кадр"}</b>
        {o?.description}
        <span className="ml-auto">
          {selected.width} × {selected.height}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-[11px] text-fg-soft">
        Ключевые кадры{" "}
        {task.evidence.map((f) => (
          <button
            className="rounded bg-muted px-1.5 py-1 tabular-nums hover:text-brand-text"
            key={f.media_id}
            onClick={() => select(f)}
          >
            {clock(f.at_ms)}
          </button>
        ))}
        <span className="ml-auto">До {date(task.evidence_expires_at)}</span>
      </div>
      {view && (
        <Window title="Просмотр записи" close={() => setView(undefined)}>
          <div className="flex flex-wrap items-center gap-3 p-3 pr-16">
            <b>
              №{task.number} · {clock(selected.at_ms)}
            </b>
            {controls}
            {view === "image" ? "Исходный размер" : "Запись экрана"}
          </div>
          <div className="max-h-[81dvh] overflow-auto" key={selected.media_id}>
            {view === "image" ? (
              <Shot large load={() => loadFrame(selected)} />
            ) : (
              <Movie frame={selected} load={() => api.recording(id, report, selected)} />
            )}
          </div>
        </Window>
      )}
    </div>
  );
}
function Review({ task, api, update }: { task: Task; api: Client; update: (t: Task) => void }) {
  const [comment, set] = useState(task.comment ?? "");
  const [busy, lock] = useState(false);
  const [error, fail] = useState("");
  async function save(v: Verdict) {
    lock(true);
    fail("");
    try {
      const result = await api.feedback(task.id, v, comment);
      update({ ...task, feedback: v, comment: result.comment, reviewed_at: result.reviewed_at });
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <strong className="mr-auto flex items-center gap-1">
          <MessageSquare size={14} />
          Оцените вывод ИИ
        </strong>
        {(["correct", "false_positive"] as const).map((v) => (
          <button
            disabled={busy}
            aria-pressed={task.feedback === v}
            className={task.feedback === v ? primary : btn}
            key={v}
            onClick={() => void save(v)}
          >
            {v === "correct" ? (
              <>
                <Check size={14} />
                Верно
              </>
            ) : (
              <>
                <Flag size={13} />
                Ложное срабатывание
              </>
            )}
          </button>
        ))}
      </div>
      <input
        aria-label="Комментарий к выводу"
        maxLength={1000}
        className={field + " w-full"}
        placeholder="Комментарий к решению учителя"
        value={comment}
        onChange={(e) => set(e.target.value)}
      />
      <p className="text-[11px] text-fg-soft">
        {error ||
          (busy
            ? "Сохранение…"
            : task.reviewed_at && comment.trim() === (task.comment ?? "")
              ? "Сохранено " + date(task.reviewed_at)
              : "Нажмите на оценку, чтобы сохранить отзыв. Баллы не изменятся.")}
      </p>
    </div>
  );
}
function Analysis({
  task: t,
  report,
  api,
  id,
  update,
}: {
  task: Task;
  report: Report;
  api: Client;
  id: string;
  update: (t: Task) => void;
}) {
  const frames = t.evidence_available
    ? [...(t.reel?.length ? t.reel : t.evidence)].sort((a, b) => a.at_ms - b.at_ms)
    : [];
  // У ленты и увеличенного кадра один запрос. Кэш ограничен текущим заданием.
  const [cache] = useState(() => new Map<string, Promise<Blob>>());
  const loadFrame = (f: Frame) => {
    const hit = cache.get(f.media_id);
    if (hit) return hit;
    const pending = api.frame(report, f).catch((error) => {
      cache.delete(f.media_id);
      throw error;
    });
    if (cache.size >= 12) cache.delete(cache.keys().next().value!);
    cache.set(f.media_id, pending);
    return pending;
  };
  const [focus, set] = useState(t.evidence[0]?.media_id);
  const selected = frames.find((f) => f.media_id === focus) ?? frames[0];
  const select = (f: Frame) => set(f.media_id);
  const b = t.behavior,
    match = b?.numeric_match,
    journey = b?.journey;
  const [filter, change] = useState("all");
  const timeline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = timeline.current;
    const row = list?.querySelector<HTMLButtonElement>("[aria-current=true]");
    if (list && row) list.scrollTop = row.offsetTop - 40;
  }, [selected?.media_id, filter]);
  function stamp(at: number) {
    const f = nearest(at);
    const gap = f ? f.at_ms - at : 0;
    return (
      <button
        disabled={!f}
        className="font-semibold tabular-nums enabled:text-brand-text enabled:underline"
        onClick={() => f && select(f)}
      >
        {clock(at)}
        {!f
          ? " (нет кадра)"
          : gap
            ? " (" + (gap > 0 ? "+" : "") + (gap / 1000).toLocaleString("ru-RU") + " с)"
            : ""}
      </button>
    );
  }
  const rows = [
    ...t.events.map((e) => ({
      at: e.at_ms,
      label:
        (labels[e.kind] ?? "Событие задания") +
        (e.size != null ? " · " + (e.kind === "answer_delta" && e.size > 0 ? "+" : "") + e.size + " симв." : ""),
      kind: e.kind,
      frame: undefined as Frame | undefined,
    })),
    ...frames.map((f) => ({
      at: f.at_ms,
      label: f.observation?.application || "Снимок экрана",
      kind: "frame",
      frame: f,
    })),
  ].sort((a, b) => a.at - b.at);
  const visible = rows.filter(
    (r) =>
      filter === "all" ||
      (filter === "frame"
        ? !!r.frame
        : filter === "edits"
          ? ["paste", "answer_delta", "answer_saved"].includes(r.kind)
          : !r.frame),
  );
  const nearest = (at: number) => {
    const span = t.intervals.find(([a, b]) => a <= at && at < b);
    if (!span) return;
    return frames
      .filter(
        (f) =>
          f.at_ms >= span[0] &&
          f.at_ms < span[1] &&
          Math.abs(f.at_ms - at) <= 3000 &&
          !t.events.some(
            (e) =>
              ["screen_gap", "screen_start"].includes(e.kind) &&
              e.at_ms > Math.min(at, f.at_ms) &&
              e.at_ms <= Math.max(at, f.at_ms),
          ),
      )
      .sort((a, b) => Math.abs(a.at_ms - at) - Math.abs(b.at_ms - at))[0];
  };
  const times = (t.intervals ?? []).map(([a, b]) => clock(a) + "–" + clock(b)).join(", ");
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-base">Задание №{t.number}</strong>
        <Tag risk={t.risk} />
        <span className="flex items-center gap-1 text-fg-soft">
          <Clock3 size={13} />
          {times}
        </span>
        <span className="ml-auto text-[11px] text-fg-soft">
          Правило v{t.rule_version} · Анализ v{t.analysis_version ?? 1}
        </span>
      </div>
      <Metrics
        items={[
          ["На задании", clock(t.duration_ms)],
          ["Вне окна", clock(t.away_ms)],
          ["До ввода", clock(b?.active_before_change_ms)],
          ["Вставки", t.counts.paste ?? 0],
          ["Правки", t.counts.answer_delta ?? 0],
          ["Читаемые кадры", report.demo ? "—" : t.readable + " / " + t.frame_count],
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-[1.24fr_1fr]">
        <div className="min-w-0 space-y-3">
          {selected ? (
            <Evidence {...{ frames, selected, select, loadFrame, task: t, report, api, id }} />
          ) : (
            <div className="grid aspect-video place-items-center rounded-lg bg-muted">
              {t.frame_count && !t.evidence_available ? "Срок доступа к кадрам истёк" : "Нет кадров для проверки"}
            </div>
          )}
          {!!b?.episodes?.length && (
            <details open className="rounded-lg border border-line p-2">
              <summary className="cursor-pointer font-semibold">Эпизоды для проверки · {b.episodes.length}</summary>
              <div className="mt-1 max-h-80 divide-y divide-line overflow-y-auto">
                {b.episodes.map((episode, i) => (
                  <section key={i} className="space-y-1.5 py-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <strong>{episode.source || "Источник не определён"}</strong>
                      <span className="text-fg-soft">Посещение {episode.visit}</span>
                      <span className="ml-auto rounded bg-muted px-1.5 py-0.5 font-medium">
                        {episodeLabels[episode.status] ?? "Сверьте кадр"}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {episode.images.map(({ at, kind }) => {
                        const frame = frames.find(f => f.at_ms === at);
                        return (
                          <button key={at + kind} disabled={!frame} onClick={() => frame && select(frame)}
                            aria-pressed={!!frame && selected === frame}
                            className="min-w-0 rounded-md border border-line p-1 text-[11px] tabular-nums enabled:hover:border-brand aria-pressed:border-brand aria-pressed:text-brand-text">
                            {frame && <Thumbnail key={frame.media_id} wide load={() => loadFrame(frame)} />}
                            {imageLabels[kind]} {clock(at)}{!frame && " · нет кадра"}
                          </button>
                        );
                      })}
                    </div>
                    {episode.saved_ms != null && (
                      <div>{episode.paste_ms != null ? <>Вставка {stamp(episode.paste_ms)}</> :
                        "Вставка не зафиксирована"} · Сохранение {stamp(episode.saved_ms)}</div>
                    )}
                  </section>
                ))}
              </div>
              <p className="text-[11px] text-fg-soft">Кадры и события показывают порядок действий. Способ получения ответа требует проверки.</p>
            </details>
          )}
          {journey && (
            <details open={journey.inserts.length > 0} className="rounded-lg border border-line p-2">
              <summary className="cursor-pointer font-semibold">
                Ход решения · посещений {journey.visits.length} · вставок {journey.inserts.length + journey.outside_pastes}
              </summary>
              <div className="mt-2 max-h-64 space-y-2 overflow-auto text-xs">
                {journey.submitted_ms != null && <div>Ответ отправлен вместе с работой · {clock(journey.submitted_ms)}</div>}
                {journey.inserts.map((p, i) => (
                  <div key={i} className="rounded-md bg-muted p-2 leading-5">
                    <div className="font-semibold">
                      Вставка · {p.size} симв. · {p.saved_growth ? "Сохранён прирост той же длины" :
                        p.saved_ms != null ? "Есть сохранение, длина не подтверждена" : p.late_save_ms != null ? "Позднее сохранение" : "Связь с сохранением не установлена"}
                    </div>
                    {p.seen_ms != null && p.return_ms != null && (
                      <>{p.source} {stamp(p.seen_ms)} → возврат {stamp(p.return_ms)} → </>
                    )}
                    вставка {stamp(p.paste_ms)}
                    {p.saved_ms != null && <> → сохранение {stamp(p.saved_ms)}</>}
                    {p.late_save_ms != null && <div>Сервер подтвердил сохранение этого задания в {clock(p.late_save_ms)} после выхода. {p.late_same_length ? "Прирост той же длины." : "Длина отличается."}</div>}
                    {p.changed_later && <div>Позже в этом посещении ответ изменился.</div>}
                  </div>
                ))}
                {journey.inserts.length > 0 && <p className="text-fg-soft">Содержимое буфера не записывается. Длина и время не доказывают источник ответа.</p>}
                {(journey.outside_saves > 0 || journey.outside_pastes > 0) && (
                  <p>Вне подтверждённых интервалов · сохранений {journey.outside_saves}, вставок {journey.outside_pastes}</p>
                )}
                {journey.visits.map((v, i) => (
                  <details key={i} open={journey.visits.length === 1} className="border-t border-line pt-1.5">
                    <summary className="cursor-pointer tabular-nums">
                      №{i + 1} · {clock(v.start)}–{clock(v.end)} · правок {v.edits} · сохранений {v.saves}
                    </summary>
                    {v.steps.map((s, j) => (
                      <div key={j} className="mt-1 flex flex-wrap items-baseline gap-x-2">
                        {stamp(s.at)} <span>{labels[s.kind] ?? s.kind}{s.value != null && s.value !== "" ? " · " + s.value : ""}</span>
                      </div>
                    ))}
                    {!v.steps.length && <span className="text-fg-soft">В интервале нет кадров и событий ввода.</span>}
                  </details>
                ))}
              </div>
            </details>
          )}
          <details className="rounded-lg border border-line p-2">
            <summary className="cursor-pointer font-semibold">Метрики и посещения · {t.intervals.length}</summary>
            <div className="mt-2 grid grid-cols-2 gap-2 text-fg-soft">
              {Object.entries(t.counts).map(([k, v]) => (
                <span key={k}>
                  {labels[k] ?? "Прочие события"} · {v}
                </span>
              ))}
              <span>Скачки от 80 символов · {b?.large_increases ?? "—"}</span>
              <span>Последнее сохранение · {b?.last_save_ms != null ? stamp(b.last_save_ms) : "—"}</span>
              {t.intervals.map(([a, z], i) => (
                <span key={"visit" + i} className="col-span-2">
                  Посещение {i + 1} · {stamp(a)}–{stamp(z - 1)} · {clock(z - a)}
                </span>
              ))}
              {b?.workspaces?.map((w, i) => (
                <span key={i} className="col-span-2">
                  {w.application} · {stamp(w.first_ms)}–{stamp(w.last_ms)} · кадров {w.frames}
                </span>
              ))}
            </div>
          </details>
        </div>
        <div className="min-w-0 space-y-3">
          <div className="space-y-2 rounded-lg border border-line bg-bg p-3 leading-relaxed">
            <strong>Вывод по заданию</strong>
            <p>{t.explanation}</p>
            {match && (
              <div className="font-medium">
                Число совпало · {match.source} · {stamp(match.seen_ms)} → {stamp(match.saved_ms)} ·{" "}
                {((match.saved_ms - match.seen_ms) / 1000).toLocaleString("ru-RU")} с ·{" "}
                {match.method === "ocr" ? "Qwen и распознавание текста на Mac" : match.confirmed_twice ? "два чтения" : "нужна сверка"}
              </div>
            )}
            {t.limitations.map((l) => (
              <div key={l} className="text-fg-soft">
                {l}
              </div>
            ))}
            <div className="flex flex-wrap gap-1">
              {t.applications.map((app) => {
                const f = frames.find((f) => [f.observation?.application, f.observation?.alongside].includes(app));
                return (
                  <button
                    key={app}
                    disabled={!f}
                    onClick={() => f && select(f)}
                    className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px] enabled:hover:text-brand-text"
                  >
                    {app} · {f ? clock(f.at_ms) : "без кадра"}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <strong>Хронология · {visible.length}</strong>
            <select className={field} aria-label="События" value={filter} onChange={(e) => change(e.target.value)}>
              <option value="all">Все события</option>
              <option value="frame">Кадры</option>
              <option value="edits">Ответ и вставки</option>
              <option value="events">Телеметрия</option>
            </select>
          </div>
          <div ref={timeline} className="relative max-h-56 overflow-y-auto rounded-lg border border-line">
            {visible.map((r, i) => {
              const f = r.frame ?? nearest(r.at);
              const delta = f ? f.at_ms - r.at : 0;
              return (
                <button
                  key={i}
                  aria-current={!!r.frame && selected === f}
                  disabled={!f}
                  onClick={() => f && select(f)}
                  className={
                    "flex w-full items-center gap-2 border-b border-line px-2 py-1.5 min-h-9 text-left last:border-none enabled:hover:bg-muted " +
                    (r.frame && selected === f ? "bg-brand/10 font-semibold" : "")
                  }
                >
                  <span className="tabular-nums text-fg-soft">{clock(r.at)}</span>
                  <span
                    className={
                      "size-1.5 shrink-0 rounded-full " +
                      (r.kind === "paste" ? "bg-sun" : r.frame ? "bg-brand" : "bg-sky")
                    }
                  />
                  <span className="flex-1">{r.label}</span>
                  {f && <Thumbnail key={f.media_id} load={() => loadFrame(f)} />}
                  <span className="text-[11px] tabular-nums text-fg-soft">
                    {!f
                      ? "Нет кадра"
                      : delta
                        ? "Кадр " + (delta > 0 ? "+" : "") + (delta / 1000).toLocaleString("ru-RU") + " с"
                        : r.frame
                          ? "Открыть"
                          : "Кадр"}
                  </span>
                </button>
              );
            })}
            {!visible.length && <p className="p-3">Нет событий</p>}
          </div>
          <Review task={t} api={api} update={update} />
        </div>
      </div>
    </div>
  );
}
export function Detail({
  api,
  id,
  attempt,
  initial,
  back,
  refresh,
}: {
  api: Client;
  id: string;
  attempt: string;
  initial?: string;
  back: () => void;
  refresh: () => void;
}) {
  const { data: r, error, setData } = useLoad(() => api.report(attempt));
  const [key, pick] = useState(initial ?? "");
  const nav = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = nav.current;
    const row = list?.querySelector<HTMLButtonElement>("[aria-pressed=true]");
    if (!list || !row) return;
    list.scrollLeft = row.offsetLeft - list.clientWidth / 2 + row.clientWidth / 2;
    list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2;
  }, [key, r?.attempt_id]);
  if (error || !r)
    return (
      <p className="p-5">
        <button className={btn} onClick={back}>
          <ArrowLeft size={14} />К классу
        </button>{" "}
        {error || "Загрузка отчёта…"}
      </p>
    );
  const t =
    r.tasks.find((t) => t.id === key) ??
    [...r.tasks].sort((a, b) => levels.indexOf(a.risk) - levels.indexOf(b.risk))[0];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-fg-soft">
        <button className={btn} onClick={back}>
          <ArrowLeft size={14} />К классу
        </button>
        <Tag risk={r.risk} />
        Попытка №{r.attempt_number} · {r.model} · Отчёт до {date(r.expires_at)}
        <b className="ml-auto">{r.demo ? "Демо · без распознавания экрана" : "Решение принимает педагог"}</b>
      </div>
      {r.repeated_pauses && (
        <p className="rounded-lg bg-sun/10 p-2">
          №{r.repeated_pauses.numbers.join(", ")} · {r.repeated_pauses.explanation}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-[155px_1fr]">
        <div ref={nav} className="relative flex gap-1 overflow-auto md:max-h-[72dvh] md:flex-col">
          <div className="hidden px-2 py-1 font-semibold md:block">Задания · {r.tasks.length}</div>
          {r.tasks.map((task) => (
            <button
              key={task.id}
              onClick={() => pick(task.id)}
              aria-pressed={task.id === t.id}
              className={
                "shrink-0 rounded-lg border px-2 py-2 text-left " +
                (task.id === t.id ? "border-brand bg-brand/10" : "border-transparent hover:bg-muted")
              }
            >
              <span className="flex items-center gap-2">
                <span className={"size-2 rounded-full " + risks[task.risk][2]} />
                <b>№{task.number}</b>
                {task.feedback && <Check size={12} />}
                <span className="ml-auto tabular-nums">{clock(task.duration_ms)}</span>
              </span>
              <span className="mt-1 block text-[11px] text-fg-soft">
                {risks[task.risk][0]} · {task.frame_count} к.
              </span>
            </button>
          ))}
        </div>
        {t && (
          <Analysis
            key={t.id}
            task={t}
            report={r}
            api={api}
            id={id}
            update={(next) => {
              setData({ ...r, tasks: r.tasks.map((x) => (x.id === t.id ? next : x)) });
              refresh();
            }}
          />
        )}
      </div>
    </div>
  );
}
