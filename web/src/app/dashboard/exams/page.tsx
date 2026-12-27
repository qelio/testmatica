import { redirect } from "next/navigation";
import { ExamSpace } from "@/components/learning/exam-space";
import type { ExamParams } from "@/components/learning/exam-links";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<keyof ExamParams, string | string[]>>>;
}) {
  const values = await searchParams;
  if (values.view === "passports") {
    const task = values.task;
    redirect(
      typeof task === "string" && /^[a-f0-9-]{36}$/i.test(task)
        ? "/dashboard/exam-bank/" + task
        : "/dashboard/exam-bank",
    );
  }
  const params: ExamParams = {};
  for (const key of ["view", "examId", "groupId", "number", "subtype", "recipients"] as const) {
    const value = values[key];
    params[key] = Array.isArray(value) ? value[0] : value;
  }
  return <ExamSpace {...params} />;
}
