"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode } from "react";
import { Target, ClipboardList, Plus, ChartColumn, UsersRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { assessment, classroom, api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import { ClassWorkspace } from "./class-profile";
import { Solutions, StudentDirectory } from "./history";
import { MyTraining, TrainingHistory } from "./practice-history";
import { PracticeDirectory } from "./practice";
import { examUrl, selectionFrom, type ExamParams } from "./exam-links";
import { box, button, field } from "./types";
import type { Person } from "./class-data";

const teacherLinks = [
  ["training", "Мои работы", ClipboardList, "/demo-learning/practice/history"],
  ["practice", "Создать работу", Plus, "/demo-learning/practice"],
  ["class", "Аналитика класса", ChartColumn, "/demo-learning/class"],
  ["student", "Ученики", UsersRound, "/demo-learning"],
] as const;
const studentLinks = [
  ["training", "Назначенные тесты", ClipboardList, "/demo-learning/practice/student"],
  ["student", "Решения и прогноз", ChartColumn, "/demo-learning"],
] as const;

export function ExamFrame({
  teacher,
  view,
  children,
  demo = false,
  filters,
  group,
  exam,
}: {
  teacher: boolean;
  view: string;
  children: ReactNode;
  demo?: boolean;
  filters?: ReactNode;
  group?: string;
  exam?: string;
}) {
  return (
    <div className="mx-auto min-w-0 max-w-[1600px] space-y-3 pb-6 text-xs text-fg">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line pb-2">
        <h1 className="flex items-center gap-2 whitespace-nowrap text-base font-semibold">
          <Target className="text-brand-text" size={19} />
          ЕГЭ и ОГЭ
        </h1>
        <nav className="flex flex-wrap gap-1" aria-label="Разделы подготовки">
          {(teacher ? teacherLinks : studentLinks).map(([id, label, Icon, path]) => (
            <Link
              key={id}
              href={demo ? path : examUrl(id, group, exam)}
              onClick={id === view ? (event) => event.preventDefault() : undefined}
              aria-current={id === view ? "page" : undefined}
              className={
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 font-medium " +
                (id === view ? "bg-brand text-on-brand" : "text-fg-soft hover:bg-surface hover:text-fg")
              }
            >
              <Icon size={15} />
              {label}
            </Link>
          ))}
        </nav>
        {demo && <span className="text-fg-soft">Демонстрационные данные</span>}
        {filters}
      </header>
      {children}
    </div>
  );
}

function TeacherSpace(props: ExamParams) {
  const { groupId, examId } = props;
  const view = teacherLinks.find(([v]) => v === props.view)?.[0] ?? "training";
  const router = useRouter();
  const options = useLoad(() => Promise.all([classroom.groups(), assessment.exams()]));
  if (!options.data || options.error)
    return (
      <p role="status">
        {options.error || "Загружаем классы и экзамены…"}{" "}
        {options.error && (
          <button className={button} onClick={options.reload}>
            Повторить
          </button>
        )}
      </p>
    );
  const [groups, exams] = options.data;
  const all = view === "training";
  const group = groups.find((g) => g.id === groupId) ?? (!all && !groupId ? groups[0] : undefined);
  const exam =
    exams.find((e) => e.id === examId) ??
    (!all && !examId
      ? (exams.find((e) => e.kind === "ege" && e.subject_name === "Информатика") ?? exams[0])
      : undefined);
  const selection = selectionFrom(props);
  const guided = view === "practice" && !!selection;
  const filters = (
    <div className="ml-auto flex max-w-full flex-wrap gap-1.5">
      <select
        disabled={guided}
        aria-label="Класс"
        value={group?.id ?? ""}
        className={field + " sm:max-w-52"}
        onChange={(e) => router.replace(examUrl(view, e.target.value, exam?.id))}
      >
        {(all || !group) && <option value="">{all ? "Все классы" : "Выберите класс"}</option>}
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.title}
          </option>
        ))}
      </select>
      <select
        disabled={guided}
        aria-label="Экзамен"
        value={exam?.id ?? ""}
        className={field + " sm:max-w-60"}
        onChange={(e) => router.replace(examUrl(view, group?.id, e.target.value))}
      >
        {(all || !exam) && <option value="">{all ? "Все экзамены" : "Выберите экзамен"}</option>}
        {exams.map((e) => (
          <option key={e.id} value={e.id}>
            {e.title}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <ExamFrame teacher view={view} filters={filters} group={group?.id} exam={exam?.id}>
      {guided && (
        <Link
          className="inline-block text-fg-soft hover:text-brand-text"
          href={examUrl("practice", group?.id, exam?.id)}
        >
          Сбросить подбор и сменить класс или экзамен
        </Link>
      )}
      {(groupId && !group) || (examId && !exam) || selection === null ? (
        <p className={box + " p-4"}>
          Параметры работы недоступны.{" "}
          <Link className="text-brand-text" href={examUrl(view)}>
            Выбрать заново
          </Link>
        </p>
      ) : all ? (
        <TrainingHistory key={group?.id + "|" + exam?.id} group={group?.id ?? ""} exam={exam?.id ?? ""} />
      ) : !group || !exam ? (
        <p className={box + " p-4"}>Нужны активный класс и экзамен в каталоге.</p>
      ) : view === "practice" ? (
        <PracticeDirectory
          key={JSON.stringify([group.id, exam.id, selection])}
          externalFilters
          groupId={group.id}
          examId={exam.id}
          selection={selection}
        />
      ) : view === "class" ? (
        <ClassView key={group.id + exam.id} group={group.id} exam={exam.id} />
      ) : (
        <StudentDirectory key={group.id + exam.id} groupId={group.id} examId={exam.id} />
      )}
    </ExamFrame>
  );
}

function ClassView({ group, exam }: { group: string; exam: string }) {
  const { data, error, reload } = useLoad(() => api<Person[]>("/api/analytics/classes"));
  if (!data || error)
    return (
      <p>
        {error || "Загружаем работы…"}{" "}
        {error && (
          <button className={button} onClick={reload}>
            Повторить
          </button>
        )}
      </p>
    );
  const current = data.find((g) => g.id === group);
  if (!current)
    return (
      <p className={box + " p-4"}>
        У класса ещё нет работ.{" "}
        <Link className="font-medium text-brand-text" href={examUrl("practice", group, exam)}>
          Создать первую работу →
        </Link>
      </p>
    );
  return <ClassWorkspace current={current} groups={data} examId={exam} />;
}

export function ExamSpace(props: ExamParams) {
  const { user, activeRole } = useAuth();
  if (!user) return null;
  if (activeRole !== "student" && user.roles.includes("teacher"))
    return <TeacherSpace key={user.id} {...props} />;
  const page = props.view === "student" ? "student" : "training";
  return (
    <ExamFrame key={user.id} teacher={false} view={page}>
      {page === "training" ? <MyTraining embedded /> : <Solutions examsOnly />}
    </ExamFrame>
  );
}
