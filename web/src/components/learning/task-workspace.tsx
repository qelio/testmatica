"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Eye,
  EyeOff,
  Monitor,
  Minus,
  Plus,
  X,
  ClipboardList,
  SlidersHorizontal,
} from "lucide-react";
import { Markdown } from "@/components/markdown";
import { AnswerFields } from "@/components/answer-fields";
import { CodeEditor } from "@/components/code-editor";
import { RobotCanvas } from "@/components/robot/robot-canvas";
import type { TaskFull } from "@/lib/api";
import { DIFFICULTY_LABELS, TASK_TYPE_LABELS } from "@/lib/format";
import { TaskPassports } from "./task-passport";
import { SimilarTasks } from "./similar-tasks";
import { button, picked } from "./types";

const fileMode = { none: "Без вложения", optional: "Файл по желанию", required: "Файл обязателен" };
const box = "min-w-0 space-y-3 rounded-xl border border-line bg-surface p-4";
const title = "flex flex-wrap items-center gap-2 text-sm font-semibold";
const tool = button + " inline-flex items-center gap-1.5 text-xs";

export function Statement({ t, compact = false }: { t: TaskFull; compact?: boolean }) {
  const field = t.robot_config?.fields.find((f) => !f.hidden);
  return (
    <div
      className={
        "min-w-0 space-y-3 [overflow-wrap:anywhere] " +
        (compact
          ? "[&_.prose-tm]:text-sm! [&_.prose-tm]:leading-relaxed! [&_table]:text-xs [&_td]:px-2! [&_th]:px-2!"
          : "")
      }
    >
      <div className="overflow-x-auto [&_table]:[overflow-wrap:normal] max-sm:[&_table]:text-xs max-sm:[&_table_th]:px-1.5 max-sm:[&_table_td]:px-1.5">
        <Markdown text={t.statement} />
      </div>
      {t.type === "choice" && (
        <ol className="space-y-1.5">
          {t.options.map((o, i) => (
            <li className="flex items-start gap-3 rounded-lg border border-line px-3 py-2" key={o.id}>
              <b className="text-brand-text">{i + 1}.</b>
              <div className="min-w-0 flex-1">
                <Markdown text={o.text} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {t.type === "code" &&
        t.starter_code &&
        (compact ? (
          <pre className="max-h-60 overflow-auto rounded-lg bg-muted p-2 text-xs">{t.starter_code}</pre>
        ) : (
          <CodeEditor value={t.starter_code} readOnly minHeight="60px" label="Заготовка" />
        ))}
      {field && (
        <div className="mx-auto max-w-lg">
          <RobotCanvas
            field={field}
            step={{
              line: 0,
              x: field.start[0],
              y: field.start[1],
              dir: "right",
              painted: field.initial_painted?.map(([x, y]) => x + "," + y) ?? [],
              action: "init",
            }}
          />
        </div>
      )}
    </div>
  );
}

export function Presentation({ t }: { t: TaskFull }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [scale, zoom] = useState(125);
  const [shown, show] = useState(false);
  return (
    <>
      <button
        className={tool}
        onClick={() => {
          show(true);
          ref.current?.showModal();
        }}
      >
        <Monitor size={14} />
        Показать классу
      </button>
      <dialog
        aria-label="Условие для класса"
        className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-surface text-fg"
        ref={ref}
        onClose={() => show(false)}
      >
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3">
          <b className="mr-auto">Задача №{t.number}</b>
          <button
            className={tool}
            aria-label="Уменьшить"
            disabled={scale <= 75}
            onClick={() => zoom(scale - 25)}
          >
            <Minus size={15} />
          </button>
          <span className="text-xs tabular-nums">{scale}%</span>
          <button
            className={tool}
            aria-label="Увеличить"
            disabled={scale >= 225}
            onClick={() => zoom(scale + 25)}
          >
            <Plus size={15} />
          </button>
          <button className={tool} onClick={() => ref.current?.close()}>
            <X size={15} />
            Закрыть
          </button>
        </div>
        <div className="p-5 sm:p-10" style={{ zoom: scale / 100 }}>
          {shown && <Statement t={t} />}
        </div>
      </dialog>
    </>
  );
}

function explanationWithoutRepeatedKey(t: TaskFull) {
  // В наборе редакции эталон добавлен также в конец разбора. Не дублируем
  // его, только если он целиком совпадает с отдельно показанным ключом.
  const text = t.explanation.trimEnd();
  if (!t.passports?.some((p) => p.edition) || t.answers?.length !== 1 || t.answers[0].mode !== "exact")
    return text;
  const value = t.answers[0].value;
  for (const ending of ["\n\n**Ответ:** `" + value + "`.", "\n\n**Ответ.** `" + value + "`"]) {
    if (text.endsWith(ending)) return text.slice(0, -ending.length);
  }
  const mark = "\n\n**Ответ.**\n\n|";
  const start = text.lastIndexOf(mark);
  if (start < 0 || !t.answer_layout) return text;
  const lines = text.slice(start + mark.length).split("\n");
  if (lines[1] !== "| ---: | ---: |") return text;
  const rows = value.split("\n").map((row) => "| " + row.split(" ").join(" | ") + " |");
  return lines.slice(2).join("\n") === rows.join("\n") ? text.slice(0, start) : text;
}

export function Solution({ t, compact = false }: { t: TaskFull; compact?: boolean }) {
  const [open, toggle] = useState(false);
  const right = t.options.flatMap((o, i) => (o.is_correct ? [i + 1] : []));
  if (
    !t.answers?.length &&
    !right.length &&
    !t.explanation &&
    !t.tests?.length &&
    !t.robot_config?.fields.some((f) => f.hidden)
  )
    return null;
  return (
    <section className={compact ? "space-y-2 border-t border-line pt-2.5" : box}>
      <button
        className={
          (compact ? "flex flex-wrap items-center gap-1.5 text-xs font-medium" : title) +
          " w-full text-brand-text"
        }
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {open ? <EyeOff size={16} /> : <Eye size={16} />} {open ? "Скрыть решение" : "Показать решение"}
        <span className="ml-auto text-xs font-normal text-fg-soft">
          {t.type === "long"
            ? "Критерии проверки"
            : t.type === "code"
              ? "Разбор и тесты"
              : t.type === "robot"
                ? "Разбор и поля"
                : t.explanation
                  ? "Ответ и разбор"
                  : "Ответ"}
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line pt-3 text-sm [overflow-wrap:anywhere]">
          {!!t.answers?.length && (
            <div className={t.answer_layout ? "space-y-2" : "flex flex-wrap items-center gap-2"}>
              <b>Ответ</b>
              {t.answers.map((a, i) =>
                t.answer_layout && a.mode === "exact" && /[\s;&]/.test(a.value.trim()) ? (
                  <AnswerFields task={t} value={a.value.replace(/[;&]+/g, " ")} key={i} />
                ) : (
                  <code key={i} className="rounded-md bg-ok/10 px-2 py-1 font-semibold text-ok">
                    {a.mode === "regex" ? "/" + a.value + "/" : a.value}
                  </code>
                ),
              )}
            </div>
          )}
          {!!right.length && <p>Верные варианты · {right.join(", ")}</p>}
          {t.explanation && (
            <div className={"overflow-x-auto " + (compact ? "[&_.prose-tm]:text-sm!" : "")}>
              <Markdown text={explanationWithoutRepeatedKey(t)} />
            </div>
          )}
          {!!t.tests?.length && (
            <details>
              <summary className="cursor-pointer font-medium text-brand-text">
                Тесты программы · {t.tests.length}
              </summary>
              <div className="mt-2 max-h-96 overflow-auto">
                <table className="w-full table-fixed text-left text-xs">
                  <thead className="sticky top-0 bg-muted">
                    <tr>
                      <th className="w-10 p-2">№</th>
                      <th>Ввод</th>
                      <th>Ожидаемый вывод</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.tests.map((c, i) => (
                      <tr key={i} className="border-t border-line align-top">
                        <td className="p-2">{i + 1}</td>
                        <td className="py-2 pr-2 font-mono whitespace-pre-wrap">{c.input || "—"}</td>
                        <td className="py-2 font-mono whitespace-pre-wrap">{c.expected}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          {t.robot_config?.fields.map((f, i) => (
            <details key={i}>
              <summary className="cursor-pointer text-xs text-brand-text">
                Поле {i + 1} · {f.width} × {f.height} · {f.hidden ? "скрытое" : "открытое"}
              </summary>
              <div className="mx-auto max-w-lg">
                <RobotCanvas
                  field={f}
                  step={{
                    line: 0,
                    x: f.start[0],
                    y: f.start[1],
                    dir: "right",
                    painted: f.initial_painted?.map(([x, y]) => x + "," + y) ?? [],
                    action: "init",
                  }}
                />
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function Parameters({ t }: { t: TaskFull }) {
  const fields = t.robot_config?.fields ?? [];
  const rows = [
    ["Тип ответа", TASK_TYPE_LABELS[t.type]],
    ["Сложность", DIFFICULTY_LABELS[t.difficulty]],
    ["Проверка", t.type === "long" ? "Педагог" : "Автоматическая"],
    ["Материалы", t.passports?.[0]?.files ? String(t.passports[0].files) + " в условии" : ""],
    ["Вложение ученика", t.type === "long" ? fileMode[t.file_mode] : ""],
    ["Выбор", t.type === "choice" ? (t.multiple ? "Несколько вариантов" : "Один вариант") : ""],
    [
      "Лимиты Python",
      t.type === "code"
        ? [t.time_limit_s && t.time_limit_s + " с", t.memory_limit_mb && t.memory_limit_mb + " МБ"]
            .filter(Boolean)
            .join(" · ")
        : "",
    ],
    ["Запрещённые слова", t.type === "code" ? t.forbidden_words.join(", ") : ""],
    [
      "Обратная связь",
      t.type === "code" ? (t.show_failed_test ? "Показ первого сбоя" : "Без показа тестов") : "",
    ],
    [
      "Поля Робота",
      fields.length ? fields.length + " · скрытых " + fields.filter((f) => f.hidden).length : "",
    ],
    ["Лимит шагов", t.robot_config?.max_steps],
    ["Обновлено", new Date(t.updated_at).toLocaleDateString("ru-RU")],
  ];
  return (
    <section className={box}>
      <h2 className={title}>
        <SlidersHorizontal size={15} />
        Параметры задания
      </h2>
      <dl className="grid gap-x-5 gap-y-2 text-xs">
        {rows.map(([k, v]) =>
          v ? (
            <div
              key={k}
              className="flex flex-wrap items-baseline justify-between gap-1 border-b border-line pb-1.5"
            >
              <dt className="text-fg-soft">{k}</dt>
              <dd className="font-medium [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </section>
  );
}

export function TaskWorkspace({
  task: t,
  author,
  teacher,
}: {
  task: TaskFull;
  author: boolean;
  teacher: boolean;
}) {
  const exam = t.passports?.[0];
  return (
    <div
      className={
        "grid min-w-0 items-start gap-3 " +
        (author ? "lg:grid-cols-[minmax(0,1.65fr)_minmax(21rem,1fr)]" : "")
      }
    >
      <div className="min-w-0 space-y-3">
        <section className={box}>
          <header className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
            <h2 className={title + " mr-auto"}>
              <BookOpen size={16} className="text-brand-text" />
              Условие
            </h2>
            {author && <Presentation t={t} />}
          </header>
          <Statement t={t} />
        </section>
        <Solution t={t} />
        {teacher && t.status !== "removed" && (
          <div className="flex flex-wrap gap-2 text-xs">
            <Link
              href={"/dashboard/tests/new?task=" + t.id}
              className={picked + " inline-flex items-center gap-1.5"}
            >
              <ClipboardList size={14} />
              Создать тест с задачей
            </Link>
            {exam && (
              <Link className={tool} href={"/dashboard/exams?view=practice&examId=" + exam.exam_id}>
                Подобрать тренировку ↗
              </Link>
            )}
          </div>
        )}
      </div>
      {author && (
        <aside aria-label="Методические материалы" className="min-w-0 space-y-3">
          <TaskPassports task={t} expanded />
          <Parameters t={t} />
          {t.exam_items.length === 1 && t.status !== "removed" && <SimilarTasks id={t.id} showEmpty />}
          {!t.exam_items.length && (
            <section className={box}>
              <h2 className={title}>О задаче</h2>
              <dl className="space-y-2 text-sm">
                <dt className="text-xs text-fg-soft">Автор</dt>
                <dd>{t.author_name}</dd>
                <dt className="text-xs text-fg-soft">Раздел</dt>
                <dd>{[t.subject_name, ...t.topic_path].filter(Boolean).join(" › ") || "Без темы"}</dd>
              </dl>
            </section>
          )}
        </aside>
      )}
    </div>
  );
}
