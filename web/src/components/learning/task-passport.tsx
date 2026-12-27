"use client";
import Link from "next/link";
import { Clock3, Paperclip, BookOpenCheck, ListChecks, UsersRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { TaskFull, TaskPassport } from "@/lib/api";
import { TASK_TYPE_LABELS, DIFFICULTY_LABELS } from "@/lib/format";
import { route } from "./passport-data";
import guide from "./practice-guide.json";

const sources: Record<string, string> = {
  author: "Редакция",
  rules: "Правила",
  model: "ИИ и правила",
  catalog: "Каталог",
};
const bases: Record<string, { name: string; probe: string }> = guide.skills;
const numbers: Record<string, { base: string[]; error: string; transfer: string; minutes: number }> =
  guide.numbers;

function check(t: TaskFull) {
  if (t.type === "long") return t.file_mode === "required" ? "Файл для проверки" : "Проверка учителем";
  if (t.type === "code") return "Тестов программы · " + (t.tests?.length ?? 0);
  if (t.type === "robot") return "Полей Робота · " + (t.robot_config?.fields?.length ?? 0);
  return "Автопроверка";
}

export function visibleTags(t: TaskFull) {
  return t.tags.filter((x) => !x.startsWith("шаблон:") && !x.startsWith("навык:")).join(", ");
}

export function families(t: TaskFull) {
  return t.tags.filter((x) => x.startsWith("шаблон:") && x.slice(7).trim()).map((x) => x.slice(7));
}

export function TaskPassports({
  task,
  expanded = false,
  bank = false,
  item,
  back,
}: {
  task: TaskFull;
  expanded?: boolean;
  bank?: boolean;
  item?: string;
  back?: string;
}) {
  const { activeRole } = useAuth();
  const labels = [...(task.passports ?? [])].sort(
    (a, b) => Number(b.item_id === item) - Number(a.item_id === item),
  );
  return labels.map((p) => (
    <Passport
      expanded={expanded}
      bank={bank}
      back={back}
      key={p.item_id}
      p={p}
      task={task}
      teacher={activeRole === "teacher"}
    />
  ));
}

function Passport({
  p,
  task,
  teacher,
  expanded,
  bank,
  back,
}: {
  expanded: boolean;
  bank: boolean;
  back?: string;
  p: TaskPassport;
  task: TaskFull;
  teacher: boolean;
}) {
  const method = route({ ...p, id: p.exam_id }, p.number);
  const advice = method && numbers[p.kind[0] + p.number];
  const label = (p.kind === "ege" ? "ЕГЭ" : "ОГЭ") + " №" + p.number;
  const topic = task.exam_items.find((i) => i.id === p.item_id)?.title;
  function filter(name?: "family" | "skill", value?: string) {
    const params = new URLSearchParams(back);
    params.delete("page");
    params.delete("at");
    if (params.get("item") !== p.item_id || !name) {
      params.delete("family");
      params.delete("skill");
    }
    params.set("exam", p.exam_id);
    params.set("item", p.item_id);
    if (task.status !== "published") params.set("scope", "mine");
    if (name && value) params.set(name, value);
    return "/dashboard/exam-bank?" + params;
  }
  const subtypes = families(task);
  const answer = task.answer_layout
    ? {
        pair: "Пара чисел",
        pairs: "Таблица из двух столбцов",
        column: "Столбец чисел",
        files: "Две пары чисел",
      }[task.answer_layout]
    : TASK_TYPE_LABELS[task.type];
  return (
    <section
      aria-label={"Сведения о задании " + label}
      className="space-y-2.5 rounded-xl border border-line bg-surface p-3 text-xs leading-relaxed [overflow-wrap:anywhere]"
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            className="rounded-md bg-brand/10 px-1.5 py-0.5 font-semibold text-brand-text hover:underline"
            href={filter()}
          >
            {label}
          </Link>
          <span className="mr-auto text-fg-soft">{p.subject_name}</span>
          {advice && (
            <span
              className="inline-flex items-center gap-1 font-medium tabular-nums"
              title="Ориентир по номеру, без ограничения времени"
            >
              <Clock3 size={13} />≈ {advice.minutes} мин
            </span>
          )}
        </div>
        <h3 className="font-semibold text-sm leading-snug">{topic}</h3>
        {subtypes.map((f) => (
          <Link
            className="block text-brand-text first-letter:uppercase hover:underline"
            href={filter("family", f)}
            key={f}
          >
            {f}
          </Link>
        ))}
      </header>
      {bank && (
        <dl className="space-y-1 rounded-lg bg-muted/60 px-2.5 py-2">
          {[
            ["Сложность", DIFFICULTY_LABELS[task.difficulty]],
            ["Ответ", answer],
            ["Проверка", check(task)],
          ].map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-2">
              <dt className="text-fg-soft">{label}</dt>
              <dd className="font-medium text-right first-letter:uppercase">{value}</dd>
            </div>
          ))}
          {!!p.files && (
            <div className="flex justify-between">
              <dt className="inline-flex items-center gap-1 text-fg-soft">
                <Paperclip size={12} />
                Вложений
              </dt>
              <dd>{p.files}</dd>
            </div>
          )}
        </dl>
      )}
      {!!p.skills.length && (
        <div>
          <h4 className="mb-1.5 flex items-center gap-1.5 font-semibold">
            <ListChecks className="text-brand-text" size={14} />
            Что проверяет задача
          </h4>
          <div className="flex flex-wrap gap-1">
            {p.skills.map((x) => (
              <Link
                className="rounded-md bg-brand/10 px-1.5 py-0.5 font-medium text-brand-text hover:underline"
                href={filter("skill", x)}
                key={x}
              >
                {x}
              </Link>
            ))}
          </div>
        </div>
      )}
      {method && (
        <div className="space-y-1.5 border-t border-line pt-2">
          <h4 className="flex items-center gap-1.5 font-semibold">
            <BookOpenCheck className="text-brand-text" size={14} />
            Как решать задания №{p.number}
          </h4>
          <p>{method[0]}</p>
          <p>
            <span className="text-fg-soft">Инструменты · </span>
            {method[1]}
          </p>
          {advice && (
            <>
              <p>
                <span className="text-fg-soft">Типичная ошибка · </span>
                {advice.error}
              </p>
              <details open={expanded}>
                <summary className="cursor-pointer font-medium text-brand-text">
                  Как проверить понимание
                </summary>
                <div className="mt-1.5 space-y-1.5 rounded-lg bg-muted/60 p-2.5">
                  {advice.base.map(
                    (id) =>
                      bases[id] && (
                        <p key={id}>
                          <b>{bases[id].name}</b> · {bases[id].probe}
                        </p>
                      ),
                  )}
                  <p>
                    <b>Для закрепления</b> · {advice.transfer}
                  </p>
                </div>
              </details>
            </>
          )}
        </div>
      )}
      {teacher && (
        <div className="space-y-1 border-t border-line pt-2">
          <h4 className="flex items-center gap-1.5 font-semibold">
            <UsersRound className="text-brand-text" size={14} />
            Решения учеников
          </h4>
          <p
            className="text-fg-soft"
            title="Последний оценённый ответ ученика в ваших проверенных работах. Средняя доля баллов доступна от пяти учеников."
          >
            {p.students === 0
              ? "В ваших работах ещё нет оценённых ответов"
              : "Учеников · " +
                p.students +
                (p.percent === null ? " · среднее от 5 учеников" : " · средний результат " + p.percent + "%")}
          </p>
        </div>
      )}
      {(bank || !teacher) && (
        <footer className="text-[11px] text-fg-soft">
          {bank && <div>Автор · {task.author_name}</div>}
          {!teacher && <>Источник · {sources[p.source] ?? "Каталог"}</>}
        </footer>
      )}
    </section>
  );
}
