"use client";
import { PracticeDirectory } from "./practice";
import { ResultPane, type ResultCell, type Repeat } from "./practice-results";
import { useState } from "react";
import Link from "next/link";
import { ChevronRight, ClipboardList, RotateCw, UsersRound } from "lucide-react";
import { api, assessment, classroom } from "@/lib/api";
import { fmtDateTime } from "@/lib/dates";
import { studentStatus, KIND_LABELS } from "@/lib/assignments";
import { useLoad } from "@/lib/hooks";
import { Badge } from "@/components/ui";
import { Pager } from "@/components/pager";
import { box, button, field, picked } from "./types";

export type TrainingBatch = {
  results?: ResultCell[];
  id: string;
  exam: string | null;
  exam_id: string;
  group: string;
  group_id: string;
  created_at: string;
  kind: "test" | "homework";
  parts: {
    number?: number | null;
    id: string;
    title: string;
    closed: boolean;
    deadline: string | null;
    students: { name: string; variant: number | null; submitted: boolean; checked: boolean }[];
  }[];
};
const pageSize = 10;

function HistoryRows({
  repeat,
  group,
  exam,
  page,
  move,
}: {
  group: string;
  repeat: (choice: Repeat) => void;
  exam: string;
  page: number;
  move: (n: number) => void;
}) {
  const params = new URLSearchParams({ offset: String(pageSize * page), limit: String(pageSize + 1) });
  if (group) params.set("group", group);
  if (exam) params.set("exam", exam);
  const { data, error, reload } = useLoad(() =>
    api<TrainingBatch[]>("/api/assessment/practice-history?" + params),
  );
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button className={button} onClick={reload}>
          Обновить
        </button>
      </p>
    );
  if (!data) return <p>Загружаем выданные тренировки…</p>;
  return (
    <>
      <BatchList repeat={repeat} batches={data.slice(0, pageSize)} />
      <Pager page={page} hasNext={data.length > pageSize} onPage={move} />
    </>
  );
}

export function BatchList({
  batches,
  demo = false,
  repeat,
}: {
  batches: TrainingBatch[];
  demo?: boolean;
  repeat: (choice: Repeat) => void;
}) {
  const [active, open] = useState(demo ? batches[0]?.id : "");
  if (!batches.length)
    return (
      <p className={box + " p-5 text-fg-soft"}>
        Здесь появятся индивидуальные работы после выдачи. Каждая тренировка собрана в одну строку для всего
        класса.
      </p>
    );
  return (
    <section className={box + " divide-y divide-line"}>
      {batches.map((b) => {
        const recipients = b.parts.flatMap((p) => p.students);
        const submitted = recipients.filter((s) => s.submitted).length,
          checked = recipients.filter((s) => s.checked).length;
        const title = b.parts.length > 1 ? b.parts[0].title.replace(/ · \d+\/\d+$/, "") : b.parts[0].title;
        return (
          <details
            key={b.id}
            className="group"
            open={active === b.id}
            onToggle={(e) => {
              const opened = e.currentTarget.open;
              open((prev) => (opened ? b.id : prev === b.id ? "" : prev));
            }}
          >
            <summary className="grid cursor-pointer list-none items-center gap-x-3 gap-y-2 px-3 py-3 hover:bg-muted sm:grid-cols-[minmax(0,1.3fr)_minmax(150px,1fr)_138px_100px]">
              <div className="flex items-center gap-2">
                <ChevronRight className="shrink-0 text-brand-text group-open:rotate-90" size={15} />
                <div className="min-w-0">
                  <h3 className="truncate font-semibold" title={title}>
                    {title}
                  </h3>
                  <span className="text-[11px] text-fg-soft">
                    {fmtDateTime(b.created_at)} · {KIND_LABELS[b.kind]}
                  </span>
                </div>
              </div>
              <div className="min-w-0">
                <b>{b.group}</b>
                <div className="truncate text-[11px] text-fg-soft">{b.exam ?? "Экзамен из архива"}</div>
              </div>
              <div>
                <div className="flex justify-between gap-2 text-[11px]">
                  <span>Сдали</span>
                  <b>
                    {submitted} из {recipients.length}
                  </b>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-brand"
                    style={{ width: (100 * submitted) / Math.max(1, recipients.length) + "%" }}
                  />
                </div>
              </div>
              <span className="text-[11px] text-fg-soft">
                Проверено · <b>{checked}</b>
              </span>
            </summary>
            <div className="space-y-2 bg-muted/40 p-3">
              {active === b.id && <ResultPane batch={b} repeat={repeat} />}
              {b.parts.map((p, j) => (
                <div key={p.id} className={box + " p-2.5"}>
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="flex items-center gap-1">
                      <UsersRound size={13} />
                      Часть {p.number ?? j + 1} · {p.students.length} уч.
                    </b>
                    <span className="text-fg-soft">
                      {p.closed
                        ? "Завершена"
                        : p.deadline
                          ? "Сдать до " + fmtDateTime(p.deadline)
                          : "Без срока"}
                    </span>
                    {!demo && (
                      <Link
                        className="ml-auto font-medium text-brand-text hover:underline"
                        href={"/dashboard/assignments/" + p.id}
                      >
                        Открыть мониторинг →
                      </Link>
                    )}
                  </div>
                  <div className="mt-2 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
                    {p.students.map((s, k) => (
                      <div
                        key={k}
                        className="flex min-w-0 items-center gap-2 border-t border-line py-1 text-[11px]"
                      >
                        <span className="w-5 text-fg-soft">{s.variant ?? 1}.</span>
                        <span className="flex-1 truncate" title={s.name}>
                          {s.name}
                        </span>
                        <span
                          className={
                            s.checked ? "text-brand-text" : s.submitted ? "font-medium" : "text-fg-soft"
                          }
                        >
                          {s.checked ? "Проверено" : s.submitted ? "На проверке" : "Не сдано"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {!demo && (
                <Link
                  className={button + " inline-flex items-center gap-1"}
                  href={"/dashboard/exams?view=practice&examId=" + b.exam_id + "&groupId=" + b.group_id}
                >
                  <RotateCw size={13} />
                  Новая тренировка по результатам
                </Link>
              )}
            </div>
          </details>
        );
      })}
    </section>
  );
}

export function TrainingHistory() {
  const [follow, setFollow] = useState<Repeat | null>(null);
  const [page, move] = useState(0),
    [group, pick] = useState(""),
    [exam, choose] = useState("");
  const options = useLoad(() => Promise.all([classroom.groups(), assessment.exams()]));
  if (follow)
    return (
      <>
        <button className={button} onClick={() => setFollow(null)}>
          ← К выданным работам
        </button>
        <PracticeDirectory groupId={follow.group} examId={follow.exam} repeat={follow} />
      </>
    );
  return (
    <>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Выданные тренировки</h2>
        <select
          value={group}
          className={field}
          aria-label="Группа"
          onChange={(e) => {
            pick(e.target.value);
            move(0);
          }}
        >
          <option value="">Все группы</option>
          {options.data?.[0].map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
        <select
          value={exam}
          className={field}
          aria-label="Экзамен"
          onChange={(e) => {
            choose(e.target.value);
            move(0);
          }}
        >
          <option value="">Все экзамены</option>
          {options.data?.[1].map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        <Link href="/dashboard/exams?view=practice" className={picked}>
          Новая тренировка
        </Link>
      </header>
      {options.error && (
        <p role="alert">
          Фильтры недоступны.{" "}
          <button className={button} onClick={options.reload}>
            Повторить
          </button>
        </p>
      )}
      <HistoryRows
        repeat={setFollow}
        key={group + "|" + exam + "|" + page}
        group={group}
        exam={exam}
        page={page}
        move={move}
      />
    </>
  );
}

function Mine({ page, move }: { page: number; move: (n: number) => void }) {
  const { data, error, reload } = useLoad(() =>
    assessment.assignments("student", { modules: false, exam: true, offset: page * pageSize, limit: pageSize + 1 }),
  );
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button className={button} onClick={reload}>
          Обновить
        </button>
      </p>
    );
  if (!data) return <p>Загружаем тренировки…</p>;
  return (
    <>
      <StudentTrainings
        items={data.slice(0, pageSize).map((a) => ({
          id: a.id,
          title: a.title,
          kind: a.kind,
          teacher_name: a.teacher_name,
          tasks_count: a.tasks_count,
          deadline: a.deadline,
          status: studentStatus(a, a.students[0]),
        }))}
      />
      <Pager page={page} hasNext={data.length > pageSize} onPage={move} />
    </>
  );
}

export function MyTraining({embedded=false}:{embedded?:boolean}={}) {
  const [page, move] = useState(0);
  return (
    <>
      {!embedded && <h2 className="text-base font-semibold">Назначенные тесты ЕГЭ и ОГЭ</h2>}
      <Mine key={page} page={page} move={move} />
    </>
  );
}

type TrainingItem = {
  id: string;
  title: string;
  kind: keyof typeof KIND_LABELS;
  teacher_name: string;
  tasks_count: number;
  deadline: string | null;
  status: ReturnType<typeof studentStatus>;
};
export function StudentTrainings({ items, demo = false }: { items: TrainingItem[]; demo?: boolean }) {
  return (
    <section className={box + " divide-y divide-line"}>
      {!items.length && <p className="p-4">Здесь появятся варианты и тренировки ЕГЭ и ОГЭ, которые назначит педагог.</p>}
      {items.map((a) => {
        const content = (
          <>
            <ClipboardList size={17} className="shrink-0 text-brand-text" />
            <div className="mr-auto min-w-0 flex-1 wrap-anywhere">
              <b>{a.title}</b>
              <p className="mt-1 text-[11px] text-fg-soft">
                {KIND_LABELS[a.kind]} · {a.teacher_name} · Заданий {a.tasks_count}
                {a.deadline
                  ? " · Сдать до " +
                    (demo
                      ? new Date(a.deadline).toLocaleString("ru-RU", {
                          timeZone: "Europe/Moscow",
                          day: "numeric",
                          month: "long",
                          hour: "2-digit",
                          minute: "2-digit",
                        }) + " мск"
                      : fmtDateTime(a.deadline))
                  : ""}
              </p>
            </div>
            <Badge tone={a.status.tone}>{a.status.text}</Badge>
          </>
        );
        const style = "flex flex-wrap items-center gap-3 p-3";
        return demo ? (
          <div key={a.id} className={style}>
            {content}
          </div>
        ) : (
          <Link key={a.id} href={"/dashboard/assignments/" + a.id+"?exam=1"} className={style + " hover:bg-muted"}>
            {content}
            <ChevronRight size={14} />
          </Link>
        );
      })}
    </section>
  );
}
