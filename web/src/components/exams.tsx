"use client";

import { Select } from "@/components/ui";
import { assessment, type Exam, type ExamLabel } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

export const EXAM_KIND_LABELS = { ege: "ЕГЭ", oge: "ОГЭ" } as const;

/** id задания → подпись «ЕГЭ №8» и название. */
export function examIndex(exams: Exam[]): Map<string, ExamLabel & { exam: Exam }> {
  const map = new Map<string, ExamLabel & { exam: Exam }>();
  for (const e of exams)
    for (const i of e.items) map.set(i.id, { id: i.id, label: `${EXAM_KIND_LABELS[e.kind]} №${i.number}`, title: i.title, exam: e });
  return map;
}

/** Чипы заданий экзамена у задачи или занятия. */
export function ExamChips({ labels }: { labels: ExamLabel[] }) {
  if (!labels.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {labels.map((l) => (
        <span key={l.id} title={l.title} className="rounded-md bg-tutor/10 px-1.5 py-0.5 text-xs font-medium text-tutor">
          {l.label}
        </span>
      ))}
    </span>
  );
}

/** Выпадающий список заданий: экзамены — группами. Для фильтров и выбора. */
export function ExamItemSelect({
  exams,
  value,
  onChange,
  label,
  empty,
  exclude = [],
}: {
  exams: Exam[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  empty: string;
  exclude?: string[];
}) {
  return (
    <Select label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {exams.map((e) => (
        <optgroup key={e.id} label={e.title}>
          {e.items
            .filter((i) => !exclude.includes(i.id))
            .map((i) => (
              <option key={i.id} value={i.id}>
                №{i.number}. {i.title}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  );
}

/** Привязка к заданиям ЕГЭ/ОГЭ: выбранные — чипами с удалением, новое — из списка. */
export function ExamItemsPicker({ exams, value, onChange }: { exams: Exam[]; value: string[]; onChange: (ids: string[]) => void }) {
  const index = examIndex(exams);
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((id) => {
            const l = index.get(id);
            return (
              <li key={id} className="inline-flex items-center gap-1.5 rounded-lg border border-tutor/30 bg-tutor/10 py-1 pr-1 pl-2 text-sm">
                <span className="font-medium text-tutor">{l?.label ?? "Задание"}</span>
                <span className="max-w-56 truncate text-fg-soft">{l?.title}</span>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((x) => x !== id))}
                  className="px-1 text-fg-soft hover:text-danger"
                  aria-label={`Убрать ${l?.label ?? "задание"}`}
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {value.length < 10 && (
        <ExamItemSelect
          exams={exams}
          value=""
          exclude={value}
          onChange={(id) => id && onChange([...value, id])}
          label="Задания ЕГЭ/ОГЭ"
          empty={value.length ? "+ добавить ещё задание" : "Не относится — или выберите задание"}
        />
      )}
    </div>
  );
}

/** Подписи заданий по их id (для занятий — расписание хранит только id). */
export function ExamItemsByIds({ ids }: { ids: string[] }) {
  const exams = useLoad(async () => (ids.length ? assessment.exams() : []), [ids.length]);
  if (!ids.length || !exams.data) return null;
  const index = examIndex(exams.data);
  const labels = ids.flatMap((id) => (index.has(id) ? [index.get(id)!] : []));
  return (
    <ul className="space-y-0.5">
      {labels.map((l) => (
        <li key={l.id}>
          <span className="font-medium text-tutor">{l.label}</span> {l.title}
        </li>
      ))}
    </ul>
  );
}

/** Выбор заданий ЕГЭ/ОГЭ в форме (сам загружает каталог). */
export function ExamItemsField({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const exams = useLoad(() => assessment.exams(), []);
  if (!exams.data?.length) return null;
  return <ExamItemsPicker exams={exams.data} value={value} onChange={onChange} />;
}
