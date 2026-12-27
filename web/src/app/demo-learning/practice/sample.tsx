"use client";
import { useMemo, useState } from "react";
import { ExamFrame } from "@/components/learning/exam-space";
import { Practice } from "@/components/learning/practice";
import { field } from "@/components/learning/types";
import { createPracticeDemo } from "./fixtures";

export function PracticeDemo() {
  const [kind, select] = useState<"ege" | "oge">("ege");
  const { history, bank, exam, group } = useMemo(() => createPracticeDemo(kind), [kind]);
  return (
    <ExamFrame teacher view="practice" demo>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Индивидуальные работы</h2>
        <select
          className={field}
          aria-label="Экзамен"
          value={kind}
          onChange={(e) => select(e.target.value === "oge" ? "oge" : "ege")}
        >
          <option value="ege">10 А · ЕГЭ по информатике</option>
          <option value="oge">9 Б · ОГЭ по информатике</option>
        </select>
      </header>
      <Practice
        key={kind}
        group={group}
        exam={exam}
        bank={bank}
        history={history}
        lessons={[{ id: "lesson", name: "Информатика · Практикум" }]}
        demo
      />
    </ExamFrame>
  );
}
