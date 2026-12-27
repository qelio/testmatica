"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { TaskWorkspace } from "@/components/learning/task-workspace";
import { AdminContentActions } from "@/components/admin-content";
import { STATUS_LABELS } from "@/components/course-view";
import { visibleTags } from "@/components/learning/task-passport";
import { TaskEditor } from "@/components/task-editor";
import { TaskNumber } from "@/components/task-number";
import { buildRubric, topicLabel, TopicSelect } from "@/components/topics";
import { Alert, Badge, Button, Spinner } from "@/components/ui";
import { assessment } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DIFFICULTY_LABELS, TASK_TYPE_LABELS } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";

export function TaskDetail({ id, back }: { id: string; back?: string }) {
  const router = useRouter();
  const { user, activeRole } = useAuth();
  const task = useLoad(() => assessment.task(id), [id]);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();

  async function act(action: () => Promise<unknown>) {
    setError(undefined);
    try {
      await action();
      task.reload();
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (task.error) return <Alert>{task.error}</Alert>;
  const t = task.data;
  if (!t) return <Spinner />;
  const mine = t.owner_id === user?.id;
  const staff = activeRole === "moderator" || activeRole === "admin";

  const teacher = activeRole === "teacher";
  const bank = t.exam_items.length
    ? (back ??
      "/dashboard/exam-bank?scope=" +
        (t.status === "published" ? "public" : "mine") +
        (t.passports?.length === 1
          ? "&exam=" + t.passports[0].exam_id + "&item=" + t.passports[0].item_id
          : ""))
    : "/dashboard/tasks";
  if (editing) {
    return (
      <div className="min-w-0 w-full space-y-3 [overflow-wrap:anywhere]">
        <h1 className="text-2xl font-semibold tracking-tight">Изменить задачу</h1>
        <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <TaskEditor
            task={t}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              task.reload();
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 w-full space-y-3 [overflow-wrap:anywhere]">
      <Link href={bank} className="text-sm text-fg-soft hover:text-fg">
        ← {t.exam_items.length ? "Банк ЕГЭ и ОГЭ" : "Банк задач"}
      </Link>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">{TASK_TYPE_LABELS[t.type]}</Badge>
          <Badge>{DIFFICULTY_LABELS[t.difficulty]}</Badge>
          {(mine || staff) && t.status !== "private" && (
            <Badge tone={STATUS_LABELS[t.status].tone}>{STATUS_LABELS[t.status].text}</Badge>
          )}
          <span className="ml-auto">
            <AdminContentActions
              kind="task"
              id={t.id}
              removed={t.status === "removed"}
              onChanged={task.reload}
            />
          </span>
        </div>
        <h1 className="mt-2 text-xl font-semibold tracking-tight">
          <TaskNumber n={t.number} />
          {t.title}
        </h1>
        <p className="mt-1 text-xs text-fg-soft">
          {[
            t.topic_path.length ? topicLabel(t.topic_path, t.subject_name) : "Без темы",
            t.author_name,
            visibleTags(t),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      {error && <Alert>{error}</Alert>}
      {mine && t.status === "rejected" && t.review_comment && (
        <Alert kind="info">
          <b>Модератор вернул задачу:</b> {t.review_comment}
        </Alert>
      )}
      {t.status === "removed" && (
        <Alert>
          <b>Задача снята с платформы администратором.</b> {t.review_comment}
        </Alert>
      )}

      {mine && !t.topic_id && (t.status === "private" || t.status === "rejected") && (
        <Alert kind="info">Чтобы отправить задачу в публичный банк, выберите для неё раздел и тему.</Alert>
      )}
      {staff && !mine && <MoveTask taskId={t.id} topicId={t.topic_id} onMoved={task.reload} />}

      <div className="flex flex-wrap gap-2 [&>button]:h-8 [&>button]:rounded-lg [&>button]:px-3 [&>button]:text-xs">
        {t.can_edit && (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Изменить
          </Button>
        )}
        {mine && (t.status === "private" || t.status === "rejected") && (
          <Button onClick={() => act(() => assessment.submitForReview(t.id))}>
            Отправить в публичный банк
          </Button>
        )}
        {mine && (t.status === "pending" || t.status === "published") && (
          <Button variant="secondary" onClick={() => act(() => assessment.unpublish(t.id))}>
            {t.status === "pending" ? "Отозвать с проверки" : "Снять с публикации"}
          </Button>
        )}
        {!mine && (teacher || staff) && t.options.every((o) => o.is_correct !== null) && (
          <Button
            variant="secondary"
            onClick={() =>
              act(async () =>
                router.push(
                  `/dashboard/${t.exam_items.length ? "exam-bank" : "tasks"}/${(await assessment.copy(t.id)).id}`,
                ),
              )
            }
          >
            Взять за основу
          </Button>
        )}
        {t.can_edit && (
          <Button
            variant="ghost"
            className="text-danger"
            onClick={() =>
              window.confirm("Удалить задачу?") &&
              act(async () => {
                await assessment.remove(t.id);
                router.replace(bank);
              })
            }
          >
            Удалить
          </Button>
        )}
      </div>

      <TaskWorkspace task={t} author={teacher || staff} teacher={teacher} />
    </div>
  );
}

/** Модератор переносит задачу в другую тему рубрикатора (например, при проверке). */
function MoveTask({
  taskId,
  topicId,
  onMoved,
}: {
  taskId: string;
  topicId: string | null;
  onMoved: () => void;
}) {
  const topics = useLoad(() => assessment.topics(), []);
  const [error, setError] = useState<string>();
  if (!topics.data) return null;
  return (
    <div className="max-w-md">
      {error && <Alert>{error}</Alert>}
      <TopicSelect
        rubric={buildRubric(topics.data)}
        value={topicId ?? ""}
        label="Тема в рубрикаторе"
        onChange={async (id) => {
          if (!id) return;
          setError(undefined);
          try {
            await assessment.moveTask(taskId, id);
            onMoved();
          } catch (e) {
            setError(errorText(e));
          }
        }}
      />
    </div>
  );
}
