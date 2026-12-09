"use client";

import { Check, ChevronRight, Copy, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { CodeEditor } from "@/components/code-editor";
import { AttachmentView } from "@/components/files";
import { FinishButton } from "@/components/finish-attempt";
import { Markdown } from "@/components/markdown";
import { ReviewForm } from "@/components/review-form";
import { FailedTestDetails, resultText } from "@/components/task-solver";
import { Alert, Badge, Button, Spinner } from "@/components/ui";
import { assessment, type Assignment, type Attempt, type AttemptTask, type Submission, type TaskDotStatus } from "@/lib/api";
import { bestAttempt, lastAttempt } from "@/lib/assignments";
import { fmtDateTime } from "@/lib/dates";
import { FAILURE_LABELS, TASK_TYPE_LABELS } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

type StudentRow = Assignment["students"][number];

function taskStatusOf(item: AttemptTask, inProgress: boolean): TaskDotStatus {
  if (inProgress) {
    if (item.check) {
      if (item.check.passed_once || item.check.status === "correct") return "correct";
      if (item.check.status === "checking") return "pending";
      return "incorrect";
    }
    const ans = item.answer;
    const hasAns =
      item.files.length > 0 ||
      !!(ans?.option_ids && ans.option_ids.length > 0) ||
      !!(ans?.text && ans.text.trim()) ||
      !!(ans?.code && ans.code.trim());
    return hasAns ? "answered" : "empty";
  }
  const r = item.result;
  if (!r) return "empty";
  if (r.status === "correct") return "correct";
  if (r.status === "reviewed") {
    if ((r.score ?? 0) >= 1) return "correct";
    if ((r.score ?? 0) > 0) return "partial";
    return "incorrect";
  }
  if (r.status === "incorrect" || r.status === "error") return "incorrect";
  return "pending";
}

function pillClasses(status: TaskDotStatus, active: boolean): string {
  if (active) {
    return "border-fg bg-fg text-surface ring-2 ring-fg/20";
  }
  switch (status) {
    case "correct":
      return "border-ok/40 bg-ok/15 text-ok hover:bg-ok/25";
    case "incorrect":
      return "border-danger/40 bg-danger/15 text-danger hover:bg-danger/25";
    case "partial":
    case "pending":
      return "border-sun/60 bg-sun/15 text-fg hover:bg-sun/25";
    case "answered":
      return "border-brand/40 bg-brand/15 text-brand-text hover:bg-brand/25";
    default:
      return "border-line bg-muted/60 text-fg-soft hover:bg-muted";
  }
}

function isCorrect(item: AttemptTask): boolean {
  const r = item.result;
  return !!r && (r.status === "correct" || (r.status === "reviewed" && (r.score ?? 0) >= 1));
}

function earnedOf(item: AttemptTask): number {
  return item.earned ?? (isCorrect(item) ? item.points : 0);
}

function gradeFor(percent: number, scale: Attempt["grade_scale"]): number {
  return percent >= scale["5"] ? 5 : percent >= scale["4"] ? 4 : percent >= scale["3"] ? 3 : 2;
}

/** Модальное окно с решениями ученика по заданиям (решение №88). */
export function StudentAttemptModal({
  assignment,
  row,
  initialTaskIndex = 0,
  onClose,
  onChanged,
}: {
  assignment: Assignment;
  row: StudentRow;
  initialTaskIndex?: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  // По умолчанию открываем текущую (если решает), иначе лучшую проверенную или последнюю.
  const defaultAttempt =
    lastAttempt(row)?.status === "in_progress"
      ? lastAttempt(row)
      : (bestAttempt(row) ?? lastAttempt(row));
  const [attemptId, setAttemptId] = useState<string | null>(defaultAttempt?.id ?? null);
  const [taskIdx, setTaskIdx] = useState(initialTaskIndex);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Решения ученика ${row.full_name}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[min(38rem,86dvh)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-fg shadow-xl"
      >
        {/* Шапка */}
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link href={`/dashboard/students/${row.student_id}`} className="text-sm font-semibold hover:underline">
                {row.full_name}
              </Link>
              {assignment.variants && row.variant && (
                <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[11px] font-medium text-fg-soft">
                  Вариант {row.variant}
                </span>
              )}
            </div>
            {row.attempts.length > 1 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {row.attempts.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setAttemptId(t.id);
                      setTaskIdx(0);
                    }}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      attemptId === t.id
                        ? "border-brand bg-brand/10 text-brand-text"
                        : "border-line text-fg-soft hover:bg-muted hover:text-fg"
                    }`}
                  >
                    Попытка {t.number}
                    {t.checked && t.grade ? ` · ${t.grade}` : t.status === "in_progress" ? " · идёт" : ""}
                  </button>
                ))}
              </div>
            )}
          </div>
          {attemptId && (
            <Link
              href={`/dashboard/attempts/${attemptId}`}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-[11px] font-medium text-fg-soft hover:bg-muted hover:text-fg"
              title="Открыть на отдельной странице"
            >
              <ExternalLink size={12} />
              <span className="hidden sm:inline">Полностью</span>
            </Link>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="grid h-7 w-7 place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
          >
            <X size={16} />
          </button>
        </div>

        {/* Содержимое */}
        {!attemptId ? (
          <div className="p-6 text-center text-xs text-fg-soft">
            Ученик ещё не приступал к работе.
          </div>
        ) : (
          <AttemptModalBody
            key={attemptId}
            attemptId={attemptId}
            studentName={row.full_name}
            taskIdx={taskIdx}
            setTaskIdx={setTaskIdx}
            onChanged={onChanged}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

function AttemptModalBody({
  attemptId,
  studentName,
  taskIdx,
  setTaskIdx,
  onChanged,
}: {
  attemptId: string;
  studentName: string;
  taskIdx: number;
  setTaskIdx: (i: number) => void;
  onChanged: () => void;
}) {
  const load = useLoad(() => assessment.attempt(attemptId), [attemptId]);
  const [marks, setMarks] = useState<Record<string, number>>({});
  const [error, setError] = useState<string>();

  // Живое обновление, если ученик сдал или педагог завершил попытку.
  useRealtime((e) => {
    if (e.type === "assignment" && e.attempt_id === attemptId) load.reload();
  });

  // Пока ученик решает — мягко подтягиваем свежие черновики раз в 5 секунд.
  const inProgress = load.data?.status === "in_progress";
  useEffect(() => {
    if (!inProgress) return;
    const t = setInterval(load.reload, 5000);
    return () => clearInterval(t);
  }, [inProgress, load.reload]);

  if (load.error) {
    return (
      <div className="p-5">
        <Alert>{load.error}</Alert>
      </div>
    );
  }
  if (!load.data) {
    return (
      <div className="grid place-items-center p-10">
        <Spinner />
      </div>
    );
  }

  const attempt = load.data;
  const safeIdx = Math.min(Math.max(0, taskIdx), Math.max(0, attempt.tasks.length - 1));
  const item = attempt.tasks[safeIdx];
  const reviewing = !inProgress && !attempt.self_study;

  function refreshAll() {
    setMarks({});
    load.reload();
    onChanged();
  }

  return (
    <>
      {/* Закреплённая верхняя часть: сводка + кнопки заданий (не прыгают при переключении) */}
      <div className="shrink-0 space-y-2 border-b border-line px-4 py-2.5">
        {error && <Alert>{error}</Alert>}

        {/* Краткая сводка по попытке */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-muted/40 px-3 py-1.5 text-xs">
          {inProgress ? (
            <span className="font-medium text-brand-text">Решает сейчас — показаны сохранённые ответы</span>
          ) : attempt.checked ? (
            <>
              <span className="font-semibold">
                Оценка:{" "}
                <span className={(attempt.grade ?? 0) >= 4 ? "text-ok" : (attempt.grade ?? 0) === 3 ? "" : "text-danger"}>
                  {attempt.grade}
                </span>
              </span>
              <span>
                {attempt.score} из {attempt.max_score} б. ({Math.round(attempt.percent ?? 0)}%)
              </span>
              {attempt.grade_override !== null && <span className="text-[11px] text-fg-soft">вручную</span>}
            </>
          ) : (
            <span className="font-medium text-tutor">Ждёт проверки</span>
          )}
          {attempt.submitted_at && (
            <span className="ml-auto text-[11px] text-fg-soft">
              сдана {fmtDateTime(attempt.submitted_at)}
              {attempt.auto_submitted ? " · время вышло" : ""}
              {attempt.finished_by_teacher ? " · завершили вы" : ""}
            </span>
          )}
        </div>

        {/* Переключатель заданий 1, 2, 3… */}
        {attempt.tasks.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {attempt.tasks.map((t, i) => {
              const st = taskStatusOf(t, !!inProgress);
              return (
                <button
                  key={t.task.id}
                  type="button"
                  onClick={() => setTaskIdx(i)}
                  className={`flex h-7 min-w-7 items-center justify-center rounded-lg border px-2 text-xs font-semibold tabular-nums transition-colors ${pillClasses(st, i === safeIdx)}`}
                  title={`Задание ${i + 1}: ${t.task.title}`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Прокручиваемая область — только выбранное задание */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {item && (
          <TaskDetail
            item={item}
            number={safeIdx + 1}
            inProgress={!!inProgress}
            reviewing={reviewing}
            overrideValue={marks[item.task.id]}
            onOverride={(v) =>
              setMarks((m) => {
                const next = { ...m };
                if (v === earnedOf(item)) delete next[item.task.id];
                else next[item.task.id] = v;
                return next;
              })
            }
            onChanged={refreshAll}
          />
        )}
      </div>

      {/* Закреплённая нижняя панель: итог проверки или досрочное завершение */}
      {reviewing && (
        <div className="shrink-0 border-t border-line px-4 py-2.5">
          <CompactReviewBar attempt={attempt} marks={marks} onSaved={refreshAll} />
        </div>
      )}
      {inProgress && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-4 py-2">
          <span className="text-xs text-fg-soft">
            Отвечено: {attempt.tasks.filter((t) => taskStatusOf(t, true) !== "empty").length} из {attempt.tasks.length}
          </span>
          <FinishButton
            attemptId={attempt.id}
            name={studentName}
            onDone={refreshAll}
            onError={setError}
            className="inline-flex h-7 items-center rounded-lg border border-danger/40 bg-danger/10 px-2.5 text-xs font-medium text-danger hover:bg-danger/20"
          />
        </div>
      )}
    </>
  );
}

function TaskDetail({
  item,
  number,
  inProgress,
  reviewing,
  overrideValue,
  onOverride,
  onChanged,
}: {
  item: AttemptTask;
  number: number;
  inProgress: boolean;
  reviewing: boolean;
  overrideValue: number | undefined;
  onOverride: (v: number) => void;
  onChanged: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const task = item.task;
  const chosen = new Set(item.answer?.option_ids ?? []);
  const codeText = item.answer?.code ?? "";

  function copyCode() {
    if (!codeText) return;
    void navigator.clipboard.writeText(codeText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="space-y-2">
      {/* Заголовок задания */}
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="text-sm font-semibold">
          №{number} · {task.title}
        </h3>
        <Badge>{TASK_TYPE_LABELS[task.type]}</Badge>
        <span className="ml-auto text-xs text-fg-soft tabular-nums">
          {!inProgress ? `${item.earned ?? 0} из ${item.points} б.` : `${item.points} б.`}
        </span>
      </div>

      {/* Сворачиваемые условие и эталонное решение */}
      <details className="group rounded-lg border border-line bg-bg/60 px-3 py-1.5 text-xs">
        <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-fg-soft hover:text-fg">
          <ChevronRight size={13} className="transition-transform group-open:rotate-90" />
          Условие задачи
        </summary>
        <div className="mt-2 border-t border-line pt-2">
          <Markdown text={task.statement} compact />
        </div>
      </details>

      {(task.type === "choice" || task.type === "short" || task.explanation) && (
        <details className="group rounded-lg border border-line bg-bg/60 px-3 py-1.5 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-fg-soft hover:text-fg">
            <ChevronRight size={13} className="transition-transform group-open:rotate-90" />
            Правильный ответ и разбор
          </summary>
          <div className="mt-2 space-y-1.5 border-t border-line pt-2 text-xs">
            {task.type === "choice" && (
              <p>
                Верные варианты:{" "}
                <span className="font-medium text-ok">
                  {task.options
                    .filter((o) => o.is_correct)
                    .map((o) => o.text)
                    .join("; ") || "—"}
                </span>
              </p>
            )}
            {task.type === "short" && task.answers && (
              <p>
                Принимаемые ответы:{" "}
                <span className="font-medium text-ok">{task.answers.map((a) => a.value).join(", ")}</span>
              </p>
            )}
            {task.explanation && <Markdown text={task.explanation} compact />}
          </div>
        </details>
      )}

      {/* Ответ ученика */}
      <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium tracking-wide text-fg-soft uppercase">
            {inProgress ? "Ответ сейчас" : "Решение ученика"}
          </span>
          {task.type === "code" && codeText && (
            <button
              type="button"
              onClick={copyCode}
              className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[11px] text-fg-soft hover:bg-muted hover:text-fg"
            >
              {copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
              {copied ? "Скопировано" : "Копировать"}
            </button>
          )}
        </div>

        {task.type === "choice" && (
          <ul className="space-y-1 text-xs">
            {task.options.map((o) => {
              const picked = chosen.has(o.id);
              const style =
                picked && !inProgress
                  ? o.is_correct
                    ? "border-ok bg-ok/10"
                    : "border-danger bg-danger/10"
                  : picked
                    ? "border-brand bg-brand/10"
                    : o.is_correct && !inProgress
                      ? "border-ok/40 bg-ok/5"
                      : "border-line";
              return (
                <li key={o.id} className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 ${style}`}>
                  <span className="mt-0.5 text-[11px] font-semibold">
                    {picked ? (inProgress ? "●" : o.is_correct ? "✓" : "✗") : o.is_correct && !inProgress ? "✓" : "○"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <Markdown text={o.text} compact />
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {task.type === "short" && (
          <p className="text-xs">
            {item.answer?.text ? (
              <span className="rounded-md bg-muted px-2 py-0.5 font-medium">{item.answer.text}</span>
            ) : (
              <span className="text-fg-soft">Нет ответа</span>
            )}
          </p>
        )}

        {task.type === "long" && (
          <div className="space-y-1.5 text-xs">
            {item.answer?.text ? (
              <p className="whitespace-pre-wrap rounded-lg bg-muted/60 px-3 py-2">{item.answer.text}</p>
            ) : (
              !item.files.length && <p className="text-fg-soft">Нет ответа</p>
            )}
          </div>
        )}

        {task.type === "code" && (
          <div className="space-y-1.5">
            {codeText ? (
              <CodeEditor value={codeText} readOnly minHeight="110px" presentation="dark-panel" />
            ) : (
              <p className="text-xs text-fg-soft">Код ещё не написан</p>
            )}
            {inProgress && item.check && (
              <p className="text-xs text-fg-soft">
                Проверок по кнопке: {item.check.count} ·{" "}
                {item.check.status === "correct"
                  ? "все тесты пройдены ✓"
                  : item.check.status === "checking"
                    ? "проверяется…"
                    : item.check.forbidden_word
                      ? `запрещённое слово: ${item.check.forbidden_word}`
                      : `не прошли тесты: ${item.check.failed ?? "?"} из ${item.check.total ?? "?"}`}
              </p>
            )}
          </div>
        )}

        {item.files.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {item.files.map((f) => (
              <AttachmentView key={f.id} att={f} />
            ))}
          </div>
        )}

        {/* Результат проверки */}
        {item.result && (
          <div className="space-y-1.5 border-t border-line pt-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={resultText(item.result).tone}>{resultText(item.result).text}</Badge>
              {item.result.reviewed_at && <Badge>решение педагога</Badge>}
            </div>
            {item.result.failed_test && <FailedTestDetails test={item.result.failed_test} />}
            {item.result.teacher_comment && (
              <p className="text-fg-soft">Комментарий педагога: {item.result.teacher_comment}</p>
            )}
            <CompactRunLog sub={item.result} />
            {task.type === "long" && <ReviewForm sub={item.result} points={item.points} onChanged={onChanged} />}
            {task.type === "code" && item.result.status !== "checking" && (
              <ReviewForm sub={item.result} points={item.points} onChanged={onChanged} openLabel="Проверить вручную" />
            )}
          </div>
        )}

        {!item.result && !inProgress && (
          <p className="border-t border-line pt-2 text-xs text-fg-soft">Без ответа — 0 баллов</p>
        )}

        {/* Переключатель Верно/Неверно для заданий с автопроверкой */}
        {reviewing && task.type !== "long" && !(task.type === "code" && item.result) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2 text-xs">
            <span className="text-fg-soft">Ваше решение:</span>
            <button
              type="button"
              onClick={() => onOverride(item.points)}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                (overrideValue ?? earnedOf(item)) === item.points
                  ? "border-ok bg-ok/10 text-ok"
                  : "border-line text-fg-soft hover:text-fg"
              }`}
            >
              ✓ Верно
            </button>
            <button
              type="button"
              onClick={() => onOverride(0)}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                (overrideValue ?? earnedOf(item)) === 0
                  ? "border-danger bg-danger/10 text-danger"
                  : "border-line text-fg-soft hover:text-fg"
              }`}
            >
              ✗ Неверно
            </button>
            {overrideValue !== undefined && <span className="text-[11px] text-brand-text">изменено</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function CompactRunLog({ sub }: { sub: Submission }) {
  if (!sub.run_log?.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-fg-soft hover:text-fg">
        Протокол тестов ({sub.run_log.length})
      </summary>
      <ul className="mt-2 space-y-1">
        {sub.run_log.map((c) => (
          <li key={c.number} className="rounded-lg bg-muted px-2.5 py-1.5 font-mono">
            <span className={c.status === "passed" ? "text-ok" : "text-danger"}>
              Тест №{c.number}: {c.status === "passed" ? "пройден" : (FAILURE_LABELS[c.status as keyof typeof FAILURE_LABELS] ?? c.status)}
            </span>
            {c.time_ms !== undefined && <span className="text-fg-soft"> · {c.time_ms} мс</span>}
            {c.output && <div className="text-fg-soft whitespace-pre-wrap">вывод: {c.output}</div>}
            {c.error && <div className="text-danger whitespace-pre-wrap">{c.error}</div>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function CompactReviewBar({
  attempt,
  marks,
  onSaved,
}: {
  attempt: Attempt;
  marks: Record<string, number>;
  onSaved: () => void;
}) {
  const [grade, setGrade] = useState(attempt.grade_override ? String(attempt.grade_override) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const earned = attempt.tasks.reduce((n, t) => n + (t.task.id in marks ? marks[t.task.id] : (t.earned ?? 0)), 0);
  const percent = attempt.max_score ? (earned / attempt.max_score) * 100 : 0;
  const auto = gradeFor(percent, attempt.grade_scale);
  const changes = Object.keys(marks).length;
  const gradeChanged = (grade ? Number(grade) : null) !== attempt.grade_override;
  const confirm = attempt.needs_review && !attempt.reviewed_at;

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
    <div className="space-y-1.5 rounded-xl border border-brand/35 bg-brand/5 px-3 py-2 text-xs">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{confirm ? "Подтвердите проверку" : "Итог проверки"}</p>
          <p className="text-[11px] text-fg-soft">
            {earned} из {attempt.max_score} б. · {Math.round(percent)}% · по критериям — {auto}
          </p>
        </div>
        <select
          value={grade}
          onChange={(e) => setGrade(e.target.value)}
          aria-label="Оценка"
          className="h-8 rounded-lg border border-line bg-surface px-2 text-xs outline-none focus:border-brand"
        >
          <option value="">По критериям: {auto}</option>
          {[5, 4, 3, 2, 1].map((g) => (
            <option key={g} value={g}>
              {g} — вручную
            </option>
          ))}
        </select>
        <Button onClick={save} loading={busy} disabled={!confirm && !changes && !gradeChanged} className="h-8 px-2.5 text-xs">
          {confirm ? "Подтвердить" : "Сохранить"}
        </Button>
      </div>
    </div>
  );
}
