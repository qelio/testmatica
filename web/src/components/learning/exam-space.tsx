"use client";
import Link from "next/link";
import { type ReactNode } from "react";
import { Target } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { ClassDirectory } from "./class-profile";
import { Solutions } from "./history";
import { PassportDirectory } from "./passports";
import { MyTraining, TrainingHistory } from "./practice-history";
import { PracticeDirectory } from "./practice";
import { button, picked } from "./types";
export function ExamFrame({
  teacher,
  view,
  children,
  demo = false,
}: {
  teacher: boolean;
  view: string;
  children: ReactNode;
  demo?: boolean;
}) {
  const current = teacher && view === "training" ? "practice" : view;
  const links = teacher
    ? [
        ["class", "Профиль класса"],
        ["student", "По ученикам"],
        ["passports", "Паспорта заданий"],
        ["practice", "Тренировки"],
      ]
    : [
        ["training", "Назначенные тесты"],
        ["student", "Решения и прогноз"],
      ];
  return (
    <div className="mx-auto max-w-[1600px] space-y-3 text-xs text-fg">
      <header className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
        <span className="rounded-xl bg-brand/10 p-2 text-brand-text">
          <Target size={19} />
        </span>
        <h1 className="mr-auto text-lg font-semibold">ЕГЭ и ОГЭ</h1>
        {demo ? <span className="text-fg-soft">Демонстрационные данные</span> : null}
        <nav aria-label="Разделы подготовки" className="flex flex-wrap items-center gap-1">
          {teacher && !demo && (
            <Link className={button} href="/dashboard/exam-bank">
              Банк заданий
            </Link>
          )}
          {links.map(([k, v]) =>
            demo ? (
              <Link
                key={k}
                href={
                  k === "class"
                    ? "/demo-learning/class"
                    : k === "student"
                      ? "/demo-learning"
                      : k === "passports"
                        ? "/demo-learning/passports"
                        : k === "training"
                          ? "/demo-learning/practice/student"
                          : "/demo-learning/practice"
                }
                className={k === current ? picked : button}
              >
                {v}
              </Link>
            ) : (
              <Link
                key={k}
                aria-current={k === current ? "page" : undefined}
                className={k === current ? picked : button}
                href={"/dashboard/exams?view=" + k}
              >
                {v}
              </Link>
            ),
          )}
        </nav>
      </header>
      {teacher && current === "practice" && (
        <nav className="flex gap-4 text-xs" aria-label="Тренировки">
          {["practice", "training"].map((key, i) => (
            <Link
              key={key}
              href={demo ? "/demo-learning/practice" + (i ? "/history" : "") : "/dashboard/exams?view=" + key}
              aria-current={key === view ? "page" : undefined}
              className={
                key === view
                  ? "border-b-2 border-brand-text pb-1 font-semibold text-brand-text"
                  : "pb-1 text-fg-soft hover:text-brand-text"
              }
            >
              {i ? "Выданные работы" : "Подбор вариантов"}
            </Link>
          ))}
        </nav>
      )}
      {children}
    </div>
  );
}
export function ExamSpace({
  view,
  item,
  task,
  examId,
  groupId,
}: {
  view?: string;
  item?: string;
  task?: string;
  examId?: string;
  groupId?: string;
}) {
  const { user, activeRole } = useAuth();
  if (!user) return null;
  const teacher = activeRole !== "student" && user.roles.includes("teacher");
  const page =
    view === "training" ||
    view === "student" ||
    (teacher && (view === "class" || view === "passports" || view === "practice"))
      ? view
      : teacher
        ? "class"
        : "training";
  return (
    <ExamFrame key={user.id + activeRole} teacher={teacher} view={page}>
      {page === "class" ? (
        <ClassDirectory />
      ) : page === "passports" ? (
        <PassportDirectory key={(item ?? "") + (task ?? "")} item={item} task={task} />
      ) : page === "practice" ? (
        <PracticeDirectory key={(examId ?? "") + (groupId ?? "")} examId={examId} groupId={groupId} />
      ) : page === "training" ? (
        teacher ? (
          <TrainingHistory />
        ) : (
          <MyTraining />
        )
      ) : (
        <Solutions examsOnly />
      )}
    </ExamFrame>
  );
}
