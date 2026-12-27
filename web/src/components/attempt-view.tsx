"use client";

import { useAttemptActivity } from "@/lib/attempt-activity";
import { answeredTask, examSteps } from "@/lib/exam-work";
import { ModuleStepBar, moduleShortAnswer, moduleTaskCard } from "./module-steps";
import { ExamSteps } from "@/components/exam-steps";
import { AdSlot } from "@/components/rsya";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { rebaseCode } from "@/lib/code-sync";
import { CodeEditor } from "@/components/code-editor";
import { AttachButton, AttachmentView, UploadChips, useUploads } from "@/components/files";
import { Markdown } from "@/components/markdown";
import { ReviewCorrection, ReviewForm } from "@/components/review-form";
import { defaultRobotConfig } from "@/components/robot/robot-editor";
import { RobotWorkspace } from "@/components/robot/robot-solver";
import { CodeHistory, CodeLimits, CodeSubmit, CodeCheckConsole, FailedTestDetails, resultText } from "@/components/task-solver";
import { Alert, Badge, Button } from "@/components/ui";
import { ApiError, assessment, type Attempt, type AttemptTask, type Submission } from "@/lib/api";
import { useSolutionEffect } from "./solution-effects";
import { celebrateOnce } from "@/lib/confetti";
import { fmtDateTime } from "@/lib/dates";
import { TASK_TYPE_LABELS } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";
import { DEFAULT_KUMIR_STARTER } from "@/lib/kumir";

type Answer = Submission["answer"];

// ---------- таймер ----------

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function fmtLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Обратный отсчёт с поправкой на часы сервера. Когда время вышло — onExpire (сервер сдаст работу сам). */
function Countdown({ until, offset, label, onExpire }: { until: string; offset: number; label: string; onExpire: () => void }) {
  const now = useNow(true);
  const left = new Date(until).getTime() - (now + offset);
  const fired = useRef(false);
  useEffect(() => {
    if (left <= 0 && !fired.current) {
      fired.current = true;
      // Небольшая пауза: сервер даёт несколько секунд запаса на последний ответ.
      const t = setTimeout(onExpire, 6000);
      return () => clearTimeout(t);
    }
  }, [left, onExpire]);
  const urgent = left < 60_000;
  return (
    <span className={`rounded-lg px-3 py-1.5 font-mono text-lg tabular-nums ${urgent ? "bg-danger/10 text-danger" : "bg-muted"}`} role="timer" aria-label={label}>
      {fmtLeft(left)}
    </span>
  );
}

// ---------- ответы ----------

type SaveState = "idle" | "saving" | "saved" | "error";

function PreviousRuns({id, task, total, setCode, initial}: {
  id:string; task:string; total:number; initial?:Submission[]; setCode?:(v:string)=>void;
}) {
  const [offset, setOffset] = useState(0);
  const {data: page, error, reload} = useLoad(()=> !offset && initial ? Promise.resolve(initial) : assessment.ownCodeRuns(id, task, offset), [id, task, offset]);
  const data = !offset && initial ? initial : page;
  if (error) return <button type="button" className="text-xs text-danger" onClick={reload}>{error} · Повторить</button>;
  if (!data) return <span className="text-xs text-fg-soft">Загружаю отправки…</span>;
  return <>
    <CodeHistory submissions={data} setCode={setCode} total={total-offset}/>
    {total>20 && <div className="flex justify-between text-xs text-brand-text">
      <button type="button" disabled={!offset} onClick={()=>setOffset(offset-20)}>← Новее</button>
      <button type="button" disabled={offset+20>=total} onClick={()=>setOffset(offset+20)}>Старее →</button>
    </div>}
  </>;
}

function Program({attemptId, item, code, setCode, snapshot, beforeCheck, lesson, active, onProgress}: {
  onProgress: (id: string, done: boolean) => void;
  snapshot:()=>{code:string;version:number}; attemptId:string; item:AttemptTask; code:string;
  setCode:(v:string)=>void; beforeCheck:()=>Promise<boolean>; lesson?:boolean; active:boolean;
}) {
  const task = item.task;
  const effect = useSolutionEffect();
  const live = item.code_check === "live";
  const [check, setCheck] = useState(item.check);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const passed = !!check?.passed_once || check?.status === "correct";
  useEffect(() => {
    if (lesson) onProgress(task.id, passed);
  }, [lesson, task.id, passed, onProgress]);
  const checking = check?.status === "checking";
  const requested = useRef(false);
  useEffect(() => {
    if (!requested.current || checking) return;
    requested.current = false;
    if (check?.status === "correct") effect?.play();
  }, [check, checking, effect]);

  // Пока песочница проверяет — спрашиваем результат.
  useEffect(() => {
    if (!checking) return;
    const t = setInterval(async () => {
      try {
        const fresh = await assessment.attempt(attemptId);
        setCheck(fresh.tasks.find((x) => x.task.id === item.task.id)?.check ?? null);
      } catch {
        // сеть мигнула — спросим ещё раз
      }
    }, 2000);
    return () => clearInterval(t);
  }, [checking, attemptId, item.task.id]);

  async function run() {
    effect?.prepare();
    setBusy(true);
    setError(undefined);
    try {
      if (!await beforeCheck()) return;
      const current = snapshot();
      const res = await assessment.checkCode(attemptId, item.task.id, current.code, current.version);
      requested.current = true;
      setCheck(res.tasks.find((x) => x.task.id === item.task.id)?.check ?? null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const count = check?.status === "hidden" ? 0 : check?.count ?? 0;
  const {data, error: resultError, reload} = useLoad(
    () => active && count && !checking ? assessment.ownCodeRuns(attemptId, task.id) : Promise.resolve([]),
    [active, count, checking, attemptId, task.id],
  );
  const latest = data?.[0];
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,44%)_minmax(0,1fr)]">
    <div className="min-w-0 space-y-3">
      <div className="tm-card space-y-3 rounded-2xl border border-line bg-surface p-4">
        {lesson ? <h2 className="text-base font-semibold">{task.title}</h2> : null}
        <Markdown text={task.statement} compact={lesson}/>
        {lesson && task.explanation && <details>
          <summary className="cursor-pointer text-sm font-medium text-brand-text">Разбор задачи</summary>
          <Markdown text={task.explanation} compact/>
        </details>}
      </div>
      {lesson && active && <AdSlot format="strip" />}
      {active && count>0 && !checking && !resultError && latest &&
        <PreviousRuns key={count} id={attemptId} task={task.id} total={count} setCode={setCode} initial={data}/>}
    </div>
    <div className="tm-card min-w-0 space-y-3 rounded-2xl border border-line bg-surface p-4">
      <CodeLimits task={task}/>
      <CodeEditor value={code} onChange={setCode} minHeight="320px" presentation="dark-panel"
        headerAction={live && <CodeSubmit onClick={run} busy={busy || checking} disabled={!code.trim() || busy || checking}/>}/>
      {!live && <p className="text-xs text-fg-soft">{item.code_check==="manual" ? "Код проверит педагог" : "Проверка тестами после сдачи работы"}</p>}
      {error && <span role="alert" className="text-sm text-danger">{error}</span>}
      {resultError && <button type="button" className="text-xs text-danger" onClick={reload}>{resultError} · Повторить</button>}
      {check?.passed_once && check.status!=="correct" && <p className="text-xs text-ok">Зачтена предыдущая успешная отправка</p>}
      {check?.status === "hidden" && <p className="text-xs text-fg-soft">Отправлено. Результаты откроются после проверки педагогом.</p>}
      {count>0 && !checking && latest && <CodeCheckConsole submission={latest}/>}
    </div>
  </div>;
}

function draftKey(attemptId: string, taskId: string): string {
  return `tm:attempt-draft:${attemptId}:${taskId}`;
}

function readLocalDraft(attemptId: string, taskId: string): {answer: Answer; version: number; base?: string} | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(attemptId, taskId));
    if (!raw) return null;
    const draft = JSON.parse(raw);
    return draft.answer ? draft : {answer: draft, version: 0};
  } catch {
    return null;
  }
}

function writeLocalDraft(attemptId: string, taskId: string, answer: Answer, version: number, base?: string): void {
  try {
    window.sessionStorage.setItem(draftKey(attemptId, taskId), JSON.stringify({answer, version, base}));
  } catch {
    /* хранилище недоступно */
  }
}

function clearLocalDraft(attemptId: string, taskId: string): void {
  try {
    window.sessionStorage.removeItem(draftKey(attemptId, taskId));
  } catch {
    /* хранилище недоступно */
  }
}

function isNetworkOrTransient(e: unknown): boolean {
  if (e instanceof ApiError) return e.status >= 500 || e.status === 408 || e.status === 429;
  return true;
}

type PendingSave = { answer: Answer; fileIds: string[]; rev: number };

function AnswerInput({
  exam,
  next,
  active,
  lesson,
  remote,
  item,
  attemptId,
  onSave,
  onStateChange,
  onProgress,
  registerFlusher,
}: {
  item: AttemptTask;
  attemptId: string;
  active:boolean;
  exam?: boolean;
  next?: () => void;
  lesson?: boolean;
  remote?: {version:number;code:string};
  onSave: (answer: Answer, fileIds: string[], teacherVersion:number) => Promise<AttemptTask | undefined>;
  onProgress: (id: string, done: boolean) => void;
  onStateChange: (taskId: string, state: SaveState) => void;
  registerFlusher: (taskId: string, flush: (() => Promise<boolean>) | null) => void;
}) {
  const task = item.task;
  // Если в sessionStorage остался несохранённый после обрыва сети черновик — восстанавливаем его.
  const [local] = useState(() => readLocalDraft(attemptId, task.id));
  const restoredDraft = local?.answer;
  const [verdict, setVerdict] = useState<boolean | undefined>(restoredDraft ? undefined : item.practice_correct ?? undefined);
  useEffect(() => {
    if (lesson && task.type !== "code") onProgress(task.id, verdict === true);
  }, [lesson, task.id, task.type, verdict, onProgress]);
  const [checkError, setCheckError] = useState<string>();
  const [evaluating, setEvaluating] = useState(false);
  const [selected, setSelected] = useState<string[]>(restoredDraft?.option_ids ?? item.answer?.option_ids ?? []);
  const [text, setText] = useState(restoredDraft?.text ?? item.answer?.text ?? "");
  const [code, setCode] = useState(
    restoredDraft?.code ?? item.answer?.code ?? (task.type === "robot" ? task.starter_code || DEFAULT_KUMIR_STARTER : task.starter_code),
  );
  const [teacherVersion, setTeacherVersion] = useState(local?.version ?? item.teacher_version);
  const versionRef = useRef(teacherVersion);
  function acceptVersion(version: number) {
    versionRef.current = version;
    setTeacherVersion(version);
  }
  const baseCode = useRef(local?.base ?? item.answer?.code ?? task.starter_code ?? "");
  const [files, setFiles] = useState(item.files);
  const uploads = useUploads("answer", 5);
  const [state, setState] = useState<SaveState>(
    restoredDraft ? "error" : item.answer || item.files.length ? "saved" : "idle",
  );
  const [error, setError] = useState<string | undefined>(
    restoredDraft ? "Восстановлен локальный черновик — отправляю на сервер…" : undefined,
  );

  // Файлы: развёрнутый ответ (если задача разрешает) или файл с решением, который запросил педагог.
  const withFiles = (task.type === "long" && task.file_mode !== "none") || item.solution_file || !!item.solution_optional;

  // Строгая версионность и последовательная отправка:
  // «Ответ сохранён» показывается ТОЛЬКО когда сервер подтвердил самую последнюю ревизию (savedRev === latestRev).
  const latestRevRef = useRef(restoredDraft ? 1 : 0);
  const savedRevRef = useRef(0);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const pendingRef = useRef<PendingSave | null>(
    restoredDraft ? { answer: restoredDraft, fileIds: item.files.map((f) => f.id), rev: 1 } : null,
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retryRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const filesRef = useRef(files);
  const onSaveRef = useRef(onSave);
  const onStateChangeRef = useRef(onStateChange);
  const mountedRef = useRef(true);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  function updateState(next: SaveState, err?: string) {
    if (!mountedRef.current) return;
    setState(next);
    setError(err);
    onStateChangeRef.current(task.id, next);
  }

  function current(): Answer {
    if (task.type === "choice") return { option_ids: selected };
    if (task.type === "code" || task.type === "robot") return { code };
    return { text };
  }

  async function drain(): Promise<boolean> {
    if (inFlightRef.current) return inFlightRef.current;

    let failed = false;
    const run = (async () => {
      while (pendingRef.current && savedRevRef.current < latestRevRef.current) {
        const job = pendingRef.current;
        clearTimeout(retryRef.current);
        retryRef.current = undefined;
        updateState("saving");
        try {
          const saved = await onSaveRef.current(job.answer, job.fileIds, versionRef.current);
          if (job.answer.code !== undefined) baseCode.current = job.answer.code;
          savedRevRef.current = Math.max(savedRevRef.current, job.rev);
          if (saved && withFiles && mountedRef.current) {
            // Сервер вернул прикреплённые файлы — дальше храним их как часть черновика.
            setFiles(saved.files);
            filesRef.current = saved.files;
            uploads.clear();
            lastUploaded.current = "";
          }
          // Если пока запрос летел, пользователь успел ввести новое значение —
          // НЕ показываем «Ответ сохранён», а сразу отправляем следующую ревизию.
          if (savedRevRef.current >= latestRevRef.current) {
            pendingRef.current = null;
            clearLocalDraft(attemptId, task.id);
            updateState("saved");
            return true;
          }
        } catch (e) {
          if (e instanceof ApiError && e.code === "teacher_edit" && typeof e.details.code === "string"
              && typeof e.details.version === "number" && e.details.version > versionRef.current) {
            integrate(e.details.code, e.details.version);
            continue;
          }
          failed = true;
          const waitingForScreen = e instanceof ApiError && e.code === "screen_required";
          const transient = waitingForScreen || isNetworkOrTransient(e) || (e instanceof ApiError && e.code === "paused");
          const msg = waitingForScreen
            ? "Жду подтверждения показа экрана. Повторю сохранение автоматически."
            : transient
              ? "Нет связи с сервером — ответ не сохранён. Повторяю отправку…"
              : errorText(e);
          updateState("error", msg);
          if (transient && mountedRef.current) {
            clearTimeout(retryRef.current);
            retryRef.current = setTimeout(() => {
              retryRef.current = undefined;
              if (mountedRef.current && pendingRef.current) void drain();
            }, 3000);
          }
          return false;
        }
      }
      return savedRevRef.current >= latestRevRef.current;
    })();

    inFlightRef.current = run;
    try {
      return await run;
    } finally {
      inFlightRef.current = null;
      // Если новая правка пришла ровно в момент завершения — доотправляем.
      if (!failed && mountedRef.current && pendingRef.current && savedRevRef.current < latestRevRef.current && !retryRef.current) {
        void drain();
      }
    }
  }


  function enqueue(answer: Answer, fileIds = filesRef.current.map((f) => f.id), immediate = false) {
    if (task.type !== "code" || immediate) {
      clearTimeout(debounceRef.current);
      debounceRef.current = undefined;
    }
    clearTimeout(retryRef.current);
    retryRef.current = undefined;
    setVerdict(undefined);
    setCheckError(undefined);
    const rev = latestRevRef.current + 1;
    latestRevRef.current = rev;
    pendingRef.current = { answer, fileIds, rev };
    writeLocalDraft(attemptId, task.id, answer, versionRef.current, answer.code !== undefined ? baseCode.current : undefined);
    updateState("saving");
    if (immediate) {
      void drain();
    } else if (!debounceRef.current) {
      // Для кода отправляем накопленный ввод даже при непрерывной печати.
      debounceRef.current = setTimeout(() => {
        debounceRef.current = undefined;
        void drain();
      }, task.type === "code" ? 280 : 700);
    }
  }

  async function flushNow(): Promise<boolean> {
    clearTimeout(debounceRef.current);
    debounceRef.current = undefined;
    clearTimeout(retryRef.current);
    retryRef.current = undefined;
    if (inFlightRef.current) {
      const ok = await inFlightRef.current;
      if (!ok && pendingRef.current) return drain();
    }
    if (pendingRef.current && savedRevRef.current < latestRevRef.current) {
      return drain();
    }
    return true;
  }

  // Регистрируем flusher в Solving (для «Сдать работу», «Следующее задание» и кнопки «Сохранить сейчас»).
  useEffect(() => {
    mountedRef.current = true;
    onStateChangeRef.current(task.id, restoredDraft ? "error" : item.answer || item.files.length ? "saved" : "idle");
    registerFlusher(task.id, flushNow);
    const onOnline = () => {
      if (pendingRef.current && savedRevRef.current < latestRevRef.current) void drain();
    };
    window.addEventListener("online", onOnline);
    // Если восстановили локальный черновик — сразу пробуем отправить на сервер.
    if (restoredDraft) void drain();
    return () => {
      mountedRef.current = false;
      clearTimeout(debounceRef.current);
      clearTimeout(retryRef.current);
      window.removeEventListener("online", onOnline);
      registerFlusher(task.id, null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId, task.id]);

  // Файл загрузился — сохраняем черновик вместе с ним немедленно.
  const uploadedKey = uploads.ids.join(",");
  const lastUploaded = useRef("");
  useEffect(() => {
    if (!uploadedKey || uploadedKey === lastUploaded.current) return;
    lastUploaded.current = uploadedKey;
    enqueue(current(), [...filesRef.current.map((f) => f.id), ...uploads.ids], true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadedKey]);

  function integrate(source: string, version: number) {
    const job = pendingRef.current;
    const merged = rebaseCode(baseCode.current, job?.answer.code ?? baseCode.current, source);
    baseCode.current = source;
    acceptVersion(version);
    setCode(merged);
    if (job) {
      job.answer = { ...job.answer, code: merged };
      writeLocalDraft(attemptId, task.id, job.answer, version, source);
    }
  }

  useEffect(() => {
    // Пока запрос выполняется, его результат определяет базу следующей правки.
    if (!remote || remote.version <= versionRef.current || inFlightRef.current) return;
    integrate(remote.code, remote.version);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote, state]);

  const effect = useSolutionEffect();
  const canCheck = lesson && (task.type === "choice" || task.type === "short" || task.type === "robot");
  const empty = task.type === "choice" ? selected.length === 0 : task.type === "short" ? !text.trim() : !code.trim();

  async function checkAnswer() {
    if (!canCheck || empty || evaluating) return;
    effect?.prepare();
    const rev = latestRevRef.current;
    setEvaluating(true);
    setCheckError(undefined);
    try {
      if (!await flushNow() || latestRevRef.current !== rev) return;
      const correct = await assessment.checkLesson(attemptId, task.id);
      if (latestRevRef.current === rev) {
        setVerdict(correct);
        if (correct) effect?.play();
      }
    } catch (e) {
      if (latestRevRef.current === rev) setCheckError(errorText(e));
    } finally {
      setEvaluating(false);
    }
  }

  const grid = exam && task.options.every(({text})=>text.length<=40&&!/[\n$]|!\[|```/.test(text));
  const checkControls = canCheck && (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button type="button" className="h-9! px-3! text-sm!" disabled={empty} loading={evaluating} onClick={checkAnswer}>
        Проверить ответ
      </Button>
      <span role="status" className={checkError || verdict === false ? "text-danger" : verdict && effect && effect.choice !== "classic" ? "plus-label rounded-full px-3 py-1" : "text-ok"}>
        {checkError ?? (verdict === undefined ? "" : verdict ? "Верно" : "Неверно. Попробуйте ещё раз")}
      </span>
    </div>
  );

  return (
    <div className="space-y-2">
      {task.type === "choice" && (
        <fieldset className={lesson || grid ? "grid min-w-0 gap-2 md:grid-cols-2" : "space-y-2"}>
          <legend className="mb-1 text-sm text-fg-soft">{task.multiple ? "Выберите все верные варианты" : "Выберите один вариант"}</legend>
          {task.options.map((o) => (
            <label key={o.id} className={`tm-opt flex cursor-pointer gap-3 rounded-xl border ${lesson || exam ? "items-center px-3 py-2 text-sm" : "items-start px-4 py-3"} ${selected.includes(o.id) ? "tm-opt-on border-brand bg-brand/5" : "border-line hover:bg-muted"}`}>
              <input
                type={task.multiple ? "checkbox" : "radio"}
                name={`task-${task.id}`}
                checked={selected.includes(o.id)}
                onChange={(e) => {
                  const next = task.multiple ? (e.target.checked ? [...selected, o.id] : selected.filter((x) => x !== o.id)) : [o.id];
                  setSelected(next);
                  enqueue({ option_ids: next }, undefined, true);
                }}
                className={lesson ? "accent-brand" : "mt-1 accent-brand"}
              />
              <span className="min-w-0 flex-1">
                <Markdown text={o.text} compact={lesson || exam} />
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {task.type === "short" && (
        <div className={exam ? moduleShortAnswer : "flex flex-wrap items-center gap-2"}>
          <input
            onKeyDown={(e) => {
              if (canCheck && e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void checkAnswer();
              }
            }}
            value={text}
            maxLength={500}
            onChange={(e) => {
              setText(e.target.value);
              enqueue({ text: e.target.value });
            }}
            onBlur={() => {
              if (pendingRef.current && savedRevRef.current < latestRevRef.current) void flushNow();
            }}
            placeholder="Ваш ответ"
            aria-label="Ответ"
            className={`${lesson ? "h-9 max-w-xs rounded-lg text-sm" : exam ? "h-11 min-w-0 rounded-xl" : "h-11 max-w-sm rounded-xl"} w-full border border-line bg-surface px-3.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20`}
          />
          {checkControls}
          {next && <Button type="button" onClick={next}>Далее →</Button>}
        </div>
      )}
      {task.type === "long" && (
        <div className="space-y-2">
          <textarea
            rows={6}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              enqueue({ text: e.target.value });
            }}
            onBlur={() => {
              if (pendingRef.current && savedRevRef.current < latestRevRef.current) void flushNow();
            }}
            placeholder="Ваше решение"
            aria-label="Решение"
            className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </div>
      )}
      {task.type === "code" && <Program onProgress={onProgress} item={item} lesson={lesson} active={active} attemptId={attemptId}
        code={code} setCode={v=>{setCode(v); enqueue({code:v});}}
        snapshot={()=>({code:baseCode.current,version:versionRef.current})} beforeCheck={flushNow}/>}
      {task.type === "robot" && (
        <RobotWorkspace
          config={task.robot_config ?? defaultRobotConfig()}
          code={code}
          onChange={(v) => {
            setCode(v);
            enqueue({ code: v });
          }}
        />
      )}
      {task.type !== "short" && checkControls}
      {withFiles && (
        <div className={`flex flex-wrap items-center gap-2 ${item.solution_file ? "rounded-xl border border-dashed border-line px-3 py-2.5" : ""}`}>
          {files.map((f) => (
            <span key={f.id} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-sm">
              {f.filename}
              <button
                type="button"
                className="cursor-pointer text-fg-soft hover:text-danger"
                aria-label={`Убрать ${f.filename}`}
                onClick={() => {
                  const rest = files.filter((x) => x.id !== f.id);
                  setFiles(rest);
                  filesRef.current = rest;
                  enqueue(current(), rest.map((x) => x.id), true);
                }}
              >
                ✕
              </button>
            </span>
          ))}
          <AttachButton onFiles={uploads.add} label="Прикрепить файл с решением" />
          <span className="text-sm text-fg-soft">
            {item.solution_file
              ? "Нужно прикрепить фото или файл с ходом решения — его проверит педагог"
              : task.file_mode === "required"
                ? "Файл обязателен"
                : "Можно прикрепить файл"}
          </span>
          <UploadChips items={uploads.items.filter((u) => u.status !== "done")} onRemove={uploads.remove} />
        </div>
      )}
      <div className="flex min-h-5 flex-wrap items-center gap-2 text-xs text-fg-soft" aria-live="polite">
        {state === "saving" && <span>Сохраняю…</span>}
        {state === "saved" && verdict === undefined && <span className="text-fg-soft">{canCheck ? "Черновик сохранён" : "Ответ сохранён"}</span>}
        {state === "error" && (
          <>
            <span className="font-medium text-danger">{error || "Не удалось сохранить ответ"}</span>
            <button
              type="button"
              onClick={() => void flushNow()}
              className="cursor-pointer font-medium text-brand-text underline hover:no-underline"
            >
              Повторить
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Ответ после сдачи: что выбрал/написал ученик, для педагога — с правильными вариантами. */
function AnswerReadonly({ item, teacher }: { item: AttemptTask; teacher: boolean }) {
  const { task, answer } = item;
  if (!answer && !item.files.length) return <p className="text-sm text-fg-soft">Нет ответа</p>;
  // Выбранный вариант после проверки — зелёный или красный (виден в игровом оформлении).
  const checked = ["correct", "incorrect", "reviewed"].includes(item.result?.status ?? "");
  const verdict = checked ? (isCorrect(item) ? "tm-opt-ok" : "tm-opt-bad") : "";
  return (
    <div className="space-y-2">
      {task.type === "choice" && (
        <ul className="space-y-1.5">
          {task.options.map((o) => {
            const chosen = answer?.option_ids?.includes(o.id);
            return (
              <li
                key={o.id}
                className={`tm-opt flex items-start gap-2 rounded-lg border px-3 py-2 ${chosen ? `tm-opt-on ${verdict} border-brand bg-brand/5` : "border-line"} ${teacher && o.is_correct ? "ring-1 ring-ok/60" : ""}`}
              >
                <span className="w-16 shrink-0 text-xs text-fg-soft">
                  {chosen ? "выбрано" : ""}
                  {teacher && o.is_correct ? <span className="block text-ok">верный</span> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <Markdown text={o.text} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {(task.type === "short" || task.type === "long") && answer?.text && (
        <p className="rounded-lg bg-muted px-3 py-2 whitespace-pre-wrap">{answer.text}</p>
      )}
      {teacher && task.type === "short" && task.answers && (
        <p className="text-sm text-fg-soft">
          Правильные ответы: {task.answers.map((a) => (a.mode === "regex" ? `/${a.value}/` : a.value)).join(", ")}
        </p>
      )}
      {item.files.map((f) => (
        <AttachmentView key={f.id} att={f} />
      ))}
      {(task.type === "code" || task.type === "robot") && answer?.code && <CodeEditor presentation="dark-panel" value={answer.code} readOnly minHeight="60px" />}
    </div>
  );
}

export function AttemptView({ attempt, teacher, reload }: { attempt: Attempt; teacher: boolean; reload: () => void }) {
  // Поправка на расхождение часов ученика и сервера — для точного таймера.
  const [offset] = useState(() => new Date(attempt.server_time).getTime() - Date.now());
  const inProgress = attempt.status === "in_progress";
  const checking = attempt.tasks.some((t) => t.result?.status === "checking");

  // Пока идёт проверка кода — обновляем результат.
  useEffect(() => {
    if (!checking) return;
    const t = setInterval(reload, 2000);
    return () => clearInterval(t);
  }, [checking, reload]);

  // Проверка педагогом: какие задания он засчитал или нет (только изменённые).
  // Проверка педагогом: сколько баллов засчитать за задание (только изменённые).
  const [marks, setMarks] = useState<Record<string, number>>({});
  // Самостоятельную работу (решение №44) педагоги ученика только смотрят.
  const reviewing = teacher && attempt.status === "submitted" && !attempt.self_study;

  if (inProgress && !teacher) return <Solving key={attempt.id} attempt={attempt} offset={offset} reload={reload} />;

  return (
    <div className="space-y-5">
      <ResultHeader attempt={attempt} teacher={teacher} />
      {reviewing && (!attempt.module_session || attempt.needs_review || Object.keys(marks).length > 0) && (
        <TeacherReview
          key={`${attempt.reviewed_at}-${attempt.grade_override}`}
          attempt={attempt}
          marks={marks}
          onSaved={() => {
            setMarks({});
            reload();
          }}
        />
      )}
      <ol className="space-y-4">
        {attempt.tasks.map((item, i) => (
          <li key={item.task.id} className="tm-card space-y-3 rounded-2xl border border-line bg-surface p-5">
            <TaskHead item={item} n={i + 1} />
            <Markdown text={item.task.statement} />
            <AnswerReadonly item={item} teacher={teacher} />
            {!teacher && item.check && !attempt.results_hidden && <PreviousRuns id={attempt.id} task={item.task.id} total={item.check.count}/>}
            {teacher && item.check && (
              <p className="text-xs text-fg-soft">
                Проверял по кнопке «Проверить»: {item.check.count} раз
                {item.check.passed_once ? " · хоть раз прошёл все тесты" : " · все тесты ни разу не прошли"}
              </p>
            )}
            {item.result && (
              <div className="space-y-2 border-t border-line pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={resultText(item.result).tone}>
                    {/* В работе результат — в баллах (рядом), а не в процентах. */}
                    {item.result.status === "reviewed" ? "Проверено" : resultText(item.result).text}
                  </Badge>
                  {item.earned !== null && (
                    <span className="text-sm text-fg-soft">
                      {item.earned} из {item.points} б.
                    </span>
                  )}
                  {!!attempt.module_session && !item.result.reviewed_at && ["short", "choice"].includes(item.task.type) && (
                  <span className="text-xs text-fg-soft">Проверено автоматически</span>
                )}
                  {item.result.reviewed_at && item.task.type !== "long" && <span className="text-xs text-fg-soft">решение педагога</span>}
                  {teacher && item.result.status === "error" && (
                    <Button
                      variant="secondary"
                      className="h-8"
                      onClick={async () => {
                        await assessment.recheck(item.result!.id);
                        reload();
                      }}
                    >
                      Перепроверить
                    </Button>
                  )}
                </div>
                {item.task.type!=="code" && item.result.failed_test && <FailedTestDetails test={item.result.failed_test} />}
                {item.result.teacher_comment && <p className="text-sm">Комментарий педагога: {item.result.teacher_comment}</p>}
                {item.task.type==="code" && <CodeCheckConsole submission={item.result}/>}
                {teacher && item.task.type === "long" && <ReviewForm sub={item.result} points={item.points} onChanged={reload} />}
                {/* Код: оценка по умолчанию — автоматическая; педагог может проверить вручную — баллы и комментарий. */}
                {teacher && item.task.type === "code" && item.result.status !== "checking" && (
                  <ReviewForm sub={item.result} points={item.points} onChanged={reload} openLabel="Проверить вручную" />
                )}
              </div>
            )}
            {!item.result && !inProgress && !attempt.results_hidden && (
              <p className="border-t border-line pt-3 text-sm text-fg-soft">
              {!!attempt.module_session && (item.answer?.text?.trim() || item.answer?.option_ids?.length)
                ? "Сохранённый ответ требует проверки"
                : "Без ответа — 0 баллов"}
            </p>
            )}
            {reviewing && item.task.type !== "long" && !(item.task.type === "code" && item.result) && (
              <ReviewCorrection lesson={!!attempt.module_session}>
                <CountToggle
                  points={item.points}
                  value={marks[item.task.id] ?? earnedOf(item)}
                  changed={item.task.id in marks}
                  onChange={(v) =>
                    setMarks((m) => {
                      const next = { ...m };
                      if (v === earnedOf(item)) delete next[item.task.id];
                      else next[item.task.id] = v;
                      return next;
                    })
                  }
                />
              </ReviewCorrection>
            )}
            {!inProgress && item.task.explanation && (
              <details className="tm-expl rounded-xl border border-ok/40 bg-ok/5 px-4 py-3">
                <summary className="cursor-pointer font-medium">Разбор решения</summary>
                <div className="mt-2">
                  <Markdown text={item.task.explanation} />
                </div>
              </details>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Сколько баллов сейчас засчитано за задание. */
function earnedOf(item: AttemptTask): number {
  return item.earned ?? (isCorrect(item) ? item.points : 0);
}

function isCorrect(item: AttemptTask): boolean {
  const r = item.result;
  return !!r && (r.status === "correct" || (r.status === "reviewed" && (r.score ?? 0) >= 1));
}

function gradeFor(percent: number, scale: Attempt["grade_scale"]): number {
  return percent >= scale["5"] ? 5 : percent >= scale["4"] ? 4 : percent >= scale["3"] ? 3 : 2;
}

/** Засчитать задание или нет — педагог может изменить и автоматическую проверку. */
function CountToggle({
  points,
  value,
  changed,
  onChange,
}: {
  points: number;
  value: number;
  changed: boolean;
  onChange: (v: number) => void;
}) {
  const btn = (active: boolean, tone: string) =>
    `rounded-lg border px-3 py-1.5 text-sm ${active ? tone : "border-line text-fg-soft hover:text-fg"}`;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
      <span className="text-sm text-fg-soft">Ваше решение:</span>
      <button type="button" aria-pressed={value === points} onClick={() => onChange(points)} className={btn(value === points, "border-ok bg-ok/10 text-ok")}>
        ✓ Верно
      </button>
      <button type="button" aria-pressed={value === 0} onClick={() => onChange(0)} className={btn(value === 0, "border-danger bg-danger/10 text-danger")}>
        ✗ Неверно
      </button>
      {changed && <span className="text-xs text-brand-text">изменено — сохраните проверку</span>}
    </div>
  );
}

/** Итог проверки педагогом: пересчёт с его отметками, оценка по критериям или своя, подтверждение. */
function TeacherReview({ attempt, marks, onSaved }: { attempt: Attempt; marks: Record<string, number>; onSaved: () => void }) {
  const [grade, setGrade] = useState(attempt.grade_override ? String(attempt.grade_override) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const earned = attempt.tasks.reduce((n, t) => n + (t.task.id in marks ? marks[t.task.id] : (t.earned ?? 0)), 0);
  const percent = attempt.max_score ? (earned / attempt.max_score) * 100 : 0;
  const auto = gradeFor(percent, attempt.grade_scale);
  const changes = Object.keys(marks).length;
  const gradeChanged = (grade ? Number(grade) : null) !== attempt.grade_override;
  const confirm = attempt.needs_review && !attempt.reviewed_at;
  const pendingLong = attempt.tasks.filter((t) => t.result?.status === "pending_review" && t.task.type === "long").length;
  const pendingCode = attempt.tasks.filter((t) => t.result?.status === "pending_review" && t.task.type === "code").length;
  const s = attempt.grade_scale;

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await assessment.reviewAttempt(attempt.id, marks, grade ? Number(grade) : null);
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-brand/40 bg-surface px-5 py-4">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium">
            {confirm ? "Проверьте решения и подтвердите — тогда ученик увидит итог" : "Проверка работы"}
          </p>
          <p className="text-fg-soft">
            {earned} из {attempt.max_score} б. · {Math.round(percent)}%{!attempt.module_session && ` · по критериям — ${auto} (5 от ${s["5"]}%, 4 от ${s["4"]}%, 3 от ${s["3"]}%)`}
          </p>
          {pendingLong > 0 && <p className="text-tutor">Развёрнутых ответов ждут оценки: {pendingLong} — оцените их в карточках ниже.</p>}
          {pendingCode > 0 && <p className="text-tutor">Код ждёт вашей проверки: {pendingCode} — отметьте «Верно» или «Неверно» ниже.</p>}
        </div>
        {!attempt.module_session && <label className="text-sm">
          <span className="mb-1 block font-medium">Оценка</span>
          <select
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            className="h-10 rounded-xl border border-line bg-surface px-3 outline-none focus:border-brand"
          >
            <option value="">По критериям: {auto}</option>
            {[5, 4, 3, 2, 1].map((g) => (
              <option key={g} value={g}>
                {g} — вручную
              </option>
            ))}
          </select>
        </label>}
        <Button onClick={save} loading={busy} disabled={!confirm && !changes && !gradeChanged} className="h-10">
          {confirm ? "Подтвердить проверку" : "Сохранить проверку"}
        </Button>
      </div>
    </div>
  );
}

function TaskHead({ item, n }: { item: AttemptTask; n: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="tm-title flex items-center gap-2 font-semibold">
        {/* В игровом оформлении номер — в кружке, в классике — текстом. */}
        <span className="tm-only tm-num">{n}</span>
        Задание<span className="tm-dot"> {n}</span>
      </span>
      <Badge>{TASK_TYPE_LABELS[item.task.type]}</Badge>
      {item.solution_file && <Badge tone="warn">нужен файл с решением</Badge>}
      <span className="text-fg-soft">
        {item.points} {item.points === 1 ? "балл" : item.points < 5 ? "балла" : "баллов"}
      </span>
    </div>
  );
}

function ResultHeader({ attempt, teacher }: { attempt: Attempt; teacher: boolean }) {
  const excellent = !teacher && attempt.checked && (attempt.percent ?? 0) >= 90;
  useEffect(() => {
    if (excellent) celebrateOnce(`attempt:${attempt.id}`); // отличный результат — праздник один раз
  }, [excellent, attempt.id]);
  if (attempt.status === "in_progress") {
    return <Alert kind="info">Ученик ещё решает — здесь видны его текущие ответы.</Alert>;
  }
  const correct = attempt.tasks.filter(isCorrect).length;
  if (attempt.module_session) return (
    <div className="tm-card rounded-xl border border-line bg-surface px-4 py-3 text-sm">
      Урок завершён · {attempt.results_hidden ? "педагог проверяет ответы" : `Решено ${correct} из ${attempt.tasks.length}`}
    </div>
  );
  return (
    <div className="tm-card flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-line bg-surface px-5 py-4">
      {attempt.self_study && !attempt.checked ? (
        <span>
          Работа сдана. Верно: {correct} из {attempt.tasks.length}. Это самостоятельное прохождение — развёрнутые ответы и файлы
          педагог не проверяет, сверьтесь с разбором решений.
        </span>
      ) : attempt.results_hidden ? (
        <span>Работа сдана. Результаты и оценку вы увидите, когда педагог проверит работу.</span>
      ) : attempt.checked ? (
        <>
          <span className="tm-grade text-3xl font-semibold">{attempt.grade}</span>
          <span>
            {attempt.score} из {attempt.max_score} баллов · {Math.round(attempt.percent ?? 0)}%
            {attempt.grade_override !== null && <span className="text-fg-soft"> · оценку поставил педагог</span>}
          </span>
        </>
      ) : attempt.needs_review ? (
        <span>
          {teacher
            ? "Ученик прикладывал файлы с решением — посмотрите их и подтвердите проверку. До этого ученик не видит итог и оценку."
            : `Работа сдана. Верно: ${correct} из ${attempt.tasks.length}. Итоговую оценку педагог поставит после проверки решений.`}
        </span>
      ) : (
        <span>
          {teacher
            ? "Итог появится, когда всё будет проверено: код проверяется автоматически, развёрнутые ответы — вами."
            : "Работа сдана. Итог появится после проверки."}
        </span>
      )}
      <span className="text-sm text-fg-soft">
        сдана {attempt.submitted_at ? fmtDateTime(attempt.submitted_at) : ""}
        {attempt.auto_submitted && " автоматически (время вышло)"}
      </span>
    </div>
  );
}

function Solving({ attempt, offset, reload }: { attempt: Attempt; offset: number; reload: () => void }) {
  const perTask = attempt.settings.time_mode === "per_task";
  const moduleData=attempt.module_session;
  const exam = !perTask && examSteps(attempt);
  const positionKey = "tm:attempt-step:" + attempt.id;
  const [step,setStep]=useState(() => {
    if (!exam) return 0;
    try {
      const id = sessionStorage.getItem(positionKey);
      return Math.max(0, attempt.tasks.findIndex(t=>t.task.id===id));
    } catch { return 0; }
  });
  const [visited, setVisited] = useState(() => {
    const loaded = new Set([step]);
    // Восстановить и отправить также черновики с других номеров после перезагрузки.
    if (exam) attempt.tasks.forEach(({task}, i) => {
      if (readLocalDraft(attempt.id, task.id)) loaded.add(i);
    });
    return loaded;
  });
  const bar = useRef<HTMLDivElement>(null);
  // В пошаговом курсе подраздел может содержать только теорию.
  const numbered = moduleData?.layout === "steps";
  const lessons = moduleData?.materials ?? [];
  const steps = numbered ? Array.from(new Set(lessons.map(m => m.step))) : [];
  const stepCount = numbered ? steps.length : attempt.tasks.length;
  const taskSteps = new Map(lessons.flatMap(m => m.kind === "task" ? [[m.task_id, m.step] as const] : []));
  const taskIndexes = attempt.tasks.map(({ task }, i) => numbered ? steps.indexOf(taskSteps.get(task.id) ?? 0) : i);
  const [solved, setSolved] = useState(() => new Set(attempt.tasks
    .filter(t => t.practice_correct || t.check?.passed_once || t.check?.status === "correct")
    .map(t => t.task.id)));
  const onProgress = useCallback((id: string, done: boolean) => {
    setSolved(prev => {
      if (prev.has(id) === done) return prev;
      const next = new Set(prev);
      if (done) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const [live,setLive]=useState<import("@/lib/api").LiveState>({enabled:attempt.hands_enabled,paused:!!attempt.paused_at,hand:attempt.hand_up,edits:{},finished:false});
  const [version,setVersion]=useState(0);
  const paused=live.paused;
  const hasCode = attempt.tasks.some(t => t.task.type === "code");
  useEffect(()=>{
    if(attempt.self_study)return;
    let alive=true, pending=false;
    async function sync(){
      if(pending)return;
      pending=true;
      try{
        const state=await assessment.live(attempt.id);
        if(!alive)return;
        if(state.finished || (paused && !state.paused)){reload();setVersion(v=>v+1);}
        setLive(state);
      }catch{ /* Повторяем при восстановлении сети. */ } finally{pending=false;}
    }
    void sync();
    const t=setInterval(sync,hasCode ? 650 : 1500);
    return ()=>{alive=false;clearInterval(t);};
  },[attempt.id,attempt.self_study,paused,reload,hasCode]);
  const visible = perTask ? attempt.tasks.filter((t) => !t.locked) : attempt.tasks;
  const [focused, setFocused] = useState<string>();
  const currentTask = moduleData || exam ? visible[taskIndexes.indexOf(step)]?.task.id
    : perTask ? visible[0]?.task.id : focused ?? visible[0]?.task.id;
  useEffect(() => {
    if (paused || attempt.status !== "in_progress") return;
    const pulse = () => { void assessment.visit(attempt.id, currentTask).catch(() => undefined); };
    pulse();
    const timer = setInterval(pulse, 10000);
    return () => clearInterval(timer);
  }, [attempt.id, attempt.status, paused, currentTask]);
  useEffect(() => () => { void assessment.visit(attempt.id).catch(() => undefined); }, [attempt.id]);
  const activity = useAttemptActivity(attempt.id, !!attempt.ai_proctoring && !paused, currentTask);
  const taskList = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (moduleData || perTask || exam) return;
    const items = Array.from(taskList.current?.children ?? []) as HTMLElement[];
    function track() {
      // Прокрутка внутри редактора не должна переключать задание на соседнее.
      const editor = document.activeElement;
      if (editor instanceof HTMLElement && editor.matches("input, textarea, [contenteditable=true]")) {
        const owner = editor.closest<HTMLElement>("[data-task]");
        const rect = editor.getBoundingClientRect();
        if (owner && items.includes(owner) && rect.bottom > 0 && rect.top < window.innerHeight) {
          setFocused(owner.dataset.task);
          return;
        }
      }
      const target = Math.min(280, window.innerHeight * .4);
      const nearest = items.find(el => el.getBoundingClientRect().bottom > target);
      setFocused((nearest ?? items.at(-1))?.dataset.task);
    }
    track();
    window.addEventListener("scroll", track, true);
    return () => window.removeEventListener("scroll", track, true);
  }, [moduleData, perTask, exam]);
  useEffect(() => {
    if (attempt.self_study) return;
    const report = () => {
      if (!document.hidden) void assessment.viewing(attempt.id, currentTask).catch(() => {});
    };
    const start = setTimeout(report, 100);
    const heartbeat = setInterval(report, 5000);
    document.addEventListener("visibilitychange", report);
    return () => {
      clearTimeout(start);
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", report);
    };
  }, [attempt.id, attempt.self_study, currentTask]);
  const [answered, setAnswered] = useState(() => new Set(attempt.tasks.filter(answeredTask).map((t) => t.task.id)));
  const [withFile, setWithFile] = useState(() => new Set(attempt.tasks.filter((t) => t.files.length).map((t) => t.task.id)));
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({});
  const [offline, setOffline] = useState(() => (typeof navigator !== "undefined" ? !navigator.onLine : false));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const flushersRef = useRef(new Map<string, () => Promise<boolean>>());
  const total = attempt.tasks.length;

  useEffect(() => {
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const handleStateChange = (taskId: string, st: SaveState) => {
    setSaveStates((prev) => (prev[taskId] === st ? prev : { ...prev, [taskId]: st }));
  };

  const registerFlusher = (taskId: string, flush: (() => Promise<boolean>) | null) => {
    if (flush) flushersRef.current.set(taskId, flush);
    else flushersRef.current.delete(taskId);
  };

  const values = Object.values(saveStates);
  const errorCount = values.filter((s) => s === "error").length;
  const savingCount = values.filter((s) => s === "saving").length;
  const hasUnsaved = errorCount > 0 || savingCount > 0;

  // Предупреждаем при закрытии вкладки, если есть ответы, которые ещё не дошли до сервера.
  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved]);

  async function flushAll(): Promise<boolean> {
    const fns = Array.from(flushersRef.current.values());
    const results = await Promise.all(fns.map((fn) => fn()));
    return results.every(Boolean);
  }

  async function saveAnswer(taskId: string, answer: Answer, fileIds: string[],version:number) {
    try {
      const res = await assessment.saveAnswer(attempt.id, taskId, answer, fileIds,version);
      if (res.status !== "in_progress") reload();
      const saved = res.tasks.find((t) => t.task.id === taskId);
      setAnswered(previous => {
        const next = new Set(previous);
        if (saved && answeredTask(saved)) next.add(taskId);
        else next.delete(taskId);
        return next;
      });
      setWithFile((s) => {
        const next = new Set(s);
        if (saved?.files.length) next.add(taskId);
        else next.delete(taskId);
        return next;
      });
      return saved;
    } catch (e) {
      // Перезагружаем попытку ТОЛЬКО если сервер явно сообщил, что время вышло / работа закрыта / задание заблокировано.
      // При обрыве сети reload() вызывать нельзя — иначе потеряем открытый экран теста.
      if (e instanceof ApiError && !["paused","teacher_edit","screen_required"].includes(e.code) && [400, 403, 404, 409].includes(e.status)) {
        reload();
      }
      throw e;
    }
  }

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      const allSaved = await flushAll();
      if (!allSaved) {
        setError("Не все ответы сохранены на сервере. Дождитесь сохранения и попробуйте снова.");
        return;
      }
      // Сдача не должна зависеть от доступности телеметрии.
      await Promise.race([activity.flush(), new Promise(resolve => setTimeout(resolve, 500))]);
      await action();
      reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function changeStep(index: number) {
    if (!exam || paused || busy || index === step || !attempt.tasks[index]) return;
    if (currentTask) void flushersRef.current.get(currentTask)?.();
    try { sessionStorage.setItem(positionKey, attempt.tasks[index].task.id); } catch { /* Переход доступен без хранилища. */ }
    setVisited(old => new Set(old).add(index));
    setStep(index);
    requestAnimationFrame(() => bar.current?.scrollIntoView({block:"start"}));
  }

  const last = perTask && attempt.current_index >= attempt.tasks.length - 1;
  const firstNumber = perTask ? attempt.current_index + 1 : 1;

  const controls = (<span className="ml-auto flex items-center gap-2">
          {!attempt.self_study && live.enabled && <button aria-pressed={live.hand} className="rounded-xl border border-line px-3 py-2 text-sm aria-pressed:bg-sun/25" onClick={async()=>{
            try {const hand=await assessment.hand(attempt.id,!live.hand);setLive(prev=>({...prev,hand}));}catch(err){setError(errorText(err));}
          }}>✋ {live.hand?"Опустить руку":"Поднять руку"}</button>}
          {!paused && attempt.current_ends_at && <Countdown until={attempt.current_ends_at} offset={offset} label="Осталось на задание" onExpire={reload} />}
          {!paused && attempt.ends_at && <Countdown until={attempt.ends_at} offset={offset} label="Осталось времени" onExpire={reload} />}
        </span>);
  const notice = <p className="my-2 text-[11px] text-fg-soft">В аналитике сохраняются время на заданиях, переходы и изменения ответов.</p>;
  return (
    <div>
      {paused && <div role="alert" className="fixed inset-0 z-[100] m-0 grid place-items-center bg-bg/80 backdrop-blur-xl">
        <div className="text-center"><h2 className="text-3xl font-semibold">Внимание на доску</h2><p className="mt-3 text-fg-soft">Время остановлено. Педагог продолжит работу.</p></div>
      </div>}
      <div inert={paused} className={exam?"space-y-3":"space-y-4"}>
      {moduleData && (
        <div className="tm-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-4 py-2.5">
          <div className="min-w-0">
            <div className="tm-eyebrow truncate text-xs text-fg-soft">{moduleData.course_title} / {moduleData.section_title}</div>
            <h1 className="tm-compact-h1 truncate font-semibold">{attempt.title}</h1>
          </div>
          <nav aria-label="Шаги модуля" className="flex flex-wrap items-center gap-1">
            {Array.from({length: stepCount}, (_, i) => {
              const task = attempt.tasks[taskIndexes.indexOf(i)];
              const done = task && solved.has(task.task.id);
              return (
                <button key={i} aria-current={i === step ? "step" : undefined} onClick={() => setStep(i)}
                  aria-label={`Подраздел ${i+1}${done ? ", выполнен" : ""}`}
                  className={`grid size-8 cursor-pointer place-items-center rounded-lg border text-sm font-medium ${done
                    ? "border-ok/50 bg-ok/15 text-ok hover:bg-ok/20"
                    : i === step ? "border-sky bg-sky/15" : "border-line bg-muted hover:border-sky"
                  } ${i === step ? "ring-2 ring-sky ring-offset-1 ring-offset-surface" : ""}`}>{i+1}</button>
              );
            })}
          </nav>
        </div>
      )}
      {exam ? <div ref={bar} className="sticky top-18 z-10 scroll-mt-24">
        <ModuleStepBar title={attempt.title} path={<>
          <Link className="hover:text-fg" href="/dashboard/assignments?exam=1">Назначенные тесты</Link>
          {" / "}{attempt.tasks[step]?.task.exam_items.map(x=>x.label).join(" · ")}
          {attempt.number>1 ? " / попытка "+attempt.number : ""}
        </>} actions={<div className="flex flex-wrap items-center gap-2">
          <span className="text-xs tabular-nums text-fg-soft" title="Ответы сохранены">{answered.size} из {total}</span>
          {controls}
        </div>}>
          <ExamSteps tasks={attempt.tasks} step={step} states={saveStates} answered={answered} withFile={withFile} disabled={busy || paused} onStep={changeStep} />
        </ModuleStepBar>
      </div> : (
      <div ref={bar} key={version} className="tm-bar scroll-mt-24 sticky top-18 z-10 -mx-4 flex flex-wrap items-center gap-3 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
        <span className="text-sm text-fg-soft">
          {moduleData ? `Шаг ${step+1} из ${stepCount}` : perTask ? `Задание ${attempt.current_index + 1} из ${total}` : `Отвечено: ${answered.size} из ${total}`}
        </span>
        {savingCount > 0 && errorCount === 0 && (
          <span className="text-xs text-fg-soft">· сохраняю…</span>
        )}
        {controls}
      </div>)}
      {(offline || errorCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          <span>
            {offline
              ? "Нет подключения к интернету. Не закрывайте страницу — ответы сохранятся автоматически, как только связь восстановится."
              : `Не удалось сохранить ответы (${errorCount}). Не закрывайте страницу — повторяю отправку автоматически.`}
          </span>
          <button
            type="button"
            onClick={() => void flushAll()}
            className="shrink-0 cursor-pointer rounded-xl bg-surface px-3 py-1.5 text-xs font-semibold text-fg ring-1 ring-line hover:bg-muted"
          >
            Сохранить сейчас
          </button>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
      {lessons.map((m, i) => {
        if (m.kind === "task" || (numbered && m.step !== steps[step])) return null;
        return (
          <details key={m.id ?? i} open={!m.collapsed_by_default} className="overflow-hidden rounded-xl border border-brand/30 bg-surface">
            <summary className="cursor-pointer bg-brand/5 px-3 py-2 text-sm font-semibold">{m.title || "Теория"}</summary>
            <div className="border-t border-brand/20 px-3.5 py-2.5"><Markdown text={m.body} compact /></div>
          </details>
        );
      })}
      {!exam && notice}
      <ol ref={taskList} className={exam?"":"space-y-4"}>
        {/* Пройденные номера остаются смонтированными до сдачи для сохранения черновиков и файлов. */}
        {visible.map((item, i) => exam && !visited.has(i) ? null : (
          <li key={item.task.id} data-task={item.task.id}
            onPasteCapture={e => activity.paste(item.task.id, e.clipboardData)}
            onInputCapture={() => setFocused(item.task.id)}
            onFocus={() => setFocused(item.task.id)}
            onPointerDown={() => setFocused(item.task.id)}
            hidden={(!!moduleData || exam) && step !== taskIndexes[i]} className="tm-side-row">
            <div className={item.task.type==="code" ? "space-y-2" : exam ? moduleTaskCard : "tm-card space-y-3 rounded-2xl border border-line bg-surface p-5"}>
            {exam && <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-auto min-w-0 text-base font-semibold leading-snug text-fg">{item.task.title}</h2>
              {item.solution_file && <Badge tone="warn">Нужен файл с решением</Badge>}
              <span className="text-xs text-fg-soft">{item.points} {item.points===1?"балл":item.points<5?"балла":"баллов"}</span>
            </div>}
            {item.task.type==="code" && !moduleData && !exam && <TaskHead item={item} n={firstNumber+i}/>}
            {item.task.type!=="code" && (
            <div className="min-w-0 space-y-2">
              {exam ? null : moduleData ? <h2 className="text-base font-semibold">{item.task.title}</h2> : <TaskHead item={item} n={firstNumber + i} />}
              <Markdown text={item.task.statement} compact={!!moduleData || exam} />
              {moduleData && item.task.explanation && <details>
                <summary className="cursor-pointer text-sm text-brand-text">Разбор задачи</summary>
                <Markdown text={item.task.explanation} compact/>
              </details>}
            </div>)}
            <AnswerInput
              exam={exam}
              next={exam && i<total-1 && item.task.type==="short" ? ()=>changeStep(i+1) : undefined}
              active={(!moduleData && !exam) || step === taskIndexes[i]}
              lesson={!!moduleData}
              remote={live.edits[item.task.id]}
              item={item}
              attemptId={attempt.id}
              onSave={(answer, fileIds,rev) => saveAnswer(item.task.id, answer, fileIds,rev)}
              onProgress={onProgress}
              onStateChange={handleStateChange}
              registerFlusher={registerFlusher}
            />
            </div>
            {!attempt.proctoring && !paused && !exam && (!moduleData || (step === taskIndexes[i] && item.task.type !== "code")) && <AdSlot format="side" />}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        {exam && <div className="mr-auto flex gap-2">
          <Button variant="secondary" disabled={busy || step===0} onClick={()=>changeStep(step-1)}>← Назад</Button>
          {step<total-1 && attempt.tasks[step]?.task.type!=="short" && <Button disabled={busy} onClick={()=>changeStep(step+1)}>Далее →</Button>}
        </div>}
        {perTask && !last ? (
          <Button
            loading={busy}
            onClick={() => {
              const cur = attempt.tasks[attempt.current_index];
              const warn = cur?.solution_file && !withFile.has(cur.task.id) ? "Вы не прикрепили файл с решением. " : "";
              if (window.confirm(`${warn}Перейти к следующему заданию? Вернуться к этому будет нельзя.`)) act(() => assessment.nextTask(attempt.id));
            }}
          >
            Следующее задание →
          </Button>
        ) : moduleData ? <span className="text-sm text-fg-soft">Урок завершит педагог</span> : (
          <Button
            variant={exam && step<total-1 ? "secondary" : "primary"}
            loading={busy}
            onClick={() => {
              const missing = total - answered.size;
              const noFile = attempt.tasks.flatMap((t, n) => (t.solution_file && !withFile.has(t.task.id) ? [n + 1] : []));
              const warn =
                (missing > 0 && !perTask ? `Без ответа заданий: ${missing}. ` : "") +
                (noFile.length && !perTask ? `Не прикреплено решение к заданиям: ${noFile.join(", ")}. ` : "");
              if (window.confirm(`${warn}Сдать работу? Изменить ответы после сдачи будет нельзя.`)) act(() => assessment.submitAttempt(attempt.id));
            }}
          >
            Сдать работу
          </Button>
        )}
        {hasUnsaved ? (
          <span className="text-sm text-danger">
            {errorCount > 0 ? "Есть несохранённые ответы — дождитесь восстановления связи" : "Сохраняю ответы…"}
          </span>
        ) : (
          <Link href={`/dashboard/assignments/${attempt.assignment_id}`} className="text-sm text-fg-soft hover:text-fg">
            Вернуться позже — ответы сохранены
          </Link>
        )}
      </div>
      {exam && notice}
    </div>
      </div>
  );
}
