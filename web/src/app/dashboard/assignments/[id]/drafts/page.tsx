"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { DraftDesigner } from "@/components/draft-designer";
import { Alert, Spinner } from "@/components/ui";
import { assessment } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLoad } from "@/lib/hooks";

export default function AssignmentDraftsPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const a = useLoad(() => assessment.assignment(id), [id]);

  if (a.error) return <Alert>{a.error}</Alert>;
  if (!a.data) return <Spinner />;

  const isTeacher = a.data.kind === "self" ? a.data.teacher_id === user?.id : !!a.data.teacher_view;
  if (!isTeacher) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href={`/dashboard/assignments/${id}`} className="text-sm text-fg-soft hover:text-fg">
          ← К работе
        </Link>
        <Alert>Конструктор черновиков доступен только педагогу, ведущему эту работу.</Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col lg:-my-4 lg:h-[calc(100dvh-105px)]">
      <DraftDesigner assignment={a.data} backHref={`/dashboard/assignments/${id}`} />
    </div>
  );
}
