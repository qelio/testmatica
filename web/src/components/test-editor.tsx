"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ExamChips } from "@/components/exams";
import { TaskNumber } from "@/components/task-number";
import { TaskPicker } from "@/components/task-picker";
import { PreviewToggle, TaskPreview } from "@/components/task-preview";
import { Alert, Badge, Button, Field, Select } from "@/components/ui";
import { assessment, type CodeCheckMode, content, type CourseSummary, type CourseTree, type Quiz, type QuizInput, type TaskSummary, type TaskType, type TimeMode } from "@/lib/api";
import type { ImportedTask } from "@/lib/imported-tasks";
import { useAuth } from "@/lib/auth";
import { themeLabel } from "@/lib/course-themes";
import { GRADE_LEVELS } from "@/lib/assignments";
import { TASK_TYPE_LABELS } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";

type Item = {
  task_id: string;
  points: number;
  solution_file: boolean;
  code_check: CodeCheckMode;
  title: string;
  task?: Pick<TaskSummary, "type" | "subject_id" | "subject_name"> & Partial<Pick<TaskSummary, "number" | "exam_items">>;
  type?: TaskType;
  exam?: boolean;
};

/** Как проверяется код в тесте (решение №49). */
const CODE_CHECKS: { value: CodeCheckMode; title: string; hint: string }[] = [
  { value: "after", title: "тесты после сдачи", hint: "Тесты прогоняются, когда ученик сдал работу" },
  { value: "live", title: "по кнопке «Проверить»", hint: "Ученик сам проверяет сколько угодно раз и видит, сколько тестов не прошло; в оценку — лучшая проверка" },
  { value: "manual", title: "проверяет педагог", hint: "Без тестов: ученик пишет код, вы проверяете вручную" },
];

/** К каким типам задач можно запросить файл с решением (решение №34). */
const SOLUTION_TYPES = new Set<TaskType>(["short", "choice"]);

const TEXTAREA =
  "w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[15px] outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

function isCode(item: Item): boolean {
  return (item.task?.type ?? item.type) === "code";
}

function canAskFile(item: Item): boolean {
  const type = item.task?.type ?? item.type;
  return !!item.exam || item.task?.exam_items?.length === 1 || (!!type && SOLUTION_TYPES.has(type));
}

/** Редактор теста: задачи из банка, баллы, порядок, перемешивание, таймер. Назначают тест в разделе «Назначение тестов».
 *  preset — новый тест со страницы модуля: сразу привязан к нему (решение №43). */
export function TestEditor({ test, preset, initialTasks = [] }: { test?: Quiz; preset?: { courseId: string; moduleId: string }; initialTasks?: ImportedTask[] }) {
  const router = useRouter();
  const [title, setTitle] = useState(test?.title ?? "");
  const [description, setDescription] = useState(test?.description ?? "");
  const [gradeLevel, setGradeLevel] = useState(test?.grade_level ? String(test.grade_level) : "");
  // Предмет (решение №59): по нему оценки идут в журнал предмета. Не выбран — самый частый у задач теста.
  const [subjectId, setSubjectId] = useState(test?.subject_id ?? "");
  const subjects = useLoad(() => content.subjects(), []);
  const [orderMode, setOrderMode] = useState(test?.order_mode ?? "fixed");
  const [shuffle, setShuffle] = useState(test?.shuffle_options ?? false);
  const [timeMode, setTimeMode] = useState<TimeMode>(test?.time_mode ?? "none");
  const [minutes, setMinutes] = useState(test?.time_limit_s ? test.time_limit_s / 60 : 20);
  const { user } = useAuth();
  // Привязка к модулю курса (по желанию): свои курсы и опубликованные в библиотеке (решение №44).
  const [courseId, setCourseId] = useState(test?.module?.course_id ?? preset?.courseId ?? "");
  const [moduleId, setModuleId] = useState(test?.module?.id ?? preset?.moduleId ?? "");
  const [shared, setShared] = useState(test?.shared ?? false);
  const mine = useLoad(() => content.myCourses(), []);
  const library = useLoad(() => content.catalog({}), []);
  const tree = useLoad(() => (courseId ? content.course(courseId, true) : Promise.resolve(null)), [courseId]);
  const courseAuthor = !!tree.data && tree.data.owner_id === user?.id;
  const [items, setItems] = useState<Item[]>(
    () =>
      test?.items.map((i) => ({
        task_id: i.task_id,
        points: i.points,
        solution_file: i.solution_file,
        code_check: i.code_check ?? "after",
        title: i.task.title,
        task: i.task,
      })) ?? initialTasks.map((task) => ({
        task_id: task.id, points: 1, solution_file: false, code_check: "after", title: task.title, task,
      })),
  );
  const [picking, setPicking] = useState(false);
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const toggleOpen = (id: string) =>
    setOpened((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [dirty, setDirty] = useState(!test);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const change = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setDirty(true);
  };
  const move = (i: number, j: number) =>
    change(setItems)(items.map((x, n) => (n === i ? items[j] : n === j ? items[i] : x)));

  const counts = new Map<string, number>();
  for (const i of items) if (i.task?.subject_id) counts.set(i.task.subject_id, (counts.get(i.task.subject_id) ?? 0) + 1);
  const fromTasks = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const subject = subjectId || fromTasks;
  const subjectName =
    subjects.data?.find((x) => x.id === subject)?.name ?? items.find((i) => i.task?.subject_id === subject)?.task?.subject_name ?? test?.subject_name ?? null;

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(undefined);
    const body: QuizInput = {
      title,
      description,
      grade_level: Number(gradeLevel),
      subject_id: subject || null,
      subject_name: subject ? subjectName : null,
      order_mode: orderMode,
      shuffle_options: shuffle,
      time_mode: timeMode,
      time_limit_s: timeMode === "none" ? null : Math.round(minutes * 60),
      module_id: moduleId || null,
      shared: shared && !!moduleId && courseAuthor,
      items: items.map((i) => ({
        task_id: i.task_id,
        points: i.points,
        solution_file: i.solution_file && canAskFile(i),
        code_check: isCode(i) ? i.code_check : "after",
      })),
    };
    try {
      const saved = test ? await assessment.updateTest(test.id, body) : await assessment.createTest(body);
      setDirty(false);
      if (!test) router.replace(`/dashboard/tests/${saved.id}`);
      else
        setItems(
          saved.items.map((i) => ({
            task_id: i.task_id,
            points: i.points,
            solution_file: i.solution_file,
            code_check: i.code_check ?? "after",
            title: i.task.title,
            task: i.task,
          })),
        );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const total = items.reduce((n, i) => n + i.points, 0);
  const hasManual = items.some((i) => i.task?.type === "long");
  const withFiles = items.some((i) => i.solution_file && canAskFile(i));

  return (
    <form className="space-y-6" onSubmit={save}>
      {error && <Alert>{error}</Alert>}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem_12rem]">
          <Field label="Название" required maxLength={200} value={title} onChange={(e) => change(setTitle)(e.target.value)} />
          <Select label="Предмет" required value={subject} onChange={(e) => change(setSubjectId)(e.target.value)}>
            <option value="">Выберите</option>
            {subject && subjects.data && !subjects.data.some((x) => x.id === subject) && <option value={subject}>{subjectName}</option>}
            {subjects.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          <Select label="Для какого класса" required value={gradeLevel} onChange={(e) => change(setGradeLevel)(e.target.value)}>
            <option value="">Выберите</option>
            {GRADE_LEVELS.map((g) => (
              <option key={g} value={g}>
                {g} класс
              </option>
            ))}
          </Select>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Описание для учеников</span>
          <textarea rows={2} maxLength={5000} className={TEXTAREA} value={description} onChange={(e) => change(setDescription)(e.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Порядок заданий" value={orderMode} onChange={(e) => change(setOrderMode)(e.target.value as "fixed" | "random")}>
            <option value="fixed">Как в списке</option>
            <option value="random">Случайный у каждого</option>
          </Select>
          <Select label="Ограничение времени" value={timeMode} onChange={(e) => change(setTimeMode)(e.target.value as TimeMode)}>
            <option value="none">Без таймера</option>
            <option value="total">На весь тест</option>
            <option value="per_task">На каждое задание</option>
          </Select>
          {timeMode !== "none" && (
            <Field
              label={timeMode === "total" ? "Минут на тест" : "Минут на задание"}
              type="number"
              min={0.5}
              max={360}
              step={0.5}
              required
              value={minutes}
              onChange={(e) => change(setMinutes)(Number(e.target.value))}
            />
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={shuffle} onChange={(e) => change(setShuffle)(e.target.checked)} className="h-4 w-4 accent-brand" />
          Перемешивать варианты ответа — у каждого ученика свой порядок
        </label>
        {timeMode === "per_task" && (
          <p className="text-xs text-fg-soft">Задания открываются по одному; к пройденному вернуться нельзя. Когда время выходит — открывается следующее.</p>
        )}
        <ModuleField
          mine={mine.data ?? []}
          library={library.data ?? []}
          extraCourse={test?.module && test.module.course_title ? { id: test.module.course_id, title: test.module.course_title } : null}
          courseId={courseId}
          tree={tree.data ?? null}
          moduleId={moduleId}
          onCourse={(id) => {
            change(setCourseId)(id);
            setModuleId("");
            setShared(false);
          }}
          onModule={change(setModuleId)}
        />
        {moduleId && courseAuthor && (
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 font-medium">Кто видит тест</legend>
            {(
              [
                [true, "Публичный", "Ученики видят его под модулем и проходят сами; педагоги назначают своим ученикам."],
                [false, "Для педагогов", "Проверочная или контрольная: видят и назначают все педагоги платформы, ученики — нет."],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={label} className="flex items-start gap-2">
                <input type="radio" name="test-visibility" checked={shared === value} onChange={() => change(setShared)(value)}
                  className="mt-0.5 h-4 w-4 accent-brand" />
                <span>
                  {label}
                  <span className="block text-xs text-fg-soft">{hint}</span>
                </span>
              </label>
            ))}
            <p className="text-xs text-fg-soft">
              Тест — часть курса: другим он виден после того, как модератор примет его вместе с курсом, а задачи из него станут
              публичными.
            </p>
          </fieldset>
        )}
        {moduleId && tree.data && !courseAuthor && (
          <p className="text-xs text-fg-soft">Личный тест к модулю чужого курса — его видите и назначаете только вы.</p>
        )}
        {test?.pending && (
          <Alert kind="info">
            Показаны изменения, которые ждут проверки модератора вместе с черновиком курса. Пока ученики и педагоги видят прежнюю
            версию теста. Отправить черновик — на странице курса.
          </Alert>
        )}
        {test && courseAuthor && !test.published && tree.data?.status === "published" && (
          <Alert kind="info">
            Тест появится у учеников и педагогов, когда модератор примет изменения курса: откройте курс → «Предложить изменения»
            → «Отправить изменения на проверку».
          </Alert>
        )}
        <p className="text-xs text-fg-soft">
          {moduleId && tree.data
            ? `Оформление для учеников — как у курса: «${themeLabel(tree.data.theme)}».`
            : "Оформление для учеников — обычное. Тесты, привязанные к модулю курса, оформляются как курс."}
        </p>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Задания</h2>
          <span className="text-sm text-fg-soft">
            {items.length} · всего баллов: {total}
          </span>
        </div>
        {items.length > 0 && (
          <ol className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {items.map((item, i) => (
              <li key={item.task_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                <span className="w-6 text-right text-sm text-fg-soft tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1 basis-60">
                  <span className="block truncate font-medium">
                    {item.task?.number != null && <TaskNumber n={item.task.number} />}
                    {item.title}
                  </span>
                  {item.task && (
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <Badge>{TASK_TYPE_LABELS[item.task.type]}</Badge>
                      <ExamChips labels={item.task.exam_items ?? []} />
                    </span>
                  )}
                </span>
                {canAskFile(item) && (
                  <label className="flex items-center gap-1.5 text-sm text-fg-soft" title="Ученик прикрепит фото или файл с ходом решения">
                    <input
                      type="checkbox"
                      checked={item.solution_file}
                      onChange={(e) => change(setItems)(items.map((x, n) => (n === i ? { ...x, solution_file: e.target.checked } : x)))}
                      className="h-4 w-4 accent-brand"
                    />
                    файл с решением{(item.exam || item.task?.exam_items?.length === 1) && " обязателен"}
                  </label>
                )}
                {isCode(item) && (
                  <label className="flex items-center gap-1.5 text-sm text-fg-soft" title={CODE_CHECKS.find((c) => c.value === item.code_check)?.hint}>
                    проверка
                    <select
                      value={item.code_check}
                      onChange={(e) =>
                        change(setItems)(items.map((x, n) => (n === i ? { ...x, code_check: e.target.value as CodeCheckMode } : x)))
                      }
                      className="h-9 rounded-lg border border-line bg-surface px-2 text-fg"
                      aria-label={`Как проверяется код в задании ${i + 1}`}
                    >
                      {CODE_CHECKS.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="flex items-center gap-1.5 text-sm text-fg-soft">
                  баллы
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={item.points}
                    onChange={(e) => change(setItems)(items.map((x, n) => (n === i ? { ...x, points: Math.max(1, Number(e.target.value)) } : x)))}
                    className="h-9 w-16 rounded-lg border border-line bg-surface px-2 text-fg"
                    aria-label={`Баллы за задание ${i + 1}`}
                  />
                </label>
                <PreviewToggle open={opened.has(item.task_id)} onToggle={() => toggleOpen(item.task_id)} />
                <span className="flex">
                  <button type="button" className="px-1.5 text-fg-soft hover:text-fg disabled:opacity-30" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Выше">
                    ↑
                  </button>
                  <button type="button" className="px-1.5 text-fg-soft hover:text-fg disabled:opacity-30" disabled={i === items.length - 1} onClick={() => move(i, i + 1)} aria-label="Ниже">
                    ↓
                  </button>
                  <button type="button" className="px-1.5 text-fg-soft hover:text-danger" onClick={() => change(setItems)(items.filter((_, n) => n !== i))} aria-label="Убрать из теста">
                    ✕
                  </button>
                </span>
                {opened.has(item.task_id) && (
                  <div className="w-full">
                    <TaskPreview taskId={item.task_id} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {hasManual && <p className="text-xs text-fg-soft">Развёрнутые ответы проверяете вы — итог и оценка появятся после проверки.</p>}
        {withFiles && (
          <p className="text-xs text-fg-soft">
            К отмеченным заданиям ученик прикрепит файл с решением. Ответы проверятся автоматически и ученик сразу увидит, какие верны, но итог и
            оценку он получит после вашей проверки — работа будет ждать её в «Назначении тестов».
          </p>
        )}
        {picking ? (
          <div className="space-y-2">
            <TaskPicker
              selected={null}
              autoOnly={false}
              exclude={items.map((i) => i.task_id)}
              onSelect={(id, taskTitle, type, exam) => change(setItems)([...items, { task_id: id, points: 1, solution_file: false, code_check: "after", title: taskTitle, type, exam }])}
            />
            <Button type="button" variant="ghost" onClick={() => setPicking(false)}>
              Готово
            </Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => setPicking(true)}>
            + Добавить задачи из банка
          </Button>
        )}
      </section>

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button type="submit" loading={busy} disabled={!dirty && !!test}>
          {test ? (dirty ? "Сохранить" : "Сохранено") : "Создать тест"}
        </Button>
        {test && !dirty && items.length > 0 && user?.roles.includes("teacher") && (
            <Link
              href={`/dashboard/assignments/new?test=${test.id}`}
              className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-muted"
            >
              Назначить…
            </Link>
        )}
        {test && dirty && <span className="self-center text-sm text-fg-soft">Сохраните изменения, чтобы назначить тест</span>}
        {test && test.assignments_count === 0 && (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto text-danger"
            onClick={async () => {
              if (!window.confirm("Удалить тест?")) return;
              try {
                await assessment.deleteTest(test.id);
                router.replace("/dashboard/tests");
              } catch (err) {
                setError(errorText(err));
              }
            }}
          >
            Удалить
          </Button>
        )}
      </div>
    </form>
  );
}

/** Тема курса библиотеки, к которой относится тест (решение №43): курс → модуль. По желанию. */
function ModuleField({
  mine,
  library,
  extraCourse,
  courseId,
  tree,
  moduleId,
  onCourse,
  onModule,
}: {
  mine: CourseSummary[];
  library: CourseSummary[];
  extraCourse: { id: string; title: string } | null;
  courseId: string;
  tree: CourseTree | null;
  moduleId: string;
  onCourse: (id: string) => void;
  onModule: (id: string) => void;
}) {
  // Свои курсы (в том числе черновики) и опубликованные чужие; привязанный курс могли снять — показываем его всё равно.
  const ownIds = new Set(mine.map((c) => c.id));
  const others = library.filter((c) => !ownIds.has(c.id));
  const known = extraCourse && !ownIds.has(extraCourse.id) && !others.some((c) => c.id === extraCourse.id) ? extraCourse : null;
  return (
    <div className="space-y-1.5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Курс (по желанию)" value={courseId} onChange={(e) => onCourse(e.target.value)}>
          <option value="">Без привязки к курсу</option>
          {known && <option value={known.id}>{known.title}</option>}
          {mine.length > 0 && (
            <optgroup label="Мои курсы">
              {mine.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Библиотека">
              {others.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        {courseId && (
          <Select label="Тема (модуль)" value={moduleId} onChange={(e) => onModule(e.target.value)}>
            <option value="">{tree ? "Выберите модуль" : "Загрузка…"}</option>
            {tree?.sections.map((s) => (
              <optgroup key={s.id} label={s.title}>
                {s.modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        )}
      </div>
      <p className="text-xs text-fg-soft">Тест появится на странице модуля в блоке «Тесты по теме» — там же кнопка «Назначить».</p>
    </div>
  );
}
