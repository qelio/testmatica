import { ExamSpace } from "@/components/learning/exam-space";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; item?: string; task?: string; examId?: string; groupId?: string }>;
}) {
  return <ExamSpace {...await searchParams} />;
}
