"use client";

import { AdList } from "@/components/rsya";

import { ArrowRight, BookOpen, Layers, LibraryBig, Presentation } from "lucide-react";
import Link from "next/link";

import { Alert, Spinner } from "@/components/ui";
import { fmtDate, fmtTime } from "@/lib/dates";
import { assessment } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLoad } from "@/lib/hooks";

function ChooseModule() {
  return (
    <Link
      href="/dashboard/library"
      className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong"
    >
      <LibraryBig size={17} /> Выбрать модуль
    </Link>
  );
}

function EmptyLessons({ teacher }: { teacher: boolean }) {
  return (
    <section className="flex flex-col items-center rounded-3xl border border-line bg-surface px-5 py-14 text-center sm:py-20">
      <div aria-hidden className="relative mb-6 grid h-20 w-36 place-items-center text-brand-text">
        <BookOpen className="absolute left-0 -rotate-12 rounded-xl border border-line bg-muted p-3" size={56} />
        <Layers className="absolute right-0 rotate-12 rounded-xl border border-line bg-muted p-3" size={56} />
        <Presentation
          className="relative rounded-2xl border border-line bg-surface p-4 shadow-sm"
          size={74}
          strokeWidth={1.5}
        />
      </div>
      <h2 className="text-xl font-semibold tracking-tight">
        {teacher ? "Проведите первый урок" : "Здесь появятся уроки"}
      </h2>
      <p className="mb-5 mt-2 max-w-md text-sm leading-relaxed text-fg-soft">
        {teacher
          ? "Откройте модуль курса в библиотеке, нажмите «Начать урок» и выберите класс. Здесь вы сможете следить за работой учеников."
          : "Когда педагог начнёт урок, вы сможете открыть его здесь и решать задания вместе с классом."}
      </p>
      {teacher && <ChooseModule />}
    </section>
  );
}

export default function ModuleLessons() {
  const { activeRole } = useAuth();
  const role = activeRole === "teacher" ? "teacher" : "student";
  const list = useLoad(() => assessment.assignments(role, { modules: true }), [role]);
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Уроки по модулям</h1>
        {role === "teacher" && !!list.data?.length && <ChooseModule />}
      </div>
      {list.error ? (
        <Alert>{list.error}</Alert>
      ) : !list.data ? (
        <Spinner />
      ) : !list.data.length ? (
        <EmptyLessons teacher={role === "teacher"} />
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          <AdList after={2} listItem={false}>{list.data.map((a) => (
            <Link
              key={a.id}
              href={"/dashboard/assignments/" + a.id}
              className="flex items-center gap-3 px-4 py-3 hover:bg-muted"
            >
              <Presentation
                size={42}
                className="hidden shrink-0 rounded-xl bg-brand/10 p-2.5 text-brand-text sm:block"
              />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">{a.title}</h2>
                <time dateTime={a.opens_at ?? a.created_at} className="text-xs tabular-nums text-fg-soft">
                  {fmtDate(a.opens_at ?? a.created_at, { day: "2-digit", month: "short", year: "numeric" })} · {fmtTime(a.opens_at ?? a.created_at)}
                </time>
                <span className="text-xs text-fg-soft">{" · "}
                  {[a.target_title, role === "student" && a.teacher_name, "Заданий " + a.tasks_count]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <span className="text-xs font-medium text-fg-soft">
                {a.closed ? "Завершён" : a.paused_at ? "Пауза" : "Идёт сейчас"}
              </span>
              <ArrowRight size={16} />
            </Link>
          ))}</AdList>
        </div>
      )}
    </div>
  );
}
