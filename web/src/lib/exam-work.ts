import type { Attempt, AttemptTask, Monitoring } from "@/lib/api";

export function examSteps(attempt: Attempt) {
  return (
    !attempt.module_session &&
    attempt.tasks.length > 0 &&
    attempt.tasks.every((t) => t.task.exam_items.length > 0)
  );
}

export function answeredTask(t: Pick<AttemptTask, "answer" | "files" | "task">) {
  const a = t.answer;
  return !!(
    t.files.length ||
    a?.text?.trim() ||
    a?.option_ids?.length ||
    (a?.code?.trim() && a.code.trim() !== t.task.starter_code?.trim())
  );
}

export function monitoringFlags(mode: Monitoring) {
  return {
    proctoring: mode !== "off",
    ai_proctoring: mode === "optional" || mode === "required",
    ai_proctoring_required: mode === "required",
  };
}
