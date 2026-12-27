"use client";

import { useLessonNav } from "@/lib/lesson-nav";
import Link from "next/link";
import { useParams } from "next/navigation";

import { examSteps } from "@/lib/exam-work";
import { AttemptView } from "@/components/attempt-view";
import { ProctorGuard, ProctorLog } from "@/components/proctor-guard";
import { ThemeScope } from "@/components/theme-scope";
import { Alert, Spinner } from "@/components/ui";
import { assessment } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLoad } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

export default function AttemptPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const attempt = useLoad(() => assessment.attempt(id), [id]);
  useLessonNav(!!attempt.data?.module_session);
  // Педагог завершил работу или время вышло — сразу показываем итог.
  useRealtime((e) => {
    if (e.type === "assignment" && e.attempt_id === id && e.kind === "submitted") attempt.reload();
  });
  if (attempt.error && !attempt.data) return <Alert>{attempt.error}</Alert>;
  if (!attempt.data) return <Spinner />;
  const teacher = attempt.data.student_id !== user?.id;
  const lesson = attempt.data.module_session && attempt.data.status === "in_progress" && !teacher;
  const exam = !teacher && attempt.data.status==="in_progress" && examSteps(attempt.data) && attempt.data.settings.time_mode!=="per_task";
  // Оформление работы — из теста при назначении (решение №42); педагог видит работу так же, как ученик.
  return (
    <ThemeScope page theme={attempt.data.settings.theme} className={lesson ? "w-full" : exam ? "w-full lg:-mt-3" : examSteps(attempt.data) ? "tm-test w-full" : "tm-test mx-auto max-w-3xl"}>
    <div className="space-y-5">
      {!lesson && !exam && <>
      <Link href={`/dashboard/assignments/${attempt.data.assignment_id}`} className="text-sm text-fg-soft hover:text-fg">
        ← К заданию
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">
        {attempt.data.title}
        {attempt.data.number > 1 && <span className="text-fg-soft"> · попытка {attempt.data.number}</span>}
      </h1>
      </>}
      {attempt.data.finished_by_teacher && (
        <Alert kind="info">
          {teacher ? "Вы завершили эту работу досрочно." : "Педагог завершил работу. Ответы, которые вы успели сохранить, отправлены на проверку."}
        </Alert>
      )}
      {attempt.data.proctoring && !teacher && attempt.data.status === "in_progress" ? (
        <ProctorGuard attemptId={attempt.data.id} assignmentId={attempt.data.assignment_id}
          aiProctoring={!!attempt.data.ai_proctoring}>
          <AttemptView attempt={attempt.data} teacher={teacher} reload={attempt.reload} />
        </ProctorGuard>
      ) : (
        <>
          {attempt.data.proctoring && teacher && <ProctorLog attemptId={attempt.data.id} />}
          <AttemptView attempt={attempt.data} teacher={teacher} reload={attempt.reload} />
        </>
      )}
    </div>
    </ThemeScope>
  );
}
