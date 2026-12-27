"use client";
import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { TaskDetail } from "@/components/task-detail";
import { Spinner } from "@/components/ui";

export default function ExamTaskPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ExamTask />
    </Suspense>
  );
}

function ExamTask() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const back = params.has("scope") ? "/dashboard/exam-bank?" + params.toString() : undefined;
  return <TaskDetail key={id} id={id} back={back} />;
}
