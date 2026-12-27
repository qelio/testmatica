"use client";
import { Practice } from "@/components/learning/practice";
import type { Repeat } from "@/components/learning/practice-results";
import { createPracticeDemo } from "../fixtures";
import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import type { TrainingBatch } from "@/components/learning/practice-history";
import { field, picked } from "@/components/learning/types";

// Даты в списке форматируются в часовом поясе браузера.
const BatchList = dynamic(() => import("@/components/learning/practice-history").then((m) => m.BatchList), {
  ssr: false,
});

export function HistoryDemo({ batches }: { batches: TrainingBatch[] }) {
  const [group, setGroup] = useState("");
  const [exam, setExam] = useState("");
  const [follow, setFollow] = useState<Repeat | null>(null);
  if (follow) {
    const sample = createPracticeDemo(follow.group === "9 Б" ? "oge" : "ege");
    return (
      <>
        <button className="font-medium text-brand-text" onClick={() => setFollow(null)}>
          ← К выданным работам
        </button>
        <Practice {...sample} lessons={[]} demo repeat={follow} />
      </>
    );
  }
  const groups = new Map(batches.map((b) => [b.group_id, b.group]));
  const exams = new Map(batches.map((b) => [b.exam_id, b.exam]));
  const filtered = batches.filter((b) => (!group || b.group_id === group) && (!exam || b.exam_id === exam));
  return (
    <>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Выданные тренировки</h2>
        <select
          className={field}
          aria-label="Группа"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">Все группы</option>
          {[...groups].map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <select className={field} aria-label="Экзамен" value={exam} onChange={(e) => setExam(e.target.value)}>
          <option value="">Все экзамены</option>
          {[...exams].map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <Link className={picked} href="/demo-learning/practice">
          Новая тренировка
        </Link>
      </header>
      {filtered.length ? (
        <BatchList repeat={setFollow} demo batches={filtered} key={group + "|" + exam} />
      ) : (
        <p className="text-fg-soft">Для этой группы и экзамена нет выданных работ. Измените фильтры.</p>
      )}
    </>
  );
}
