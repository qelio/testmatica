"use client";

import { Ellipsis, Hand, Settings2, UserMinus, ChevronDown, FileDown, Info, LayoutGrid, Printer, RotateCcw, Square, Table2, Trash2, UserPlus } from "lucide-react";
import { useLessonNav } from "@/lib/lesson-nav";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";

import { ReviewProvider, ReviewBar, Badges } from "@/components/ai-review";
import { AiConsentPanel } from "@/components/ai-consent";
import { AssignmentEdit } from "@/components/assignment-edit";
import { FinishButton } from "@/components/finish-attempt";
import { Markdown } from "@/components/markdown";
import { ProctorAlertsIcon, ProctorProvider, ProctorScreenSlot } from "@/components/proctor-inline";
import { Avatar } from "@/components/tutor-card";
import { LessonControls } from "@/components/live-lesson";
import { StudentAttemptModal } from "@/components/student-attempt-modal";
import { ThemeScope } from "@/components/theme-scope";
import { Alert, Badge, Button, Field, Modal, Spinner } from "@/components/ui";
import { type Assignment, assessment, classroom, saveFile, type TaskDotStatus } from "@/lib/api";
import { attemptsText, bestAttempt, fmtLimit, KIND_LABELS, lastAttempt, studentStatus, summary } from "@/lib/assignments";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, fromInputs } from "@/lib/dates";
import { errorText, useLoad } from "@/lib/hooks";
import { QualityMonitor } from "@/components/proctor-quality";
import { useRealtime } from "@/lib/realtime";

type StudentRowData = Assignment["students"][number];
type ViewMode = "cards" | "table";
type SortMode = "status" | "alpha" | "score";

const DOT_STYLES: Record<TaskDotStatus, string> = {
  correct: "bg-ok border-ok/60",
  incorrect: "bg-danger border-danger/60",
  partial: "bg-sun border-sun/70",
  pending: "bg-sun/75 border-sun",
  answered: "bg-sky/60 border-sky",
  empty: "bg-muted border-line",
};

const DOT_LABELS: Record<TaskDotStatus, string> = {
  correct: "верно",
  incorrect: "ошибка",
  partial: "частично",
  pending: "на проверке",
  answered: "есть ответ",
  empty: "нет ответа",
};

export default function AssignmentPage() {
  return <Suspense fallback={<Spinner />}><AssignmentDetail /></Suspense>;
}

function AssignmentDetail() {
  const fromExamList = useSearchParams().get("exam") === "1";
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const a = useLoad(() => assessment.assignment(id), [id]);
  useLessonNav(!!a.data?.is_module);
  // Ведёт работу: автор или педагог класса с правом «Работы класса» (решение №61); у самостоятельной — сам ученик.
  const isTeacher = !!a.data && (a.data.kind === "self" ? a.data.teacher_id === user?.id : !!a.data.teacher_view);

  // Начал, сдал, завершил педагог — сразу, через WebSocket.
  useRealtime((e) => {
    if ((e.type === "assignment" && e.assignment_id === id) || e.type === "reconnected") a.reload();
  });
  // Запасной вариант, если WebSocket оборвался: тест на уроке и работы «в процессе» — раз в несколько секунд.
  const active = !!a.data && (isTeacher || !!a.data.paused_at) && !a.data.closed && (a.data.kind === "live" || summary(a.data).inProgress > 0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(a.reload, 2200);
    return () => clearInterval(t);
  }, [active, a.reload]);

  if (a.error) return <Alert>{a.error}</Alert>;
  if (!a.data) return <Spinner />;
  // Ученик видит работу в оформлении теста (решение №42); контроль педагога — в обычном.
  return (
    <ThemeScope page theme={isTeacher ? null : a.data.settings.theme} className={`mx-auto ${isTeacher ? "max-w-6xl" : "max-w-3xl"}`}>
      <div className="space-y-5">
        <Link href={fromExamList && !isTeacher ? "/dashboard/assignments?exam=1" : a.data.practice_exam_id ? "/dashboard/exams?view=training" : a.data.is_module?"/dashboard/module-lessons":"/dashboard/assignments"} className="text-sm text-fg-soft hover:text-fg">
          ← {fromExamList && !isTeacher ? "Назначенные тесты · ЕГЭ и ОГЭ" : a.data.practice_exam_id ? "Тренировки ЕГЭ и ОГЭ" : a.data.is_module?"Уроки по модулям":isTeacher ? "Назначение тестов" : "Назначенные тесты"}
        </Link>
        <Header a={a.data} isTeacher={isTeacher} />
        {isTeacher && a.data.ai_proctoring && user?.id === a.data.teacher_id ? (
          <ReviewProvider key={id} id={id} students={a.data.students} title={a.data.title} admin={user.roles.includes("admin")}>
            <TeacherPanel a={a.data} reload={a.reload} />
          </ReviewProvider>
        ) : isTeacher ? <TeacherPanel a={a.data} reload={a.reload} /> : <StudentPanel a={a.data} />}
      </div>
    </ThemeScope>
  );
}

function Header({ a, isTeacher }: { a: Assignment; isTeacher: boolean }) {
  const [infoOpen, setInfoOpen] = useState(false);

  const monitoring = a.ai_proctoring_required ? "ИИ-прокторинг обязателен" : a.ai_proctoring ? "ИИ-прокторинг по желанию" : a.proctoring ? "Обычный прокторинг" : null;
  const briefMeta = [
    a.target_title,
    a.is_module && fmtDateTime(a.opens_at ?? a.created_at),
    a.deadline ? `до ${fmtDateTime(a.deadline)}` : null,
    isTeacher && a.variants ? `вариантов: ${a.variants.length}` : `заданий: ${a.tasks_count}`,
    !a.variants ? fmtLimit(a.settings) : fmtLimit(a.variants[0].settings),
    monitoring,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold tracking-tight">{a.title}</h1>
        <Badge tone={a.kind === "live" ? "brand" : "neutral"}>{a.is_module ? "Урок по модулю" : KIND_LABELS[a.kind]}</Badge>
        {a.not_open_yet && a.opens_at && <Badge>откроется {fmtDateTime(a.opens_at)}</Badge>}
        {a.kind === "live" && !a.closed && !a.not_open_yet && <Badge tone="brand">идёт сейчас</Badge>}
        {a.closed && <Badge>завершён</Badge>}
        {a.overdue && !a.closed && <Badge tone="warn">срок прошёл</Badge>}

        {/* Подробности работы (педагог, ссылки на тесты/варианты, параметры) — в поповере по наведению */}
        <div
          className="relative"
          onMouseEnter={() => setInfoOpen(true)}
          onMouseLeave={() => setInfoOpen(false)}
        >
          <button
            type="button"
            onFocus={() => setInfoOpen(true)}
            onBlur={(e) => {
              if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) setInfoOpen(false);
            }}
            onClick={() => setInfoOpen((v) => !v)}
            aria-label="Подробности работы"
            className="grid h-6 w-6 place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
          >
            <Info size={15} />
          </button>

          {infoOpen && (
            <div className="absolute top-full left-0 z-30 w-80 pt-1.5 sm:w-96">
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3.5 text-xs shadow-lg">
                <div className="space-y-1 text-fg-soft">
                  <div>
                    <span className="text-fg font-medium">Кому:</span> {a.target_title}
                  </div>
                  <div>
                    <span className="text-fg font-medium">Педагог:</span> {a.teacher_name}
                  </div>
                  {a.module && (
                    <div>
                      <span className="text-fg font-medium">Тема:</span>{" "}
                      <Link href={`/dashboard/library/module/${a.module.id}`} className="text-brand-text hover:underline">
                        {a.module.title}
                      </Link>
                    </div>
                  )}
                  {isTeacher && a.test_id && !a.variants && (
                    <div>
                      <span className="text-fg font-medium">Тест:</span>{" "}
                      <Link href={`/dashboard/tests/${a.test_id}`} className="text-brand-text hover:underline">
                        {a.test_title}
                      </Link>
                    </div>
                  )}
                </div>

                {isTeacher && a.variants && (
                  <div className="space-y-1 border-t border-line pt-2">
                    <div className="font-medium text-fg">Варианты</div>
                    <ul className="space-y-1">
                      {a.variants.map((v) => (
                        <li key={v.number} className="leading-snug">
                          <span className="font-medium text-fg">В{v.number}:</span>{" "}
                          <Link href={`/dashboard/tests/${v.test_id}`} className="text-brand-text hover:underline">
                            {v.test_title}
                          </Link>
                          <span className="block text-[11px] text-fg-soft">
                            {[
                              `заданий: ${v.tasks_count}`,
                              `баллов: ${v.max_score}`,
                              fmtLimit(v.settings),
                              `учеников: ${a.students.filter((s) => s.variant === v.number).length}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="border-t border-line pt-2 text-[11px] text-fg-soft">
                  {[
                    a.opens_at ? `открыт с ${fmtDateTime(a.opens_at)}` : null,
                    a.deadline ? `сдать до ${fmtDateTime(a.deadline)}` : null,
                    attemptsText(a),
                    !a.variants ? `баллов: ${a.max_score}` : null,
                    a.grade_to_journal ? "оценка в журнал" : null,
                    !a.is_module && a.result_after_review ? (isTeacher ? "оценка — после вашей проверки" : "оценка — после проверки педагогом") : null,
                    monitoring,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="text-xs text-fg-soft">{briefMeta}</p>
    </div>
  );
}

function statusRank(row: StudentRowData): number {
  const last = lastAttempt(row);
  if (last?.status === "in_progress") return 0;
  if (row.attempts.some((t) => t.status === "submitted" && !t.checked)) return 1;
  if (bestAttempt(row)) return 2;
  return 3;
}

function tasksCountFor(a: Assignment, row: StudentRowData): number {
  if (a.variants && row.variant) {
    const v = a.variants.find((x) => x.number === row.variant);
    if (v) return v.tasks_count;
  }
  return a.tasks_count;
}

function canReassignRow(a: Assignment, row: StudentRowData): boolean {
  const last = lastAttempt(row);
  return (
    last?.status !== "in_progress" &&
    (!!last || a.overdue || a.closed) &&
    (a.max_attempts === null ? a.overdue || a.closed : row.attempts.length >= row.allowed_attempts)
  );
}

/** Выпадающее меню экспорта в PDF: ведомость результатов класса и задания теста (по вариантам, с ответами или без). */
function ExportPdfMenu({ a, onError }: { a: Assignment; onError: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  async function runExport(fn: () => Promise<Blob>, filename: string) {
    setOpen(false);
    setBusy(true);
    try {
      const blob = await fn();
      saveFile(blob, filename);
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={ref} className="relative">
      <Button variant="secondary" className="h-9" disabled={busy} onClick={() => setOpen((v) => !v)}>
        <FileDown size={15} />
        {busy ? "Формируем…" : "Экспорт PDF"}
        <ChevronDown size={14} className="opacity-70" />
      </Button>
      {open && (
        <div className="mt-1 rounded-lg border border-line bg-surface p-1">
          <button
            type="button"
            onClick={() => void runExport(() => assessment.exportAssignmentResultsPdf(a.id), "rezultaty.pdf")}
            className="flex w-full flex-col rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
          >
            <span className="font-medium text-fg">Результаты класса (PDF)</span>
            <span className="text-xs text-fg-soft">{a.is_module ? "Результаты по заданиям" : "Ведомость с оценками и матрицей заданий"}</span>
          </button>

          <div className="my-1 border-t border-line" />

          {a.variants ? (
            <div className="space-y-0.5">
              <div className="px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-fg-soft">
                Задания по вариантам
              </div>
              {a.variants.map((v) => (
                <div key={v.number} className="flex items-center justify-between gap-1 rounded-lg px-3 py-1.5 text-xs hover:bg-muted/60">
                  <span className="font-medium text-fg">Вариант {v.number}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        void runExport(
                          () => assessment.exportAssignmentTasksPdf(a.id, { variant: v.number, withAnswers: false }),
                          `zadaniya-var${v.number}.pdf`,
                        )
                      }
                      className="rounded-md border border-line bg-surface px-2 py-1 font-medium text-fg hover:border-brand hover:text-brand-text"
                    >
                      Задания
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runExport(
                          () => assessment.exportAssignmentTasksPdf(a.id, { variant: v.number, withAnswers: true }),
                          `zadaniya-var${v.number}-otvety.pdf`,
                        )
                      }
                      className="rounded-md border border-line bg-surface px-2 py-1 font-medium text-fg hover:border-brand hover:text-brand-text"
                    >
                      С ответами
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  void runExport(
                    () => assessment.exportAssignmentTasksPdf(a.id, { withAnswers: false }),
                    "zadaniya.pdf",
                  )
                }
                className="flex w-full flex-col rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <span className="font-medium text-fg">Задания (для учеников)</span>
                <span className="text-xs text-fg-soft">Условия и варианты без ответов</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void runExport(
                    () => assessment.exportAssignmentTasksPdf(a.id, { withAnswers: true }),
                    "zadaniya-otvety.pdf",
                  )
                }
                className="flex w-full flex-col rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <span className="font-medium text-fg">Задания с ответами (для учителя)</span>
                <span className="text-xs text-fg-soft">Условия, верные ответы и разбор</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TeacherPanel({ a, reload }: { a: Assignment; reload: () => void }) {
  const [error, setError] = useState<string>();
  const portraits=useLoad(()=>assessment.portraits(a.id),[a.id,a.students.length]);
  const [closing, setClosing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [addingStudents, setAddingStudents] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [sortMode, setSortMode] = useState<SortMode>("alpha");
  const [variantFilter, setVariantFilter] = useState<number | null>(null);
  const [showScreens, setShowScreens] = useState(false);
  const [opened, setOpened] = useState<{ studentId: string; taskIndex: number } | null>(null);
  const [reassignTarget, setReassignTarget] = useState<StudentRowData | null>(null);
  const router = useRouter();

  const s = summary(a);
  const notStarted = a.students.filter((r) => r.attempts.length === 0).length;

  const visibleStudents = useMemo(() => {
    const list = variantFilter ? a.students.filter((r) => r.variant === variantFilter) : [...a.students];
    if (sortMode === "status") {
      list.sort((x, y) => statusRank(x) - statusRank(y) || x.full_name.localeCompare(y.full_name, "ru"));
    } else if (sortMode === "score") {
      const scoreOf = (r: StudentRowData) => bestAttempt(r)?.percent ?? -1;
      list.sort((x, y) => scoreOf(y) - scoreOf(x) || x.full_name.localeCompare(y.full_name, "ru"));
    } else {
      list.sort((x, y) => x.full_name.localeCompare(y.full_name, "ru"));
    }
    return list;
  }, [a.students, sortMode, variantFilter]);

  const openedRow = opened ? a.students.find((r) => r.student_id === opened.studentId) ?? null : null;

  async function removeOne(row: StudentRowData) {
    const warn = row.attempts.length ? a.is_module ? " Данные этого урока будут удалены." : " Его попытки и оценка за этот тест будут удалены." : "";
    if (!window.confirm(`Убрать тест у ученика ${row.full_name}?${warn}`)) return;
    try {
      const res = await assessment.removeStudents(a.id, { student_ids: [row.student_id] });
      if (res.deleted) router.replace("/dashboard/assignments");
      else reload();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {editing && (
        <AssignmentEdit
          a={a}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
      {addingStudents && (
        <AddStudentsModal
          a={a}
          onClose={() => setAddingStudents(false)}
          onAdded={() => {
            setAddingStudents(false);
            reload();
          }}
        />
      )}
      {openedRow && (
        <StudentAttemptModal
          assignment={a}
          row={openedRow}
          initialTaskIndex={opened?.taskIndex ?? 0}
          onClose={() => setOpened(null)}
          onChanged={reload}
        />
      )}
      {reassignTarget && (
        <ReassignModal
          a={a}
          row={reassignTarget}
          onClose={() => setReassignTarget(null)}
          onDone={() => {
            setReassignTarget(null);
            reload();
          }}
          onError={setError}
        />
      )}

      <LessonControls a={a} reload={reload} finish={
        !a.closed && (
          <Button
            variant="primary"
            className="h-8! rounded-lg! px-2.5! text-[13px]! whitespace-nowrap"
            loading={closing}
            onClick={async () => {
              if (!window.confirm(a.is_module ? "Завершить урок для всех? Решённые задачи останутся в курсе." : "Завершить работу для всех? Сохранённые ответы уйдут на проверку.")) return;
              setClosing(true);
              try {
                await assessment.closeAssignment(a.id);
                reload();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setClosing(false);
              }
            }}
          >
            {a.is_module ? "Завершить урок" : "Завершить тест"}
          </Button>
        )} >
        <Button variant="secondary" className="h-9" onClick={() => setAddingStudents(true)}>
          <UserPlus size={15} />
          Добавить учеников
        </Button>
        <Link
          href={`/dashboard/assignments/${a.id}/drafts`}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-medium text-fg transition-colors hover:bg-muted"
        >
          <Printer size={15} />
          Черновики PDF
        </Link>
        <ExportPdfMenu a={a} onError={setError} />
        <Button variant="secondary" className="h-9" onClick={() => setEditing(true)}>
          <Settings2 size={15} /> Изменить параметры
        </Button>
        {s.total - s.submitted > 0 && (
          <Button
            variant="ghost"
            className="h-9"
            onClick={async () => {
              const n = s.total - s.submitted;
              if (!window.confirm(`Убрать работу у всех, кто его не сдал (${n})? Начатые ими попытки будут удалены.`)) return;
              try {
                const res = await assessment.removeStudents(a.id, { not_submitted: true });
                if (res.deleted) router.replace(a.is_module ? "/dashboard/module-lessons" : "/dashboard/assignments");
                else reload();
              } catch (e) {
                setError(errorText(e));
              }
            }}
          >
            <UserMinus size={15} /> Убрать у не сдавших
          </Button>
        )}
        <Button
          variant="ghost"
          className="h-9 text-danger!"
          onClick={async () => {
            if (!window.confirm(a.is_module ? "Удалить урок и попытки всех учеников?" : `Удалить «${a.title}» у всех учеников? Попытки и оценки в журнале за него будут удалены.`)) return;
            try {
              await assessment.deleteAssignment(a.id);
              router.replace(a.is_module ? "/dashboard/module-lessons" : "/dashboard/assignments");
            } catch (e) {
              setError(errorText(e));
            }
          }}
        >
          <Trash2 size={15} /> {a.is_module ? "Удалить урок" : "Удалить тест"}
        </Button>

      </LessonControls>

      <ReviewBar />
      {a.ai_proctoring && !a.closed && <QualityMonitor key={a.id} assignment={a} />}

      {/* Сводные карточки-метрики */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <MetricCard
          value={`${s.inProgress} / ${s.total}`}
          label="решают сейчас"
          accent={s.inProgress > 0 ? "text-brand-text" : undefined}
        />
        <MetricCard
          value={`${s.submitted} / ${s.total}`}
          label="сдали работу"
          accent={s.submitted > 0 ? "text-ok" : undefined}
        />
        <MetricCard
          value={String(s.toReview)}
          label="ждут проверки"
          accent={s.toReview > 0 ? "text-tutor" : undefined}
        />
        <MetricCard value={String(notStarted)} label="ещё не начинали" />
        <MetricCard value={s.avg !== null ? `${s.avg}%` : "—"} label="средний результат" />
      </div>

      {/* Переключатели вида, сортировки, вариантов и легенда */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-xs">
        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("cards")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
              viewMode === "cards" ? "bg-brand text-on-brand" : "text-fg-soft hover:text-fg"
            }`}
          >
            <LayoutGrid size={14} />
            Карточки
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
              viewMode === "table" ? "bg-brand text-on-brand" : "text-fg-soft hover:text-fg"
            }`}
          >
            <Table2 size={14} />
            Таблица
          </button>
        </div>

        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
          {(
            [
              ["alpha", "По алфавиту"],
              ["status", "По статусу"],
              ["score", "По баллам"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSortMode(key)}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                sortMode === key ? "bg-muted text-fg" : "text-fg-soft hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {a.variants && (
          <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setVariantFilter(null)}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                variantFilter === null ? "bg-muted text-fg" : "text-fg-soft hover:text-fg"
              }`}
            >
              Все
            </button>
            {a.variants.map((v) => (
              <button
                key={v.number}
                type="button"
                onClick={() => setVariantFilter(v.number)}
                className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                  variantFilter === v.number ? "bg-muted text-fg" : "text-fg-soft hover:text-fg"
                }`}
              >
                В{v.number}
              </button>
            ))}
          </div>
        )}

        {a.proctoring && viewMode === "cards" && (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 font-medium text-fg hover:bg-muted/60">
            <input
              type="checkbox"
              checked={showScreens}
              onChange={(e) => setShowScreens(e.target.checked)}
              className="h-3.5 w-3.5 accent-brand"
            />
            Показывать экраны
          </label>
        )}

        {viewMode === "cards" && (
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-fg-soft">
            <LegendDot status="correct" label="верно" />
            <LegendDot status="incorrect" label="ошибка" />
            <LegendDot status="partial" label="частично / проверка" />
            <LegendDot status="answered" label="есть ответ" />
            <LegendDot status="empty" label="нет ответа" />
          </div>
        )}
      </div>

      {/* Сетка карточек учеников или классическая таблица */}
      <ProctorProvider assignmentId={a.id} enabled={a.proctoring && showScreens && viewMode === "cards"} onError={setError}>
        {viewMode === "cards" ? (
          <div className={`grid auto-rows-fr gap-2 ${showScreens ? "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "grid-cols-[repeat(auto-fill,minmax(min(100%,216px),1fr))]"}`}>
            {visibleStudents.map((row) => (
              <StudentCard portrait={portraits.data?.[row.student_id]?.url??null}
                key={row.student_id}
                a={a}
                row={row}
                onOpen={(taskIndex = 0) => setOpened({ studentId: row.student_id, taskIndex })}
                onReassign={() => setReassignTarget(row)}
                onRemove={() => void removeOne(row)}
                onChanged={reload}
                onError={setError}
              />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-fg-soft">
                  <th className="px-4 py-2.5 font-medium">Ученик</th>
                  {a.variants && <th className="px-3 py-2.5 text-center font-medium">Вариант</th>}
                  <th className="px-3 py-2.5 font-medium">Статус</th>
                  <th className="px-3 py-2.5 text-center font-medium">Баллы</th>
                  {!a.is_module && <th className="px-3 py-2.5 text-center font-medium">Оценка</th>}
                  <th className="px-3 py-2.5 font-medium">Сдано</th>
                  <th className="px-3 py-2.5" aria-label="Действия" />
                </tr>
              </thead>
              <tbody>
                {visibleStudents.map((row) => (
                  <StudentTableRow
                    key={row.student_id}
                    a={a}
                    row={row}
                    onOpen={() => setOpened({ studentId: row.student_id, taskIndex: 0 })}
                    onReassign={() => setReassignTarget(row)}
                    onRemove={() => void removeOne(row)}
                    onChanged={reload}
                    onError={setError}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ProctorProvider>
    </div>
  );
}

function MetricCard({ value, label, accent }: { value: string; label: string; accent?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
      <div className={`text-lg font-semibold leading-tight tracking-tight tabular-nums ${accent ?? "text-fg"}`}>{value}</div>
      <div className="mt-0.5 text-[11px] text-fg-soft">{label}</div>
    </div>
  );
}

function LegendDot({ status, label }: { status: TaskDotStatus; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-block h-2.5 w-2.5 rounded-[3px] border ${DOT_STYLES[status]}`} aria-hidden />
      {label}
    </span>
  );
}

/** Карточка ученика в сетке контроля: прогресс по заданиям, статус, иконки действий, клик — окно решений. */
function StudentCard({
  portrait,
  a,
  row,
  onOpen,
  onReassign,
  onRemove,
  onChanged,
  onError,
}: {
  portrait:string|null;
  a: Assignment;
  row: StudentRowData;
  onOpen: (taskIndex?: number) => void;
  onReassign: () => void;
  onRemove: () => void;
  onChanged: () => void;
  onError: (e: string) => void;
}) {
  const [offset] = useState(() => (a.server_time ? new Date(a.server_time).getTime() - Date.now() : 0));
  const [finishing, setFinishing] = useState(false);
  const st = rowStatus(a, row);
  const last = lastAttempt(row);
  const shown = last?.status === "in_progress" ? last : (bestAttempt(row) ?? last);
  const canReassign = canReassignRow(a, row);

  // Статусы заданий: из показанной попытки или пустые ячейки по числу заданий варианта.
  const totalTasks = shown?.total ?? tasksCountFor(a, row);
  const statuses: TaskDotStatus[] =
    shown?.task_statuses && shown.task_statuses.length > 0
      ? shown.task_statuses
      : Array.from({ length: totalTasks }, () => "empty");

  const cardTone =
    last?.status === "in_progress"
      ? "border-brand/45 bg-surface hover:border-brand"
      : row.attempts.some((t) => t.status === "submitted" && !t.checked)
        ? "border-sun/60 bg-sun/5 hover:border-sun"
        : bestAttempt(row) && (bestAttempt(row)?.grade ?? 0) >= 4
          ? "border-ok/30 bg-ok/5 hover:border-ok/60"
          : "border-line bg-surface hover:border-fg-soft/40";

  async function finishAttempt() {
    if (!last || last.status !== "in_progress") return;
    if (!window.confirm(`Завершить работу ученика ${row.full_name}? Сохранённые ответы уйдут на проверку, продолжить он не сможет.`)) return;
    setFinishing(true);
    try {
      await assessment.finishAttempt(last.id);
      onChanged();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setFinishing(false);
    }
  }

  return (
    <div
      role="button"
      aria-label={`Работа · ${row.full_name}`}
      tabIndex={0}
      onClick={() => onOpen(0)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen(0);
        }
      }}
      className={`group flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${last?.hand_up && last.status==="in_progress" ? "border-sun bg-sun/10" : cardTone}`}
    >
      <div className="flex h-6 min-w-0 items-center gap-1.5">
        <Avatar userId={row.student_id} url={portrait} name={row.full_name} size={17} />
        <span title={row.full_name} className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-5 group-hover:text-brand-text">
          {row.full_name}
        </span>
        <details className="relative shrink-0" onClick={e=>e.stopPropagation()}
          onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}
          onKeyDown={e=>{if(e.key==="Escape")e.currentTarget.open=false}}>
          <summary className="grid size-6 list-none place-items-center rounded-md text-fg-soft hover:bg-muted [&::-webkit-details-marker]:hidden"
            aria-label={`Действия · ${row.full_name}`}><Ellipsis size={16}/></summary>
          <div className="absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-line bg-surface p-1 text-xs shadow-lg [&>button]:flex [&>button]:h-8 [&>button]:w-full [&>button]:items-center [&>button]:gap-2 [&>button]:rounded-md [&>button]:px-2 [&>button:hover]:bg-muted"
            onClick={e=>{const menu=e.currentTarget.closest("details");if(menu) menu.open=false}}>
            {last?.status==="in_progress" && <button disabled={finishing} onClick={()=>void finishAttempt()}><Square size={13}/>Завершить работу</button>}
            {canReassign && <button onClick={onReassign}><RotateCcw size={13}/>Переназначить</button>}
            <button onClick={onRemove} className="text-danger"><Trash2 size={13}/>Убрать у ученика</button>
          </div>
        </details>
      </div>
      {(a.variants || a.proctoring) && <div className="flex h-5 items-center justify-between gap-1 text-[11px] font-medium leading-none text-fg-soft">
        {a.variants && !row.attempts.length ? (
          <select value={row.variant ?? 1} onClick={e=>e.stopPropagation()}
            onChange={async e=>{
              try{await assessment.setVariant(a.id,row.student_id,Number(e.target.value));onChanged()}
              catch(err){onError(errorText(err))}
            }}
            className="h-5 w-24 rounded-md border border-line bg-surface pl-1.5 text-[11px]!"
            aria-label={`Вариант ученика ${row.full_name}`}>
            {a.variants.map(v=><option key={v.number} value={v.number}>Вариант {v.number}</option>)}
          </select>
        ) : <span className="flex h-5 items-center">{a.variants ? `Вариант ${row.variant}` : "Прокторинг"}</span>}
        {a.proctoring && <ProctorAlertsIcon attemptId={shown?.id} studentId={row.student_id} count={row.proctor_alerts} />}
      </div>}
      <Badges student={row.student_id} />
      {/* Экран прокторинга прямо в карточке (если включён чекбокс «Показывать экраны») */}
      {a.proctoring && <ProctorScreenSlot studentId={row.student_id} name={row.full_name} status={last?.status} />}

      {/* Индикаторы заданий */}
      <div className="relative flex flex-wrap gap-1 pr-7">
        <span className="absolute right-0 top-1/2 grid size-6 -translate-y-1/2 place-items-center">
        {last?.hand_up && last.status==="in_progress" && <button title="Опустить руку" aria-label={`Опустить руку · ${row.full_name}`}
          className="absolute right-0 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md bg-sun/30 hover:bg-sun/50"
          onClick={e=>{e.stopPropagation();assessment.hand(last.id,false).then(onChanged).catch(err=>onError(errorText(err)));}}><Hand size={15}/></button>}
        </span>
        {statuses.map((dot, idx) => (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(idx);
            }}
            aria-current={shown?.viewing_index === idx ? "step" : undefined}
            title={`№${idx + 1} — ${DOT_LABELS[dot]}${shown?.viewing_index === idx ? " · сейчас здесь" : ""}`}
            aria-label={`Задание ${idx + 1}: ${DOT_LABELS[dot]}`}
            className={`h-3 w-3 rounded-[3px] border transition-transform hover:scale-115 aria-[current=step]:outline-2 aria-[current=step]:outline-current-task ${DOT_STYLES[dot]}`}
          />
        ))}
      </div>

      <div className="mt-auto flex h-5 items-center gap-1.5 text-[11px] leading-none tabular-nums">
        <span className={`truncate font-medium ${st.tone==="ok"?"text-ok":st.tone==="warn"?"text-danger":st.tone==="brand"?"text-brand-text":"text-fg-soft"}`}>{st.text}</span>
        {row.attempts.length>1 && <span className="text-fg-soft">×{row.attempts.length}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-2 text-fg-soft">
          {last?.status==="in_progress" && <>
            <span>{last.answered}/{last.total}</span>
            {!a.paused_at && (last.ends_at || last.current_ends_at) && (
              <RowTimer until={(last.current_ends_at ?? last.ends_at)!} offset={offset} perTask={!!last.current_ends_at} inline />
            )}
          </>}
          {shown?.status==="submitted" && shown.score!=null && <span>{shown.score}/{shown.max_score} б.</span>}
          {shown?.checked && !!shown.grade && <span title="Оценка" className={`grid size-5 place-items-center rounded-md text-xs font-semibold ${shown.grade>=4?"bg-ok/10 text-ok":shown.grade===3?"bg-muted text-fg":"bg-danger/10 text-danger"}`}>{shown.grade}</span>}
        </div>
      </div>
    </div>
  );
}

/** Модальное окно добавления отдельных привязанных учеников в уже назначенную работу (решение №89). */
function AddStudentsModal({
  a,
  onClose,
  onAdded,
}: {
  a: Assignment;
  onClose: () => void;
  onAdded: () => void;
}) {
  const list = useLoad(() => classroom.students(), []);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Record<string, number | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const existing = useMemo(() => new Set(a.students.map((s) => s.student_id)), [a.students]);
  const available = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list.data ?? [])
      .filter((s) => s.status === "active" && !existing.has(s.student_id))
      .filter((s) => !q || s.full_name.toLowerCase().includes(q) || (s.login?.toLowerCase().includes(q) ?? false))
      .sort((x, y) => x.full_name.localeCompare(y.full_name, "ru"));
  }, [list.data, existing, query]);

  const pickedIds = Object.keys(selected);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = { ...prev };
      if (id in next) delete next[id];
      else next[id] = null;
      return next;
    });
  }

  async function submit() {
    if (!pickedIds.length) return;
    setBusy(true);
    setError(undefined);
    const variants: Record<string, number> = {};
    for (const [sid, v] of Object.entries(selected)) {
      if (v) variants[sid] = v;
    }
    try {
      await assessment.addStudents(a.id, {
        student_ids: pickedIds,
        ...(Object.keys(variants).length ? { variants } : {}),
      });
      onAdded();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Добавить учеников в тест">
      <div className="space-y-3">
        {error && <Alert>{error}</Alert>}
        {list.error && <Alert>{list.error}</Alert>}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск по фамилии, имени или логину…"
          aria-label="Поиск учеников"
          className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
        {!list.data ? (
          <div className="grid place-items-center py-6">
            <Spinner />
          </div>
        ) : available.length === 0 ? (
          <p className="py-6 text-center text-sm text-fg-soft">
            {query.trim() ? "Никого не найдено." : "Все ваши ученики уже добавлены в этот тест."}
          </p>
        ) : (
          <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line">
            {available.map((s) => {
              const checked = s.student_id in selected;
              return (
                <li key={s.student_id} className="flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(s.student_id)}
                      className="h-4 w-4 accent-brand"
                    />
                    <span className="truncate">{s.full_name}</span>
                  </label>
                  {a.variants && checked && (
                    <select
                      value={selected[s.student_id] ?? ""}
                      onChange={(e) =>
                        setSelected((prev) => ({
                          ...prev,
                          [s.student_id]: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                      aria-label={`Вариант для ${s.full_name}`}
                      className="h-7 rounded-lg border border-line bg-surface px-2 text-xs"
                    >
                      <option value="">Вариант: авто</option>
                      {a.variants.map((v) => (
                        <option key={v.number} value={v.number}>
                          Вариант {v.number}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-xs text-fg-soft">
            {pickedIds.length > 0 ? `Выбрано: ${pickedIds.length}` : "Выберите одного или нескольких учеников"}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="h-9" onClick={onClose}>
              Отмена
            </Button>
            <Button type="button" className="h-9" loading={busy} disabled={!pickedIds.length} onClick={() => void submit()}>
              Добавить
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Модальное окно переназначения теста ученику. */
function ReassignModal({
  a,
  row,
  onClose,
  onDone,
  onError,
}: {
  a: Assignment;
  row: StudentRowData;
  onClose: () => void;
  onDone: () => void;
  onError: (e: string) => void;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("20:00");
  const [busy, setBusy] = useState(false);

  return (
    <Modal open onClose={onClose} title="Переназначить тест">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await assessment.reassign(a.id, row.student_id, date ? fromInputs(date, time).toISOString() : null);
            onDone();
          } catch (err) {
            onError(errorText(err));
            setBusy(false);
          }
        }}
      >
        <p className="text-sm text-fg-soft">
          <b className="text-fg">{row.full_name}</b>:{" "}
          {a.max_attempts === null ? "снова сможет проходить тест;" : "получит ещё одну попытку;"} прошлые попытки сохранятся.
          {a.deadline && " Если общий срок прошёл — задайте новый."}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Новый срок" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Field label="Время" type="time" value={time} disabled={!date} onChange={(e) => setTime(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" loading={busy}>
            Переназначить
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Обратный отсчёт в строке/карточке ученика: сколько осталось на тест (или на текущее задание). */
function RowTimer({ until, offset, perTask, inline = false }: { until: string; offset: number; perTask: boolean; inline?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((new Date(until).getTime() - (now + offset)) / 1000));
  const text = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <span
      className={`${inline ? "" : "mt-1 block"} font-mono text-xs tabular-nums ${left < 60 ? "text-danger" : "text-fg-soft"}`}
      title={perTask ? "Осталось на задание" : "Осталось времени"}
    >
      ⏱ {text}
      {perTask && !inline && " на задание"}
    </span>
  );
}

/** Короткий статус для карточки/таблицы: оценка и баллы — отдельно. */
function rowStatus(a: Assignment, row: StudentRowData): { text: string; tone: "ok" | "warn" | "neutral" | "brand" } {
  const last = lastAttempt(row);
  if (last?.status === "in_progress") return { text: "Решает", tone: "brand" };
  if (row.attempts.some((t) => t.status === "submitted" && !t.checked)) return { text: "Ждёт проверки", tone: "warn" };
  if (bestAttempt(row)) return { text: "Проверено", tone: "ok" };
  if (a.not_open_yet) return { text: "Ещё не открыт", tone: "neutral" };
  if (a.closed || a.overdue) return { text: "Не сдал", tone: "warn" };
  return { text: "Не начал", tone: "neutral" };
}

function StudentTableRow({
  a,
  row,
  onOpen,
  onReassign,
  onRemove,
  onChanged,
  onError,
}: {
  a: Assignment;
  row: StudentRowData;
  onOpen: () => void;
  onReassign: () => void;
  onRemove: () => void;
  onChanged: () => void;
  onError: (e: string) => void;
}) {
  const st = rowStatus(a, row);
  const [offset] = useState(() => (a.server_time ? new Date(a.server_time).getTime() - Date.now() : 0));
  const last = lastAttempt(row);
  const shown = bestAttempt(row) ?? last;
  const canReassign = canReassignRow(a, row);
  const cell = "px-3 py-2.5 align-middle";

  return (
    <tr onClick={onOpen} className="cursor-pointer border-b border-line/70 last:border-0 hover:bg-muted/40">
      <td className="px-4 py-2.5 align-middle">
        <span className="font-medium whitespace-nowrap text-fg hover:text-brand-text">{row.full_name}</span>
        <Badges student={row.student_id} />
        {a.proctoring && row.proctor_alerts > 0 && (
          <span className="mt-0.5 block">
            <Badge tone="warn">нарушений: {row.proctor_alerts}</Badge>
          </span>
        )}
      </td>
      {a.variants && (
        <td className={`${cell} text-center`} onClick={(e) => e.stopPropagation()}>
          {row.attempts.length ? (
            <span className="font-medium tabular-nums" title="Ученик уже начал — вариант не поменять">
              {row.variant}
            </span>
          ) : (
            <select
              value={row.variant ?? 1}
              onChange={async (e) => {
                try {
                  await assessment.setVariant(a.id, row.student_id, Number(e.target.value));
                  onChanged();
                } catch (err) {
                  onError(errorText(err));
                }
              }}
              className="h-8 rounded-lg border border-line bg-surface px-1.5 text-sm"
              aria-label={`Вариант ученика ${row.full_name}`}
            >
              {a.variants.map((v) => (
                <option key={v.number} value={v.number}>
                  {v.number}
                </option>
              ))}
            </select>
          )}
        </td>
      )}
      <td className={cell}>
        <Badge tone={st.tone}>{st.text}</Badge>
        {last?.status === "in_progress" && (
          <span className="mt-1 flex items-center gap-2 text-xs whitespace-nowrap text-fg-soft">
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full bg-brand" style={{ width: `${(last.answered / Math.max(1, last.total)) * 100}%` }} />
            </span>
            {last.answered} из {last.total}
          </span>
        )}
        {!a.paused_at && last?.status === "in_progress" && (last.ends_at || last.current_ends_at) && (
          <RowTimer until={(last.current_ends_at ?? last.ends_at)!} offset={offset} perTask={!!last.current_ends_at} />
        )}
      </td>
      <td className={`${cell} text-center whitespace-nowrap tabular-nums`}>
        {shown?.status === "submitted" && shown.score != null ? `${shown.score} из ${shown.max_score}` : "—"}
      </td>
      {!a.is_module && <td className={`${cell} text-center`}>
        {shown?.checked && shown.grade ? (
          <span className={`text-base font-semibold ${(shown.grade ?? 0) >= 4 ? "text-ok" : (shown.grade ?? 0) === 3 ? "" : "text-danger"}`}>
            {shown.grade}
          </span>
        ) : (
          "—"
        )}
      </td>}
      <td className={`${cell} whitespace-nowrap text-fg-soft`}>
        {shown?.submitted_at ? fmtDateTime(shown.submitted_at) : "—"}
        {!a.is_module && shown?.auto_submitted && <span className="block text-xs">время вышло</span>}
        {shown?.finished_by_teacher && <span className="block text-xs">завершили вы</span>}
      </td>
      <td className={`${cell} text-right whitespace-nowrap`} onClick={(e) => e.stopPropagation()}>
        <div className="inline-flex items-center gap-1">
          {last?.status === "in_progress" && (
            <FinishButton
              attemptId={last.id}
              name={row.full_name}
              onDone={onChanged}
              onError={onError}
              className="mr-1 text-xs text-danger hover:underline"
            />
          )}
          {canReassign && (
            <button
              type="button"
              onClick={onReassign}
              title="Переназначить"
              aria-label={`Переназначить тест ученику ${row.full_name}`}
              className="grid h-7 w-7 place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
            >
              <RotateCcw size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            title="Убрать тест у ученика"
            aria-label={`Убрать тест у ученика ${row.full_name}`}
            className="grid h-7 w-7 place-items-center rounded-lg text-fg-soft hover:bg-danger/10 hover:text-danger"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </td>
    </tr>
  );
}

function StudentPanel({ a }: { a: Assignment }) {
  const router = useRouter();
  const row = a.students[0];
  const last = lastAttempt(row);
  const st = studentStatus(a, row);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [aiConsent, setAiConsent] = useState<string | null>(null);
  const [consenting, setConsenting] = useState(false);
  const limit = fmtLimit(a.settings);

  async function go(consent = false) {
    if (a.proctoring && !consent) {
      setAiConsent(null);
      setConsenting(true);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const attempt = await assessment.start(a.id, consent, aiConsent);
      router.push(`/dashboard/attempts/${attempt.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {a.paused_at && <p className="rounded-xl bg-muted p-4 font-semibold">Внимание на доску. Работа приостановлена.</p>}
      {a.description && (
        <div className="tm-card rounded-2xl border border-line bg-surface p-5">
          <Markdown text={a.description} />
        </div>
      )}
      <div className="tm-card space-y-3 rounded-2xl border border-line bg-surface p-5">
        <p>
          Статус: <Badge tone={st.tone}>{st.text}</Badge>
        </p>
        {a.is_module ? (
          <p className="text-sm text-fg-soft">{a.closed ? "Урок завершён" : "Ответы сохраняются автоматически. Урок завершит педагог."}</p>
        ) : (
        <ul className="list-inside list-disc text-sm text-fg-soft">
          {limit && (
            <li>
              Ограничение времени: {limit}.{" "}
              {a.settings.time_mode === "per_task" ? "Задания открываются по одному, вернуться к пройденному нельзя." : "Таймер запустится, когда вы начнёте."}
            </li>
          )}
          <li>Ответы сохраняются сами; проверка — после того как вы сдадите работу.</li>
          {a.proctoring && <li>Тест с прокторингом: педагог видит ваш экран, пока вы решаете.</li>}
          {a.not_open_yet && a.opens_at && <li>Тест откроется {fmtDateTime(a.opens_at)}.</li>}
          <li>
            {a.max_attempts === 1
              ? "Сдать можно один раз."
              : `${a.max_attempts === null ? "Проходить можно сколько угодно раз" : `Можно пройти до ${a.max_attempts} раз`} — засчитывается лучшая попытка.`}
            {a.attempts_left !== null && a.max_attempts !== 1 && row?.attempts.length ? ` Осталось попыток: ${a.attempts_left}.` : ""}
            {a.deadline && " Когда срок выйдет, незавершённая работа сдастся автоматически с тем, что вы успели ответить."}
          </li>
        </ul>)}
        {a.can_start && <p className="text-xs text-fg-soft">Для вашей аналитики и отчёта педагога сохраняются время на заданиях, переходы и изменения ответов.</p>}
        {a.ai_proctoring_required && last?.status !== "in_progress" && <p className="text-[13px] font-medium">Для старта требуется согласие на ИИ-прокторинг.</p>}
        {last?.status === "in_progress" ? (
          <Button onClick={() => router.push(`/dashboard/attempts/${last.id}`)}>Продолжить</Button>
        ) : (
          a.can_start && (
            <Button onClick={() => go()} loading={busy}>
              {row?.attempts.length ? "Пройти ещё раз" : "Начать"}
            </Button>
          )
        )}
      </div>
      <Modal compact open={consenting} onClose={() => setConsenting(false)} title="Начать тест с прокторингом">
        <div className="space-y-2.5 text-[13px] leading-5">
          <p>Покажите <b>весь экран</b> до сдачи. Педагог видит экран и смену вкладок. Запись хранится до 14 дней.</p>
          <p className="text-xs text-fg-soft">Педагог может включить камеру с индикатором. Лицо не анализируется.</p>
          {consenting && a.ai_proctoring && <AiConsentPanel required={a.ai_proctoring_required} onConsent={setAiConsent} />}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              loading={busy}
              disabled={a.ai_proctoring_required && !aiConsent}
              onClick={() => {
                setConsenting(false);
                void go(true);
              }}
            >
              {a.ai_proctoring && (aiConsent || a.ai_proctoring_required) ? "Начать с ИИ-прокторингом*" : "Согласен, начать с прокторингом"}
            </Button>
            <Button variant="secondary" onClick={() => setConsenting(false)}>
              Отмена
            </Button>
          </div>
        </div>
      </Modal>
      {row && row.attempts.some((t) => t.status === "submitted") && (
        <div className="tm-card rounded-2xl border border-line bg-surface">
          <h2 className="border-b border-line px-5 py-3 font-medium">Мои попытки</h2>
          <ul className="divide-y divide-line">
            {row.attempts
              .filter((t) => t.status === "submitted")
              .map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <span className="font-medium">Попытка {t.number}</span>
                  <span className="text-fg-soft">сдана {fmtDateTime(t.submitted_at!)}</span>
                  {a.is_module ? <Badge>Решено {t.correct ?? 0} из {t.total}</Badge> : t.checked ? (
                    <Badge tone={(t.grade ?? 0) >= 4 ? "ok" : "warn"}>
                      {t.score} из {t.max_score} · оценка {t.grade}
                    </Badge>
                  ) : (
                    <Badge>проверяется</Badge>
                  )}
                  <Link href={`/dashboard/attempts/${t.id}`} className="ml-auto text-brand-text hover:underline">
                    Посмотреть
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}
