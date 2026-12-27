"use client";
import Link from "next/link";
import { Clock3, Paperclip, ScanLine } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { TaskFull, TaskPassport } from "@/lib/api";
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
  if (t.type === "long") return "Проверка учителем";
  if (t.type === "code") return "Тестов программы · " + (t.tests?.length ?? 0);
  if (t.type === "robot") return "Полей Робота · " + (t.robot_config?.fields?.length ?? 0);
  return "Автопроверка";
}

export function visibleTags(t: TaskFull) {
  return t.tags.filter((x) => !x.startsWith("шаблон:") && !x.startsWith("навык:")).join(", ");
}

export function TaskPassports({ task, expanded = false }: { task: TaskFull; expanded?: boolean }) {
  const { user } = useAuth();
  return task.passports?.map((p) => (
    <Passport
      expanded={expanded}
      key={p.item_id}
      p={p}
      task={task}
      teacher={!!user?.roles.includes("teacher")}
    />
  ));
}

function Passport({
  p,
  task,
  teacher,
  expanded,
}: {
  expanded: boolean;
  p: TaskPassport;
  task: TaskFull;
  teacher: boolean;
}) {
  const method = route({ ...p, id: p.exam_id }, p.number);
  const advice = method && numbers[p.kind[0] + p.number];
  const label = (p.kind === "ege" ? "ЕГЭ" : "ОГЭ") + " №" + p.number;
  const topic = task.exam_items.find((i) => i.id === p.item_id)?.title;
  const family = task.tags
    .find((t) => t.startsWith("шаблон:"))
    ?.slice(7)
    .trim();
  const url =
    "/dashboard/exam-bank?exam=" +
    p.exam_id +
    "&item=" +
    p.item_id +
    (task.status !== "published" ? "&scope=mine" : "");
  return (
    <section
      aria-label={"Паспорт " + label}
      className={
        "rounded-xl border border-line text-xs leading-relaxed [overflow-wrap:anywhere] " +
        (expanded ? "space-y-3 bg-surface p-4" : "space-y-2 bg-muted/50 p-3")
      }
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link
          className="inline-flex items-center gap-1 font-semibold text-brand-text hover:underline"
          href={url}
        >
          <ScanLine size={14} /> Паспорт · {label}
        </Link>
        <span className="mr-auto font-medium">
          {p.subject_name} · {topic}
        </span>
        {advice && (
          <span className="inline-flex items-center gap-1" title="Ориентир на номер, без ограничения времени">
            <Clock3 size={13} />≈ {advice.minutes} мин
          </span>
        )}
        {!!p.files && (
          <span className="inline-flex items-center gap-1">
            <Paperclip size={13} />
            Файлов · {p.files}
          </span>
        )}
        <span>{check(task)}</span>
      </header>
      <div className="flex flex-wrap items-center gap-1">
        {p.skills.length > 0 ? (
          p.skills.map((x) => (
            <Link
              className="rounded-md bg-brand/10 px-2 py-0.5 font-medium text-brand-text hover:underline"
              href={url + "&skill=" + encodeURIComponent(x)}
              key={x}
            >
              {x}
            </Link>
          ))
        ) : (
          <span className="text-fg-soft">Навыки пока не определены</span>
        )}
        <span className="ml-auto text-[11px] text-fg-soft">
          {sources[p.source] ?? "Каталог"}
          {p.edition && " · " + p.edition}
        </span>
      </div>
      {method && (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <div>
            <dt className="inline text-fg-soft">Способ · </dt>
            <dd className="inline">{method[0]}</dd>
          </div>
          <div>
            <dt className="inline text-fg-soft">Инструменты · </dt>
            <dd className="inline">{method[1]}</dd>
          </div>
          {advice && (
            <div className="sm:col-span-2">
              <dt className="inline text-fg-soft">Типичная ошибка по номеру · </dt>
              <dd className="inline">{advice.error}</dd>
            </div>
          )}
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2 text-[11px]">
        {advice && (
          <details open={expanded} className="min-w-0 open:w-full">
            <summary className="cursor-pointer font-medium text-brand-text">Методика по номеру</summary>
            <div className="mt-2 space-y-1.5 rounded-lg bg-muted p-2.5 text-xs">
              {family && <p>Шаблон задачи · {family}</p>}
              {advice.base.map(
                (id) =>
                  bases[id] && (
                    <p key={id}>
                      <b>{bases[id].name}</b> · {bases[id].probe}
                    </p>
                  ),
              )}
              <p>Для закрепления · {advice.transfer}</p>
            </div>
          </details>
        )}
        {teacher && (
          <Link
            href={"/dashboard/exams?view=passports&item=" + p.item_id + "&task=" + task.id}
            className="font-medium text-brand-text hover:underline"
          >
            Решения учеников ↗
          </Link>
        )}
        <span
          className="ml-auto text-fg-soft"
          title="Последний оценённый ответ ученика в ваших проверенных работах. Средняя доля баллов доступна от пяти учеников."
        >
          {p.students === 0
            ? "В ваших работах ещё нет оценённых ответов"
            : "Учеников · " +
              p.students +
              (p.percent === null ? " · среднее от 5 учеников" : " · средний результат " + p.percent + "%")}
        </span>
      </div>
    </section>
  );
}
