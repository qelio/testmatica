"use client";

import { AdList } from "@/components/rsya";

import { BookOpen, CodeXml, Layers } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { STATUS_LABELS } from "@/components/course-view";
import { Alert, Badge, EmptyState, Spinner } from "@/components/ui";
import { contentFileUrl, content, type CourseSummary } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

export function CourseCard({ course, base, showStatus }: { course: CourseSummary; base: string; showStatus?: boolean }) {
  const SymbolIcon = course.theme === "code" ? CodeXml : course.theme === "comics" ? Layers : BookOpen;
  const colors = ["from-grape/20 to-pink/10 text-grape","from-sky/20 to-brand/10 text-sky","from-brand/20 to-sun/10 text-brand-text","from-sun/20 to-tutor/10 text-tutor"];
  const tone = colors[Array.from(course.title).reduce((sum, char) => sum + char.charCodeAt(0), 0) % colors.length];
  return (
    <Link href={`${base}/course/${course.id}`} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-brand/50">
      <div className={`relative grid h-28 shrink-0 place-items-center overflow-hidden bg-linear-to-br ${tone}`}>
        <SymbolIcon aria-hidden size={40} strokeWidth={1.5} />
        {course.cover_id && (
          /* eslint-disable-next-line @next/next/no-img-element -- обложка хранится в media */
          <img src={contentFileUrl(course.cover_id)} alt="" className="absolute inset-0 size-full bg-surface object-cover" />
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm text-fg-soft">{course.subject?.name ?? "Без предмета"}</span>
        {showStatus && <Badge tone={STATUS_LABELS[course.status].tone}>{STATUS_LABELS[course.status].text}</Badge>}
      </div>
      <h3 className="mt-1 line-clamp-2 text-base font-semibold leading-snug">{course.title}</h3>
      {course.description && <p className="mt-1 line-clamp-2 text-sm text-fg-soft">{course.description}</p>}
      <p className="mt-auto pt-4 text-xs text-fg-soft">
        {course.author_name} · разделов {course.sections_count} · материалов {course.materials_count}
      </p>
      </div>
    </Link>
  );
}

export function CourseGrid({ courses, base, showStatus, empty, promoted }: { promoted?: boolean; courses: CourseSummary[] | null; base: string; showStatus?: boolean; empty: React.ReactNode }) {
  if (!courses) return <Spinner />;
  if (!courses.length) return <>{empty}</>;
  const cards = courses.map(c => <CourseCard key={c.id} course={c} base={base} showStatus={showStatus} />);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {promoted ? <AdList after={2} format="card" listItem={false}>{cards}</AdList> : cards}
    </div>
  );
}

/** Публичная библиотека: фильтр по предмету и поиск. */
export function Catalog({ base }: { base: string }) {
  const subjects = useLoad(() => content.subjects(), []);
  const [subject, setSubject] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const courses = useLoad(() => content.catalog({ subject_id: subject, q: search }), [subject, search]);

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(query.trim());
        }}
      >
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск по курсам…"
          aria-label="Поиск по курсам"
          className="h-11 w-full max-w-md rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
      </form>
      <div className="flex flex-wrap gap-1.5">
        {[{ id: "", name: "Все предметы" }, ...(subjects.data ?? [])].map((s) => (
          <button
            key={s.id}
            onClick={() => setSubject(s.id)}
            aria-pressed={subject === s.id}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${subject === s.id ? "bg-brand text-on-brand" : "bg-muted text-fg-soft hover:text-fg"}`}
          >
            {s.name}
          </button>
        ))}
      </div>
      {courses.error && <Alert>{courses.error}</Alert>}
      <CourseGrid
        promoted
        courses={courses.data}
        base={base}
        empty={<EmptyState title="Курсов не найдено" text="Попробуйте другой предмет или запрос." />}
      />
    </div>
  );
}
