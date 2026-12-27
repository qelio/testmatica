"use client";
import { ModuleStep } from "./module-steps";
import type { AttemptTask } from "@/lib/api";

export function ExamSteps({
  tasks,
  step,
  answered,
  withFile,
  states,
  disabled,
  onStep,
}: {
  tasks: AttemptTask[];
  step: number;
  answered: Set<string>;
  withFile: Set<string>;
  states: Record<string, string>;
  disabled: boolean;
  onStep: (i: number) => void;
}) {
  return (
    <nav
      className={
        "mx-auto flex flex-wrap justify-center gap-1 " +
        (tasks.length === 27
          ? "max-w-80 @[32rem]:max-w-[31.25rem] @[61rem]:max-w-none"
          : tasks.length === 16
            ? "max-w-[17.75rem] @[36rem]:max-w-none"
            : "")
      }
      aria-label="Задания варианта"
    >
      {tasks.map(({ task: t, solution_file }, i) => {
        const state = states[t.id];
        const missing = solution_file && !withFile.has(t.id);
        const done = answered.has(t.id);
        const status =
          state === "error"
            ? "Ошибка сохранения"
            : state === "saving"
              ? "Сохранение"
              : done && missing
                ? "Нужен файл"
                : done
                  ? "Есть ответ"
                  : "Без ответа";
        const label =
          "Задание " + (i + 1) + " · " + t.exam_items.map((x) => x.label).join(", ") + " · " + status;
        return (
          <ModuleStep
            key={t.id}
            label={label}
            index={i}
            current={i === step}
            done={false}
            disabled={disabled}
            select={() => onStep(i)}
            marker={
              state === "error" || state === "saving" || (done && missing) ? (
                <span
                  className={
                    "absolute -right-0.5 -top-1 rounded-full bg-surface px-1 text-[10px] " +
                    (state === "error" ? "text-danger" : "text-fg-soft")
                  }
                >
                  {state === "saving" ? "…" : "!"}
                </span>
              ) : done ? (
                <span aria-hidden="true" className="absolute bottom-0.5 size-1 rounded-full bg-fg-soft" />
              ) : null
            }
          />
        );
      })}
    </nav>
  );
}
