"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Alert, Button, Modal, Select } from "@/components/ui";
import { academic, type AttendanceStatus, type Grade, type GradeType, type Journal, type PeriodGrade } from "@/lib/api";
import { fmtDate, fmtTime } from "@/lib/dates";
import { ATTENDANCE_LABELS, fmtAverage, gradeTone } from "@/lib/format";
import { errorText } from "@/lib/hooks";

const MARK_VALUES = [5, 4, 3, 2];

export function CellModal({
  journal,
  cell,
  gradeTypes,
  onClose,
  onChanged,
}: {
  journal: Journal;
  cell: { lessonId: string; studentId: string; gradeTypeId?: string } | null;
  gradeTypes: GradeType[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const lesson = cell ? journal.lessons.find((l) => l.id === cell.lessonId) : null;
  const student = cell ? journal.students.find((s) => s.id === cell.studentId) : null;
  const currentMark = cell
    ? journal.attendance.find((a) => a.lesson_id === cell.lessonId && a.student_id === cell.studentId)?.status ?? null
    : null;
  const existing = cell
    ? journal.grades.filter((g) => g.lesson_id === cell.lessonId && g.student_id === cell.studentId)
    : [];

  return (
    <Modal open={!!(lesson && student)} onClose={onClose} title={student?.full_name ?? ""}>
      {lesson && student && (
        <CellBody
          key={`${lesson.id}:${student.id}:${cell?.gradeTypeId ?? ""}:${existing.map((g) => g.id + g.value).join(",")}`}
          lesson={lesson}
          studentId={student.id}
          defaultGradeTypeId={cell?.gradeTypeId}
          currentMark={currentMark}
          existing={existing}
          gradeTypes={gradeTypes}
          onClose={onClose}
          onChanged={onChanged}
        />
      )}
    </Modal>
  );
}

function CellBody({
  lesson,
  studentId,
  defaultGradeTypeId,
  currentMark,
  existing,
  gradeTypes,
  onClose,
  onChanged,
}: {
  lesson: Journal["lessons"][number];
  studentId: string;
  defaultGradeTypeId?: string;
  currentMark: AttendanceStatus | null;
  existing: Grade[];
  gradeTypes: GradeType[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [mark, setMark] = useState<AttendanceStatus | null>(currentMark);
  const [value, setValue] = useState<number>(5);
  const [typeId, setTypeId] = useState(defaultGradeTypeId || gradeTypes[0]?.id || "");
  const [comment, setComment] = useState("");
  const [editing, setEditing] = useState<Grade | null>(null);
  const [addingMore, setAddingMore] = useState(existing.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function setStatus(next: AttendanceStatus | null) {
    setBusy(true);
    setError(undefined);
    try {
      await academic.setAttendance(lesson.id, studentId, next);
      setMark(next);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitGrade(e: React.FormEvent) {
    e.preventDefault();
    const chosenType = typeId || gradeTypes[0]?.id;
    if (!chosenType) return;
    setBusy(true);
    setError(undefined);
    try {
      if (editing) {
        await academic.updateGrade(editing.id, { value, grade_type_id: chosenType, comment });
        setEditing(null);
      } else {
        await academic.addGrade(lesson.id, { student_id: studentId, value, grade_type_id: chosenType, comment });
      }
      setComment("");
      setAddingMore(false);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeGrade(id: string) {
    setBusy(true);
    setError(undefined);
    try {
      await academic.deleteGrade(id);
      if (editing?.id === id) setEditing(null);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const readOnly = !lesson.own;

  return (
    <div className="space-y-4">
      <div className="text-xs text-fg-soft">
        {fmtDate(lesson.starts_at, { weekday: "short", day: "numeric", month: "long" })}, {fmtTime(lesson.starts_at)}
        {lesson.topic && <> · {lesson.topic}</>}
        {readOnly && <> · занятие коллеги ({lesson.teacher_name})</>}
      </div>

      {error && <Alert>{error}</Alert>}

      {/* Посещаемость */}
      <div className="space-y-2 border-b border-line pb-4">
        <p className="text-xs font-medium text-fg-soft uppercase">Посещаемость</p>
        <div className="flex flex-wrap gap-1.5">
          {(["present", "absent", "late", "sick"] as AttendanceStatus[]).map((st) => {
            const active = mark === st;
            const tone =
              st === "absent"
                ? active
                  ? "border-danger bg-danger text-on-danger"
                  : "border-line hover:bg-danger/10"
                : st === "sick"
                  ? active
                    ? "border-sky bg-sky/20 text-fg font-semibold"
                    : "border-line hover:bg-muted"
                  : st === "late"
                    ? active
                      ? "border-sun bg-sun/25 text-fg font-semibold"
                      : "border-line hover:bg-muted"
                    : active
                      ? "border-brand bg-brand text-on-brand"
                      : "border-line hover:bg-muted";
            return (
              <button
                key={st}
                type="button"
                disabled={busy || readOnly}
                onClick={() => void setStatus(active ? null : st)}
                className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${tone}`}
              >
                {ATTENDANCE_LABELS[st].short} — {ATTENDANCE_LABELS[st].full}
              </button>
            );
          })}
        </div>
      </div>

      {/* Существующие оценки */}
      {existing.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-fg-soft uppercase">Выставленные отметки ({existing.length})</p>
            {!readOnly && !addingMore && !editing && (
              <button
                type="button"
                onClick={() => {
                  setValue(5);
                  setComment("");
                  setAddingMore(true);
                }}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-brand-text hover:underline"
              >
                <Plus size={13} /> Ещё отметка
              </button>
            )}
          </div>
          <ul className="space-y-2">
            {existing.map((g, idx) => (
              <li
                key={g.id}
                className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 ${
                  editing?.id === g.id ? "border-brand bg-brand/5" : "border-line bg-muted/40"
                }`}
              >
                <span className={`text-xl leading-none font-bold tabular-nums ${gradeTone(g.value)}`}>
                  {g.value}
                  {(g.weight ?? 1) > 1 && <sub className="ml-0.5 text-[10px] font-semibold text-fg-soft">{g.weight}</sub>}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium">
                    Отметка №{idx + 1} · {g.grade_type}
                  </p>
                  {g.comment && <p className="mt-0.5 text-xs text-fg-soft">{g.comment}</p>}
                  {!g.own && g.teacher_name && <p className="mt-0.5 text-[11px] text-fg-soft">Поставил(а): {g.teacher_name}</p>}
                </div>
                {g.can_edit && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditing(g);
                        setValue(g.value);
                        setTypeId(g.grade_type_id);
                        setComment(g.comment);
                        setAddingMore(true);
                      }}
                      className="cursor-pointer rounded-lg px-2 py-1 text-xs text-brand-text hover:bg-brand/10"
                    >
                      Изм.
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void removeGrade(g.id)}
                      title="Удалить отметку"
                      className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-fg-soft hover:bg-danger/10 hover:text-danger"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Форма выставления / редактирования оценки */}
      {!readOnly && (addingMore || editing) && (
        <form onSubmit={submitGrade} className="space-y-3 rounded-2xl border border-line bg-surface p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold">{editing ? "Изменить отметку" : `Отметка №${existing.length + 1}`}</p>
            {(editing || existing.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setAddingMore(false);
                }}
                className="cursor-pointer text-xs text-fg-soft hover:text-fg"
              >
                Скрыть
              </button>
            )}
          </div>

          <Select
            label="Форма контроля"
            value={typeId || gradeTypes[0]?.id || ""}
            onChange={(e) => setTypeId(e.target.value)}
          >
            {gradeTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.weight > 1 ? ` (вес ×${t.weight})` : ""}
              </option>
            ))}
          </Select>

          <div className="flex items-center gap-2">
            {MARK_VALUES.map((v) => {
              const active = value === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => setValue(v)}
                  className={`h-11 w-12 cursor-pointer rounded-xl border text-base font-semibold transition-colors ${
                    active
                      ? "border-brand bg-brand text-on-brand shadow-xs"
                      : "border-line bg-surface text-fg hover:bg-muted"
                  }`}
                >
                  {v}
                </button>
              );
            })}
          </div>

          <textarea
            rows={2}
            value={comment}
            maxLength={1000}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Комментарий к отметке (необязательно)…"
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />

          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Закрыть
            </Button>
            <Button type="submit" loading={busy}>
              Сохранить
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Модалка выставления итоговой оценки за период или за учебный год. */
export function PeriodGradeModal({
  open,
  groupId,
  subject,
  studentName,
  studentId,
  periodId,
  periodTitle,
  schoolYear,
  average,
  existing,
  onClose,
  onSaved,
}: {
  open: boolean;
  groupId: string;
  subject: string | null;
  studentName: string;
  studentId: string;
  periodId: string | null;
  periodTitle: string;
  schoolYear: string;
  average: number | null;
  existing?: PeriodGrade;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={`Итоговая оценка — ${studentName}`}>
      {open && (
        <PeriodGradeForm
          key={`${studentId}:${periodId ?? schoolYear}:${existing?.value ?? ""}`}
          groupId={groupId}
          subject={subject}
          studentId={studentId}
          periodId={periodId}
          periodTitle={periodTitle}
          schoolYear={schoolYear}
          average={average}
          existing={existing}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function PeriodGradeForm({
  groupId,
  subject,
  studentId,
  periodId,
  periodTitle,
  schoolYear,
  average,
  existing,
  onClose,
  onSaved,
}: {
  groupId: string;
  subject: string | null;
  studentId: string;
  periodId: string | null;
  periodTitle: string;
  schoolYear: string;
  average: number | null;
  existing?: PeriodGrade;
  onClose: () => void;
  onSaved: () => void;
}) {
  const recommended = average !== null ? Math.min(5, Math.max(2, Math.round(average))) : null;
  const [value, setValue] = useState<number | null>(existing?.value ?? recommended ?? 5);
  const [comment, setComment] = useState(existing?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(nextValue: number | null) {
    setBusy(true);
    setError(undefined);
    try {
      await academic.setPeriodGrade(groupId, {
        student_id: studentId,
        subject,
        period_id: periodId,
        school_year: schoolYear,
        value: nextValue,
        comment,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm">
        <span className="font-medium">{periodTitle}</span>
        <span className="text-fg-soft">
          Средний балл: <strong className="text-fg tabular-nums">{fmtAverage(average)}</strong>
          {recommended !== null && <> · рек. {recommended}</>}
        </span>
      </div>

      {error && <Alert>{error}</Alert>}

      <div className="flex items-center gap-2">
        {MARK_VALUES.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setValue(v)}
            className={`h-11 w-12 cursor-pointer rounded-xl border text-base font-semibold transition-colors ${
              value === v ? "border-brand bg-brand text-on-brand shadow-xs" : "border-line bg-surface hover:bg-muted"
            }`}
          >
            {v}
          </button>
        ))}
      </div>

      <textarea
        rows={2}
        value={comment}
        maxLength={1000}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Комментарий к итогу (необязательно)…"
        className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
      />

      <div className="flex items-center justify-between border-t border-line pt-3">
        {existing ? (
          <Button variant="ghost" onClick={() => void save(null)} disabled={busy} className="text-danger">
            Снять итог
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          <Button onClick={() => void save(value)} loading={busy} disabled={value === null}>
            Сохранить
          </Button>
        </div>
      </div>
    </div>
  );
}
