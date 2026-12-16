"use client";

import { autoUpdate, computePosition, flip, offset, shift, size } from "@floating-ui/dom";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  SlidersHorizontal,
  BookOpen,
  Hand,
  MonitorPause,
  Play,
  Pause,
  History,
} from "lucide-react";
import { rebaseCode } from "@/lib/code-sync";
import { ApiError, assessment, classroom, type Assignment, type Revision, type TaskFull } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { Markdown } from "./markdown";
import { TestsTable } from "./code-results";
import { CodeEditor } from "./code-editor";
import { Alert, Modal, Spinner } from "./ui";

const action =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50";

export function ModuleLaunch({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const groups = useLoad(() => (open ? classroom.groups() : Promise.resolve([])), [open]);
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const button = trigger.current;
    const panel = menu.current;
    if (!open || !button || !panel) return;

    // После переноса кнопка может оказаться у любого края рабочей области.
    const bounds = { boundary: button.closest("main") ?? document.documentElement, padding: 8 };
    const stop = autoUpdate(button, panel, () => {
      void computePosition(button, panel, {
        placement: "bottom-start",
        middleware: [
          offset(6),
          flip(bounds),
          shift(bounds),
          size({
            ...bounds,
            apply({ availableHeight, availableWidth }) {
              panel.style.maxHeight = `${Math.max(0, Math.min(288, availableHeight))}px`;
              panel.style.maxWidth = `${Math.max(0, availableWidth)}px`;
            },
          }),
        ],
      }).then(({ x, y }) => {
        Object.assign(panel.style, { left: `${x}px`, top: `${y}px`, visibility: "visible" });
      });
    });
    function dismiss(event: Event) {
      if (event.target instanceof Node && !panel?.contains(event.target) && !button?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        button?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      stop();
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="relative">
      <button ref={trigger} type="button" aria-expanded={open} className={action} onClick={() => {
        setError("");
        setOpen(!open);
      }}>
        <Play size={15} />
        Начать урок
      </button>
      {open && (
        <div ref={menu} className="invisible absolute left-0 top-0 z-30 w-64 overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 shadow-lg">
          <p className="px-2 py-1 text-xs text-fg-soft">Выберите класс для урока</p>
          {(error || groups.error) && <Alert>{error || groups.error}</Alert>}
          {groups.data?.length === 0 && <p className="p-2 text-sm">Добавьте класс с учениками</p>}
          {groups.data?.map((g) => (
            <button
              disabled={busy}
              key={g.id}
              className="block w-full rounded-lg p-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-muted"
              onClick={async () => {
                setBusy(true);
                try {
                  const a = await assessment.moduleLesson(id, g.id);
                  router.push("/dashboard/assignments/" + a.id);
                } catch (e) {
                  setError(errorText(e));
                  setBusy(false);
                }
              }}
            >
              {g.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function KeyView({ task }: { task: TaskFull }) {
  const answer =
    task.answers?.map((x) => x.value).join(" или ") ||
    task.options
      .filter((o) => o.is_correct)
      .map((o) => o.text)
      .join(", ");
  return (
    <div className="space-y-2 rounded-xl bg-muted/70 p-2 text-[13px]">
      {answer && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 leading-6">
          <span className="font-medium text-fg-soft">Верный ответ:</span>
          <div className="min-w-0 font-semibold text-fg"><Markdown text={answer} compact /></div>
        </div>
      )}
      {task.tests?.length ? (
        <TestsTable tests={task.tests}/>
      ) : null}
      {task.explanation ? (
        <details className="group">
          <summary className="inline-flex h-7 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-xs font-medium hover:border-brand/50 [&::-webkit-details-marker]:hidden">
            <BookOpen size={13}/>Разбор<ChevronDown size={12} className="transition-transform group-open:rotate-180"/>
          </summary>
          <div className="pt-2"><Markdown text={task.explanation} compact /></div>
        </details>
      ) : (
        !answer && !task.tests?.length && <span>Автор не добавил ответ или разбор.</span>
      )}
    </div>
  );
}

function Guide({ id }: { id: string }) {
  const guide = useLoad(() => assessment.guide(id), [id]);
  const [variant, setVariant] = useState(0);
  const [index, setIndex] = useState(0);
  if (guide.error) return <Alert>{guide.error}</Alert>;
  if (!guide.data) return <Spinner />;
  const tasks = guide.data[variant] ?? [];
  const task = tasks[index];
  return (
    <>
      <div className="flex flex-wrap items-center gap-1 border-b border-line p-2">
        {guide.data.length > 1 && (
          <select
            aria-label="Вариант"
            value={variant}
            className="mr-1 h-7 rounded-md border border-line bg-surface pl-2 text-xs"
            onChange={(e) => {
              setVariant(Number(e.target.value));
              setIndex(0);
            }}
          >
            {guide.data.map((_, i) => (
              <option key={i} value={i}>
                Вариант {i + 1}
              </option>
            ))}
          </select>
        )}
        {tasks.map((t, i) => (
          <button
            key={t.id}
            aria-label={`Задание ${i + 1}. ${t.title}`}
            title={t.title}
            aria-pressed={index === i}
            onClick={() => setIndex(i)}
            className="size-7 rounded-md bg-muted text-xs font-medium tabular-nums hover:ring-1 hover:ring-line aria-pressed:bg-fg aria-pressed:text-surface"
          >
            {i + 1}
          </button>
        ))}
      </div>
      {task ? (
        <div key={task.id} className="min-h-0 space-y-2 overflow-y-auto overscroll-contain p-3 text-[13px]">
          <h3 className="font-semibold">{task.title}</h3>
          <Markdown text={task.statement} compact />
          {!!task.options.length && (
            <ol className="list-decimal pl-5">
              {task.options.map((o) => (
                <li key={o.id}>
                  <Markdown text={o.text} compact />
                </li>
              ))}
            </ol>
          )}
          <KeyView task={task} />
        </div>
      ) : (
        <p className="p-3">Нет доступных заданий</p>
      )}
    </>
  );
}

const tool =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium hover:bg-muted aria-expanded:bg-muted";
export function LessonControls({
  a,
  reload,
  finish,
  children,
}: {
  a: Assignment;
  reload: () => void;
  finish: React.ReactNode;
  children: React.ReactNode;
}) {
  const [panel, setPanel] = useState<"guide" | "manage" | null>(null);
  const [error, setError] = useState("");
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    function outside(e: PointerEvent) {
      if (!group.current?.contains(e.target as Node)) setPanel(null);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        group.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
        setPanel(null);
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);
  async function control(query: string) {
    try {
      await assessment.control(a.id, query);
      reload();
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <section className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <div ref={group} className="relative inline-flex rounded-lg bg-surface ring-1 ring-line">
          <button
            className={tool}
            aria-label="Задания и ответы"
            aria-expanded={panel === "guide"}
            onClick={() => setPanel(panel === "guide" ? null : "guide")}
          >
            <BookOpen size={14} />
            Задания и ответы
          </button>
          <div className="my-2 w-px bg-line" />
          <button
            className={tool}
            aria-expanded={panel === "manage"}
            onClick={() => setPanel(panel === "manage" ? null : "manage")}
          >
            <SlidersHorizontal size={14} />
            Управление
            <ChevronDown size={12} />
          </button>
          {panel === "manage" && (
            <div className="absolute right-0 top-full z-40 mt-1.5 max-h-[60dvh] w-64 overflow-auto overscroll-contain rounded-xl border border-line bg-surface p-1 shadow-lg">
              {!a.closed && (
                <div className="mb-1 border-b border-line pb-1">
                  <button
                    role="switch"
                    aria-checked={a.hands_enabled}
                    className={tool + " w-full justify-start! whitespace-nowrap"}
                    onClick={() => control("hands=" + !a.hands_enabled)}
                  >
                    <Hand size={14} />
                    Поднятие руки
                    <span
                      className={
                        "ml-auto flex h-4 w-7 shrink-0 rounded-full p-0.5 " +
                        (a.hands_enabled ? "justify-end bg-brand" : "bg-fg-soft")
                      }
                    >
                      <span className="size-3 rounded-full bg-surface" />
                    </span>
                  </button>
                </div>
              )}
              <div
                className="lesson-actions"
                onClick={(e) => {
                  if ((e.target as Element).closest(".lesson-actions > button,.lesson-actions > a")) setPanel(null);
                }}
              >
                {children}
              </div>
            </div>
          )}
          {panel === "guide" && (
            <div className="absolute left-0 top-full z-40 mt-1.5 flex max-h-[min(60dvh,520px)] w-[min(31rem,90vw)] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
              <Guide id={a.id} />
            </div>
          )}
        </div>
        {!a.closed && (
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <button
              className={tool + " bg-surface ring-1 ring-line aria-pressed:bg-fg aria-pressed:text-surface"}
              aria-pressed={!!a.paused_at}
              onClick={() => control("paused=" + !a.paused_at)}
            >
              <MonitorPause size={14} />
              {a.paused_at ? "Продолжить" : "Внимание на доску"}
            </button>
            {finish}
          </div>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      {a.paused_at && (
        <p className="text-xs font-medium text-brand-text">Экраны учеников закрыты. Таймеры приостановлены.</p>
      )}
    </section>
  );
}

const smallAction = "inline-flex h-7 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-xs font-medium hover:bg-muted disabled:opacity-50";

export function LiveCode({
  id,
  task,
  initial,
  onSource,
  active,
}: {
  id: string;
  task: string;
  initial: string;
  onSource: (value: string) => void;
  active: boolean;
}) {
  const [rows, setRows] = useState<Revision[]>([]);
  const [pos, setPos] = useState<number | null>(null);
  const [source, setSource] = useState(initial);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const input = useRef<(value: string) => void>(() => {});
  const base = useRef({ version: 0, code: initial });
  const local = useRef(initial);
  useEffect(() => onSource(source), [source, onSource]);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [skip, setSkip] = useState(true);
  useEffect(() => {
    let stopped = false;
    let pending = false;
    let retry: ReturnType<typeof setTimeout>;
    let initialized = false;
    async function sync() {
      if (pending) return;
      pending = true;
      try {
        // Один последовательный цикл на документ. Полученные правки не заменяют ввод
        // педагога, даже если он продолжал печатать во время запроса.
        do {
          const items = await assessment.codeHistory(id, task, base.current.version);
          if (stopped && local.current === base.current.code) return;
          const last = items.at(-1);
          if (last) {
            local.current = rebaseCode(base.current.code, local.current, last.code);
            base.current = last;
            setRows(prev => [...prev, ...items]);
            setSource(local.current);
          }
          if (items.length < 100) break;
        } while (true);
        initialized = true;
        setReady(true);
        if (active && local.current !== base.current.code) {
          const code = local.current;
          const version = await assessment.editCode(id, task, code, base.current.version);
          base.current = {version, code};
          setRows(prev => [...prev, {version, code, teacher:true, at:new Date().toISOString()}]);
        }
        setSaving(local.current !== base.current.code);
        setError("");
      } catch (e) {
        if (!(e instanceof ApiError && e.code === "new_version")) {
          setError(errorText(e));
          return;
        }
        // Ученик сохранил ответ между чтением и записью. Повторяем с новой базой.
      } finally {
        pending = false;
      }
      if (active && local.current !== base.current.code) retry = setTimeout(sync, 80);
    }
    input.current = value => {
      if (!initialized || !active) return;
      local.current = value;
      setSource(value);
      setSaving(true);
      clearTimeout(retry);
      retry = setTimeout(sync, 160);
    };
    void sync();
    const timer = active ? setInterval(sync, 550) : undefined;
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(timer);
      if (local.current !== base.current.code) void sync();
    };
  }, [id, task, active]);
  const latest = rows.at(-1);
  const index = pos ?? rows.length - 1;
  const current = rows[index];
  useEffect(() => {
    if (!playing || !current || !rows[index + 1]) return;
    const diff = Date.parse(rows[index + 1].at) - Date.parse(current.at);
    const timer = setTimeout(
      () => {
        setPos(index + 1);
        if (index + 2 >= rows.length) setPlaying(false);
      },
      Math.max(100, (skip ? Math.min(diff, 1800) : diff) / speed),
    );
    return () => clearTimeout(timer);
  }, [index, rows, current, playing, skip, speed]);
  const value = current?.code ?? initial;
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={smallAction}
          disabled={!rows.length}
          onClick={() => {
            setPlaying(false);
            setPos(pos === null ? 0 : null);
          }}
        >
          <History size={15} />
          {pos === null ? "История · " + rows.length : "К текущему коду"}
        </button>
        {active && <span className="text-fg-soft" aria-live="polite">
          {!ready ? "Подключение…" : saving ? "Сохранение…" : "Совместный редактор"}
        </span>}
        {latest && <span className="ml-auto text-fg-soft">
          {latest.teacher ? "Педагог" : "Ученик"} · {new Date(latest.at).toLocaleTimeString("ru")}
        </span>}
      </div>
      <CodeEditor
        value={source}
        readOnly={!active || !ready}
        onChange={value => input.current(value)}
        minHeight="150px"
        presentation="dark-panel"
      />
      {error && <Alert>{error}</Alert>}
      {pos !== null && current && (
        <Modal wide compact open title="История кода" onClose={()=>{setPlaying(false);setPos(null);}}>
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between text-fg-soft">
            <span>{current.teacher ? "Правка педагога" : "Ученик"} · {new Date(current.at).toLocaleTimeString("ru")}</span>
            <span className="tabular-nums">Версия {index+1} из {rows.length}</span>
          </div>
          <div className="overflow-auto rounded-xl [&_.cm-scroller]:max-h-[50dvh]">
            <CodeEditor readOnly value={value} minHeight="min(36dvh,300px)" presentation="dark-panel"/>
          </div>
          <input
            aria-label="Версия кода"
            className="w-full accent-brand"
            type="range"
            min={0}
            max={rows.length - 1}
            value={index}
            onChange={(e) => {
              setPlaying(false);
              setPos(+e.target.value);
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={smallAction}
              aria-label={playing?"Пауза":"Воспроизвести историю"} disabled={rows.length < 2}
              onClick={() => {
                if (index === rows.length - 1) setPos(0);
                setPlaying(!playing);
              }}
            >
              {playing ? <Pause size={14} /> : <Play size={14} />} {playing?"Пауза":"Воспроизвести"}
            </button>
            <select aria-label="Скорость" className="h-7 rounded-lg border border-line bg-surface pl-2 text-xs" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
              {[1, 2, 5, 10].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} /> Пропускать паузы
            </label>
          </div>
        </div>
        </Modal>
      )}
    </div>
  );
}
