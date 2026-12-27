import { notFound } from "next/navigation";
import { ExamFrame } from "@/components/learning/exam-space";
import type { TrainingBatch } from "@/components/learning/practice-history";
import { createPracticeDemo } from "../fixtures";
import { HistoryDemo } from "./sample";

// Берём те же назначения и решения, что в подборе. Вторая попытка
// не должна увеличивать ни число получателей, ни число сдавших.
function batchesFor(kind: "ege" | "oge"): TrainingBatch[] {
  const { exam, history, group, bank } = createPracticeDemo(kind);
  const names = new Map(history.students.map((s) => [s.id, s.name]));
  const recent = history.works.slice(-3);
  return recent.map((work) => {
    const attempts = new Map(
      history.rows.filter((r) => r.assignment === work.id && r.number === 1).map((r) => [r.student, r]),
    );
    const parts: TrainingBatch["parts"] = [];
    const size = 10;
    const total = Math.ceil(work.members.length / size);
    for (let start = 0; start < work.members.length; start += size) {
      const part = parts.length + 1;
      parts.push({
        id: work.id + "-" + part,
        title: work.name + " · " + part + "/" + total,
        closed: work !== recent.at(-1),
        deadline: null,
        students: work.members.slice(start, start + size).map((id, i) => {
          const attempt = attempts.get(id);
          return {
            name: names.get(id)!,
            variant: i + 1,
            submitted: !!attempt,
            checked: !!attempt && attempt.tasks.every((t) => t.credit != null || t.correct != null),
          };
        }),
      });
    }
    return {
      results: [...attempts.values()]
        .filter((r) => r.tasks.every((t) => t.credit != null || t.correct != null))
        .flatMap((r) =>
          r.tasks.map((t) => ({
            student: r.student,
            name: names.get(r.student)!,
            number: t.number,
            answered: t.answered,
            credit: t.credit ?? Number(t.correct),
            ms: t.ms,
            skills: bank.known[t.id]?.skills ?? [],
          })),
        ),
      id: work.id,
      group,
      group_id: group,
      exam: exam.title,
      exam_id: exam.id,
      created_at: work.at,
      kind: work.kind === "homework" ? "homework" : "test",
      parts,
    };
  });
}

export default function Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  const batches = [...batchesFor("oge"), ...batchesFor("ege")].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
  return (
    <div className="p-3 md:p-6">
      <ExamFrame demo teacher view="training">
        <HistoryDemo batches={batches} />
      </ExamFrame>
    </div>
  );
}
