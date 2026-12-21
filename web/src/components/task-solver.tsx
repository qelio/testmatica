"use client";

import { AdSlot } from "@/components/rsya";

import { ArrowRight, Check, Clock, Code2, Copy, Cpu, History, Play, RotateCcw, Terminal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { CodeEditor } from "@/components/code-editor";
import { AttachButton, AttachmentView, UploadChips, useUploads } from "@/components/files";
import { Markdown } from "@/components/markdown";
import { defaultRobotConfig } from "@/components/robot/robot-editor";
import { RobotWorkspace } from "@/components/robot/robot-solver";
import { Alert, Badge, Button, Modal, Spinner } from "@/components/ui";
import { assessment, type FailedTest, type SolveView, type Submission } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSolutionEffect } from "./solution-effects";
import { celebrateOnce } from "@/lib/confetti";
import { fmtDateTime } from "@/lib/dates";
import { DIFFICULTY_LABELS, FAILURE_LABELS, TASK_TYPE_LABELS } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";
import { DEFAULT_KUMIR_STARTER } from "@/lib/kumir";

export function resultText(s: Submission): { text: string; tone: "ok" | "warn" | "neutral" | "brand" } {
  switch (s.status) {
    case "correct":
      return { text: "Верно", tone: "ok" };
    case "incorrect":
      if (s.forbidden_word) return { text: `Запрещённое слово: ${s.forbidden_word}`, tone: "warn" };
      return s.failed_case
        ? { text: `Тест №${s.failed_case}: ${s.failure ? FAILURE_LABELS[s.failure] : "ошибка"}`, tone: "warn" }
        : { text: "Неверно", tone: "warn" };
    case "checking":
      return { text: "Проверяется…", tone: "brand" };
    case "error":
      return { text: "Не удалось проверить — отправьте ещё раз", tone: "neutral" };
    case "pending_review":
      return { text: "Ждёт проверки педагогом", tone: "brand" };
    case "reviewed":
      return { text: `Проверено: ${Math.round((s.score ?? 0) * 100)}%`, tone: (s.score ?? 0) >= 0.5 ? "ok" : "warn" };
  }
}

const CASE_STATUS_LABELS: Record<string, string> = {
  passed: "+ ПРОЙДЕН",
  wrong_answer: "✕ НЕВЕРНЫЙ ОТВЕТ",
  runtime_error: "✕ ОШИБКА ВЫПОЛНЕНИЯ",
  time_limit: "✕ ПРЕВЫШЕН ЛИМИТ ВРЕМЕНИ",
  memory_limit: "✕ ПРЕВЫШЕН ЛИМИТ ПАМЯТИ",
};

function codeHistoryBadge(s: Submission): { text: string; cls: string } {
  const cases = s.code_cases ?? [];
  const passed = cases.filter((c) => c.status === "passed").length;
  const pct = cases.length > 0 ? Math.round((passed * 100) / cases.length) : s.status === "correct" ? 100 : 0;
  if (s.status === "correct") {
    return {
      text: cases.length > 0 ? `✓ Выполнено · ${passed} из ${cases.length} (100%)` : "✓ Выполнено",
      cls: "bg-ok/15 text-ok",
    };
  }
  if (s.status === "checking") {
    return { text: "Проверяется…", cls: "bg-brand/15 text-brand-text" };
  }
  if (s.status === "incorrect") {
    if (s.forbidden_word) {
      return { text: `✕ Запрещённое слово: ${s.forbidden_word}`, cls: "bg-danger/15 text-danger" };
    }
    if (cases.length > 0) {
      return {
        text: `✕ Не выполнено · ${passed} из ${cases.length} (${pct}%)`,
        cls: passed > 0 ? "bg-sun/25 text-fg" : "bg-danger/15 text-danger",
      };
    }
    return { text: "✕ Не выполнено", cls: "bg-danger/15 text-danger" };
  }
  return { text: "Ошибка проверки", cls: "bg-muted text-fg-soft" };
}

/** Красивый терминальный протокол проверки программы (в духе silvertests: тесты + текст ошибки Python). */
export function CodeCheckConsole({ submission }: { submission: Submission }) {
  const cases = submission.code_cases ?? [];
  const passedCount = cases.filter((c) => c.status === "passed").length;
  const pct = cases.length > 0 ? Math.round((passedCount * 100) / cases.length) : submission.status === "correct" ? 100 : 0;

  let badgeText = submission.status === "checking" ? "ПРОВЕРЯЕТСЯ…" : resultText(submission).text;
  let badgeClass = "bg-brand text-on-brand";
  if (submission.status === "correct") {
    badgeText = cases.length > 0 ? `✓ ВЫПОЛНЕНО 100% ТЕСТОВ (${passedCount} из ${cases.length})` : "✓ ВЫПОЛНЕНО 100% ТЕСТОВ";
    badgeClass = "bg-code-accepted text-on-brand";
  } else if (submission.status === "incorrect") {
    if (submission.forbidden_word) {
      badgeText = `✕ ЗАПРЕЩЁННОЕ СЛОВО: ${submission.forbidden_word}`;
      badgeClass = "bg-code-failed text-on-brand";
    } else if (cases.length > 0) {
      badgeText = `✕ ВЫПОЛНЕНО ${pct}% ТЕСТОВ (${passedCount} из ${cases.length})`;
      badgeClass = passedCount > 0 ? "bg-code-partial text-on-brand" : "bg-code-failed text-on-brand";
    } else if (submission.failed_case) {
      const reason = submission.failure ? FAILURE_LABELS[submission.failure].toUpperCase() : "ОШИБКА";
      badgeText = `✕ ТЕСТ №${submission.failed_case}: ${reason}`;
      badgeClass = "bg-code-failed text-on-brand";
    } else {
      badgeText = "✕ РЕШЕНИЕ НЕ ПРИНЯТО";
      badgeClass = "bg-code-failed text-on-brand";
    }
  } else if (submission.status === "error") {
    badgeText = "✕ ОШИБКА ПРОВЕРКИ — ПОПРОБУЙТЕ СНОВА";
    badgeClass = "bg-code-partial text-on-brand";
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-fg-soft">Результат проверки программы</span>
        <span className="text-[11px] text-fg-soft">{fmtDateTime(submission.created_at)}</span>
      </div>

      <div>
        <span className={`inline-block rounded-md px-2.5 py-1 font-mono text-xs font-bold tracking-wide ${badgeClass}`}>
          {badgeText}
        </span>
      </div>

      {cases.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-code-line bg-code-console font-mono text-xs text-code-label">
          <div className="max-h-[28rem] divide-y divide-white/10 overflow-auto">
            {cases.map((c) => {
              const ok = c.status === "passed";
              return (
                <div key={c.number} className="px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-code-label">
                    <span>Тест {c.number}</span>
                    {c.time_ms != null && <span className="text-[11px] text-code-muted">{c.time_ms} мс</span>}
                  </div>
                  <div className={`mt-0.5 font-semibold ${ok ? "text-code-success" : "text-code-error"}`}>
                    {CASE_STATUS_LABELS[c.status] ?? c.status}
                  </div>
                  {c.error && (
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg border border-code-error/30 bg-code-trace p-2.5 text-[11px] leading-relaxed text-code-trace-text">
                      {c.error}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {submission.failed_test && <FailedTestDetails test={submission.failed_test} />}
    </div>
  );
}

export function FailedTestDetails({ test }: { test: FailedTest }) {
  return (
    <details className="mt-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">Данные теста №{test.number}</summary>
      <dl className="mt-2 grid min-w-0 gap-2 sm:grid-cols-3">
        {[
          ["Входные данные", test.input],
          ["Ожидаемый вывод", test.expected],
          ["Вывод программы", test.output],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-fg-soft">{label}</dt>
            <dd><pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs">{value || "Пусто"}</pre></dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Решение задачи прямо на странице (задача в модуле курса).
 * split — шаг курса, где расположение условия и ответа зависит от типа задачи. */
export function TaskSolver({
  moduleId,
  taskId,
  contextId,
  contextType = "practice",
  onSolved,
  compact = false,
  split = false,
  header,
  onNextStep,
  beforeStatement,
}: {
  taskId: string;
  contextId: string;
  contextType?: "practice" | "assignment";
  moduleId?: string;
  compact?: boolean;
  split?: boolean;
  header?: React.ReactNode;
  onNextStep?: () => void;
  beforeStatement?: React.ReactNode;
  onSolved?: (contextId: string) => void;
}) {
  const { status } = useAuth();
  const view = useLoad(() => assessment.solve(taskId, contextId, contextType, moduleId), [taskId, contextId, status, moduleId]);
  const solved = view.data?.solved;
  useEffect(() => {
    if (solved) onSolved?.(contextId);
  }, [solved, contextId, onSolved]);
  if (view.error) return <Alert>{view.error}</Alert>;
  if (!view.data) return <Spinner />;
  return (
    <Solver
      key={view.data.task.id}
      view={view.data}
      reload={view.reload}
      contextId={contextId}
      contextType={contextType}
      compact={compact}
      split={split}
      header={header}
      onNextStep={onNextStep}
      beforeStatement={beforeStatement}
    />
  );
}

function Solver({
  view,
  reload,
  contextId,
  contextType,
  compact,
  split,
  header,
  onNextStep,
  beforeStatement,
}: {
  compact: boolean;
  split: boolean;
  header?: React.ReactNode;
  onNextStep?: () => void;
  beforeStatement?: React.ReactNode;
  view: SolveView;
  reload: () => void;
  contextId: string;
  contextType: "practice" | "assignment";
}) {
  const { status } = useAuth();
  const task = view.task;
  const last = view.submissions[0];
  const [selected, setSelected] = useState<string[]>(split && task.type === "choice" ? last?.answer.option_ids ?? [] : []);
  const [text, setText] = useState("");
  const [code, setCode] = useState(
    last?.answer.code ?? (task.type === "robot" ? task.starter_code || DEFAULT_KUMIR_STARTER : task.starter_code),
  );
  const uploads = useUploads("answer", 5);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const checking = view.submissions.some((s) => s.status === "checking");
  // Конфетти — только за новый верный ответ, а не за решённое раньше при открытии страницы.
  const effect = useSolutionEffect();
  const seenOnOpen = useRef(last?.id);
  const lastId = last?.id;
  const lastStatus = last?.status;
  useEffect(() => {
    if (!lastId || lastId === seenOnOpen.current || lastStatus === "checking") return;
    seenOnOpen.current = lastId;
    if (lastStatus === "correct" && !effect?.play()) celebrateOnce(`submission:${lastId}`, { count: 90 });
  }, [lastId, lastStatus, effect]);

  // Пока код проверяется в песочнице — опрашиваем статус.
  useEffect(() => {
    if (!checking) return;
    const t = setInterval(reload, 1200);
    return () => clearInterval(t);
  }, [checking, reload]);

  async function submitAnswer() {
    effect?.prepare();
    setBusy(true);
    setError(undefined);
    try {
      const answer =
        task.type === "choice"
          ? { option_ids: selected }
          : task.type === "code" || task.type === "robot"
            ? { code }
            : { text };
      await assessment.answer(task.id, contextId, answer, uploads.ids, contextType);
      if (task.type !== "code" && task.type !== "robot") {
        setText("");
        uploads.clear();
      }
      reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await submitAnswer();
  }

  const disabled =
    busy ||
    checking ||
    uploads.busy ||
    (task.type === "choice" && !selected.length) ||
    (task.type === "short" && !text.trim()) ||
    ((task.type === "code" || task.type === "robot") && !code.trim()) ||
    (task.type === "long" && !text.trim() && !uploads.ids.length) ||
    (task.type === "long" && task.file_mode === "required" && !uploads.ids.length);
  const isCodeLike = task.type === "code" || task.type === "robot";
  const singleCard = split && !isCodeLike;
  // Формулы, картинки и длинные варианты оставляем в одну колонку.
  const gridOptions = singleCard && task.type === "choice" && task.options.every(
    ({ text }) => text.length <= 40 && !/[\n$]|!\[|```/.test(text),
  );
  const submitButton = (
    <Button type="submit" loading={busy || checking} disabled={disabled}>
      {isCodeLike ? "Отправить на проверку" : singleCard && task.type === "choice" ? "Проверить ответ" : "Ответить"}
    </Button>
  );

  const answerForm =
    status !== "authenticated" ? (
      <Alert kind="info">
        Чтобы решить задачу, <Link href="/login" className="font-medium underline">войдите</Link> или{" "}
        <Link href="/register" className="font-medium underline">зарегистрируйтесь</Link>.
      </Alert>
    ) : (
      <form onSubmit={submit} className="space-y-3">
        {error && <Alert>{error}</Alert>}
        {task.type === "choice" && (
          <fieldset className="min-w-0">
            <legend className="mb-1 text-sm text-fg-soft">{task.multiple ? "Выберите все верные варианты" : "Выберите один вариант"}</legend>
            <div className={gridOptions ? "grid gap-2 sm:grid-cols-2" : "space-y-2"}>
              {task.options.map((o) => (
                <label key={o.id} className={`tm-opt flex cursor-pointer ${singleCard ? "min-h-11 items-center [&_p]:my-0! focus-within:ring-2 focus-within:ring-brand/30" : "items-start"} gap-2.5 rounded-xl border ${compact ? "px-3 py-2 text-sm" : "px-4 py-3"} ${selected.includes(o.id) ? "tm-opt-on border-brand bg-brand/5" : "border-line hover:bg-muted"}`}>
                  <input
                    type={task.multiple ? "checkbox" : "radio"}
                    name={`task-${task.id}`}
                    checked={selected.includes(o.id)}
                    onChange={(e) =>
                      setSelected(task.multiple ? (e.target.checked ? [...selected, o.id] : selected.filter((x) => x !== o.id)) : [o.id])
                    }
                    className={singleCard ? "size-4 shrink-0 accent-brand" : "mt-1 accent-brand"}
                  />
                  <span className="min-w-0 flex-1">
                    <Markdown text={o.text} compact={compact} />
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {task.type === "short" && (
          // Короткий ответ — поле и кнопка в одну строку с отступом.
          <div className={singleCard ? "grid gap-3 sm:grid-cols-[1fr_auto]" : "flex flex-wrap items-center gap-3"}>
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ваш ответ"
              aria-label="Ответ"
              maxLength={500}
              className={`h-11 w-full min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 ${singleCard ? "" : "max-w-sm"}`}
            />
            {submitButton}
          </div>
        )}
        {task.type === "long" && (
          <div className="space-y-2">
            <textarea
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ваше решение"
              aria-label="Решение"
              className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            />
            {task.file_mode !== "none" && (
              <div className="flex flex-wrap items-center gap-2">
                <AttachButton onFiles={uploads.add} label="Прикрепить файл с решением" />
                <span className="text-sm text-fg-soft">{task.file_mode === "required" ? "Файл обязателен" : "Можно прикрепить файл"}</span>
                <UploadChips items={uploads.items} onRemove={uploads.remove} />
              </div>
            )}
          </div>
        )}
        {task.type === "code" && (
          <div className="space-y-2.5">
            <CodeLimits task={task}/>
            <CodeEditor
              value={code}
              onChange={setCode}
              minHeight={split ? "320px" : "220px"}
              presentation="dark-panel"
              headerAction={<CodeSubmit disabled={disabled} busy={busy || checking}/>}
            />
          </div>
        )}
        {task.type === "robot" && (
          <RobotWorkspace
            config={task.robot_config ?? defaultRobotConfig()}
            code={code}
            onChange={setCode}
            onSubmit={() => void submitAnswer()}
            submitting={busy}
          />
        )}
        {task.type !== "short" && task.type !== "robot" && task.type !== "code" && (
          <div className={singleCard ? "flex flex-wrap items-center justify-end gap-3 border-t border-line pt-3" : undefined}>
            {singleCard && task.type === "choice" && task.multiple && (
              <span className="mr-auto text-sm text-fg-soft">Выбрано: {selected.length}</span>
            )}
            {submitButton}
          </div>
        )}
      </form>
    );

  const explanationBlock = view.explanation && (
    <details className="tm-expl rounded-xl border border-ok/40 bg-ok/5 px-3.5 py-2.5 text-sm" open={!singleCard && view.solved}>
      <summary className="cursor-pointer font-medium">Разбор решения</summary>
      <div className="mt-2">
        <Markdown text={view.explanation} compact={compact} />
      </div>
    </details>
  );

  const codeResultBlock =
    isCodeLike && last ? <CodeCheckConsole submission={last} /> : null;

  const codeHistoryCard = isCodeLike && <CodeHistory submissions={view.submissions} setCode={setCode} />;

  const nonCodeSubmissionsBlock =
    !isCodeLike && view.submissions.length > 0 ? (
      <div>
        {!singleCard && <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-soft">Мои попытки</h3>}
        <ul className="space-y-1.5">
          {view.submissions.slice(0, 10).map((s) => {
            const r = resultText(s);
            return (
              <li key={s.id} className="rounded-lg bg-muted px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <Badge tone={r.tone}>{r.text}</Badge>
                  <span className="text-xs text-fg-soft">{fmtDateTime(s.created_at)}</span>
                </div>
                {s.failed_test && <FailedTestDetails test={s.failed_test} />}
                {s.answer.text && <p className="mt-1 text-fg-soft">«{s.answer.text}»</p>}
                {s.teacher_comment && <p className="mt-1">Комментарий педагога: {s.teacher_comment}</p>}
                {s.files.map((f) => (
                  <div key={f.id} className="mt-1.5">
                    <AttachmentView att={f} />
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  if (singleCard) {
    return (
      <div className="tm-side-row">
      <section className="tm-card grid w-full grid-cols-1 gap-4 rounded-2xl border border-line bg-surface p-4 [overflow-wrap:anywhere] sm:p-6">
        {header}
        {beforeStatement}
        <Markdown text={task.statement} compact />
        {answerForm}
        <div role="status" className="empty:hidden">
          {last && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {last.status === "correct" ? (
                <>
                  {effect && effect.choice !== "classic" ? (
                    <span className="plus-label flex items-center gap-1 rounded-full px-3 py-1 text-sm"><Check size={16} /> Верно!</span>
                  ) : (
                    <span className="flex items-center gap-2 font-semibold text-ok"><Check size={18} /> Верно! Отличная работа.</span>
                  )}
                  {onNextStep && (
                    <button type="button" onClick={onNextStep} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-ok px-4 text-sm font-semibold text-surface hover:bg-ok/90">
                      Следующий шаг <ArrowRight size={16} />
                    </button>
                  )}
                </>
              ) : (
                <Badge tone={resultText(last).tone}>{resultText(last).text}</Badge>
              )}
            </div>
          )}
        </div>
        {explanationBlock}
        {nonCodeSubmissionsBlock && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-fg-soft">Мои попытки ({view.submissions.length})</summary>
            {nonCodeSubmissionsBlock}
          </details>
        )}
      </section>
      <AdSlot format="side" />
      </div>
    );
  }

  if (split && task.type === "robot") {
    return (
      <>

        <div className="space-y-4">
          <div className="tm-card space-y-2.5 rounded-2xl border border-line bg-surface p-4">
            {header}
            {beforeStatement}
            <Markdown text={task.statement} compact />
            {explanationBlock}
          </div>
          <div className="tm-card space-y-3 rounded-2xl border border-line bg-surface p-4">
            {answerForm}
            {codeResultBlock}
          </div>
          {codeHistoryCard}
        </div>
      </>
    );
  }

  if (split) {
    return (
      <>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,44%)_minmax(0,56%)] lg:items-start">
          <div className="space-y-3">
            <div className="tm-card space-y-3 rounded-2xl border border-line bg-surface p-4">
              {header}
              {beforeStatement}
              <Markdown text={task.statement} compact />
              {explanationBlock}
            </div>
            <AdSlot format="strip" />
            {codeHistoryCard}
          </div>
          <div className="tm-card space-y-3 rounded-2xl border border-line bg-surface p-4">
            {answerForm}
            {codeResultBlock}
          </div>
        </div>
      </>
    );
  }

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>

      {!compact && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="brand">{TASK_TYPE_LABELS[task.type]}</Badge>
          <Badge>{DIFFICULTY_LABELS[task.difficulty]}</Badge>
          {view.solved && <Badge tone="ok">решено ✓</Badge>}
        </div>
      )}
      <Markdown text={task.statement} compact={compact} />
      {answerForm}
      {codeResultBlock}
      {codeHistoryCard}
      {explanationBlock}
      {nonCodeSubmissionsBlock}
    </div>
  );
}


export function CodeLimits({task}: {task: Pick<SolveView["task"], "time_limit_s" | "memory_limit_mb">}) {
  return (<div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-muted/60 px-3 py-2 text-xs text-fg">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-2 py-1 font-medium shadow-2xs">
                  <Clock size={13} className="text-brand-text" />
                  <span>{task.time_limit_s} с</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-2 py-1 font-medium shadow-2xs">
                  <Cpu size={13} className="text-brand-text" />
                  <span>{task.memory_limit_mb} МБ</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-2 py-1 text-fg-soft shadow-2xs">
                  <Terminal size={13} className="text-brand-text" />
                  <span>
                    чтение — <code className="font-mono font-semibold text-fg">input()</code>, вывод —{" "}
                    <code className="font-mono font-semibold text-fg">print()</code>
                  </span>
                </span>
              </div>);
}

export function CodeSubmit({busy, disabled, onClick}: {busy:boolean; disabled:boolean; onClick?:()=>void}) {
  return (<button
                    type={onClick ? "button" : "submit"} onClick={onClick}
                    disabled={disabled}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-code-accepted px-3 font-sans text-xs font-semibold text-on-brand transition-colors hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-r-transparent" />
                    ) : (
                      <Play size={12} fill="currentColor" />
                    )}
                    {busy ? "Проверяется…" : "Отправить на проверку"}
                  </button>);
}

export function CodeHistory({submissions, setCode, total=submissions.length}: {
  submissions: Submission[]; setCode?: (code:string)=>void; total?:number;
}) {
  const [inspectSub, setInspectSub] = useState<Submission | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const codeHistoryCard =
    submissions.length > 0 ? (
      <div className="tm-card space-y-2 rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-soft">
            <History size={13} />
            Отправленные решения ({total})
          </span>
          <span className="text-[11px] text-fg-soft">Нажмите, чтобы посмотреть код</span>
        </div>
        <ul className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
          {submissions.map((s, idx) => {
            const b = codeHistoryBadge(s);
            const num = total - idx;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => {
                    setCopiedCode(false);
                    setInspectSub(s);
                  }}
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2 text-left text-xs transition-colors hover:border-brand/50 hover:bg-muted/60"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-mono font-semibold text-fg-soft">#{num}</span>
                    <span className={`rounded-md px-2 py-0.5 font-medium ${b.cls}`}>{b.text}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-[11px] text-fg-soft">
                    <span>{fmtDateTime(s.created_at)}</span>
                    <Code2 size={13} className="text-brand-text" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  const inspectModal = inspectSub && (
    <Modal
      open
      wide
      onClose={() => setInspectSub(null)}
      title={`Отправка от ${fmtDateTime(inspectSub.created_at)}`}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`rounded-md px-2.5 py-1 text-xs font-semibold ${codeHistoryBadge(inspectSub).cls}`}>
            {codeHistoryBadge(inspectSub).text}
          </span>
          {inspectSub.answer.code && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(inspectSub.answer.code ?? "");
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 1500);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-fg transition-colors hover:bg-muted"
              >
                {copiedCode ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
                {copiedCode ? "Скопировано" : "Скопировать код"}
              </button>
              {setCode && <button
                type="button"
                onClick={() => {
                  setCode(inspectSub.answer.code ?? "");
                  setInspectSub(null);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand transition-colors hover:bg-brand-strong"
              >
                <RotateCcw size={13} />
                Вставить в редактор
              </button>}
            </div>
          )}
        </div>

        {inspectSub.answer.code ? (
          <CodeEditor value={inspectSub.answer.code} readOnly minHeight="220px" presentation="dark-panel" />
        ) : (
          <p className="text-sm text-fg-soft">Код отсутствует.</p>
        )}

        <CodeCheckConsole submission={inspectSub} />
      </div>
    </Modal>
  );

  return <>{codeHistoryCard}{inspectModal}</>;
}
