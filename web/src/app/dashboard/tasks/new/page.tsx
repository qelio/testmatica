"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { TaskEditor } from "@/components/task-editor";

export default function NewTaskPage() {
  return (
    <Suspense>
      <Form />
    </Suspense>
  );
}

function Form() {
  const params = useSearchParams();
  const examBank = params.get("bank") === "exam" ? { item: params.get("item") ?? "" } : undefined;
  const router = useRouter();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">
        {examBank ? "Новое задание ЕГЭ или ОГЭ" : "Новая задача"}
      </h1>
      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <TaskEditor
          examBank={examBank}
          onSaved={(t) => router.replace((t.exam_items.length ? "/dashboard/exam-bank/" : "/dashboard/tasks/")+t.id)}
          onCancel={() => router.back()}
        />
      </div>
    </div>
  );
}
