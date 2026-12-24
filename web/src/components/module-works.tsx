"use client";

import { Eye, Link2, Plus, Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, Modal, Select } from "@/components/ui";
import { assessment, type CourseTest, type TestVisibility } from "@/lib/api";
import { fmtLimit, lastAttempt, studentStatus } from "@/lib/assignments";
import { useAuth } from "@/lib/auth";
import { fmtDateTime } from "@/lib/dates";
import { ModuleMenu, iconButton, menuRow, tableStyle } from "./module-menu";
import { errorText, useLoad } from "@/lib/hooks";

const VISIBILITY: Record<TestVisibility, { label: string; tone: "ok" | "brand" | "neutral" }> = {
  public: { label: "публичный", tone: "ok" },
  teachers: { label: "для педагогов", tone: "brand" },
  private: { label: "личный", tone: "neutral" },
};
const ORDER: TestVisibility[] = ["public", "teachers", "private"];

/** Тесты под модулем курса (решения №43, 44, 46).
 *  Ученикам — публичные тесты автора курса (проходят сами) и работы по теме от их педагога.
 *  Педагогам — тесты автора курса, принятые с курсом (публичные и «для педагогов»), и свои личные — с кнопкой «Назначить». */
export function ModuleWorks({ moduleId, courseId, onClose }: { moduleId: string; courseId: string; onClose: () => void }) {
  const { status, user } = useAuth();
  const signedIn = status === "authenticated";
  // Тесты к модулю ведут педагоги и штатные редакторы библиотеки (модератор, администратор); назначают — педагоги.
  const teacher = !!user?.roles.some((r) => r === "teacher" || r === "moderator" || r === "admin");
  const canAssign = !!user?.roles.includes("teacher");
  // Модератор проверяет курс вместе с тестами автора — видит и ещё не принятые (новые и изменённые).
  const moderator = !!user?.roles.some((r) => r === "moderator" || r === "admin");
  const shared = useLoad(() => assessment.courseTests(moduleId, signedIn, moderator), [moduleId, signedIn, moderator]);
  const mine = useLoad(() => (signedIn && teacher ? assessment.tests(moduleId) : Promise.resolve([])), [moduleId, signedIn, teacher]);
  const works = useLoad(
    () => (signedIn && !teacher ? assessment.assignments("student", { module_id: moduleId }) : Promise.resolve([])),
    [moduleId, signedIn, teacher],
  );
  const [attach, setAttach] = useState(false);

  if (teacher) {
    // Свои тесты — с состоянием проверки; тесты автора курса — только принятые.
    const ownIds = new Set(mine.data?.map((t) => t.id));
    const rows = [
      ...(mine.data ?? []).map((t) => ({
        limit: fmtLimit(t),
        meta: [t.subject_name, t.grade_level && t.grade_level + " кл."].filter(Boolean).join(" · "),
        id: t.id,
        title: t.title,
        tasks: t.tasks_count,
        points: t.max_score,
        visibility: t.visibility ?? "private",
        note:
          t.visibility === "private" || !t.visibility
            ? null
            : t.pending
              ? "изменения на проверке"
              : t.published
                ? null
                : "появится после проверки курса",
      })),
      ...(shared.data ?? [])
        .filter((t) => !ownIds.has(t.id))
        .map((t) => ({
          limit: fmtLimit(t),
          meta: t.description,
          id: t.id,
          title: t.title,
          tasks: t.tasks_count,
          points: t.max_score,
          visibility: t.visibility as TestVisibility,
          note: t.review === "new" ? "новый тест — проверяется вместе с курсом" : t.review === "changed" ? "изменения автора — проверяются вместе с курсом" : null,
        })),
    ].sort((a, b) => ORDER.indexOf(a.visibility) - ORDER.indexOf(b.visibility));

    const actions = <ModuleMenu label="Действия с тестами">
      <Link href={`/dashboard/tests/new?course=${courseId}&module=${moduleId}`} className={menuRow}><Plus size={15}/>Новый тест к теме</Link>
      <button className={menuRow} onClick={() => setAttach(true)}><Link2 size={15}/>Привязать готовый тест</button>
    </ModuleMenu>;
    return <Modal open compact wide title="Тесты по теме" onClose={onClose} actions={actions}>
      {attach && <AttachTest moduleId={moduleId} onClose={() => setAttach(false)} onAttached={mine.reload}/>}
      {(mine.error || shared.error) && <Alert>{mine.error || shared.error}</Alert>}
      <div className="max-h-[60dvh] overflow-auto rounded-lg border border-line">
        <table className={tableStyle}>
          <thead><tr><th>Тест</th><th>Доступ</th><th>Заданий</th><th>Баллов</th><th>Время</th><th><span className="sr-only">Действия</span></th></tr></thead>
          <tbody>{rows.map(t => {
            const href = "/dashboard/tests/" + t.id;
            return <tr key={t.id}>
              <td className="min-w-36"><Link href={href} className="font-medium [overflow-wrap:anywhere] hover:underline">{t.title}</Link>
                {t.meta && <p className="line-clamp-2 text-xs text-fg-soft" title={t.meta}>{t.meta}</p>}
                {t.note && <p className="text-xs text-fg-soft">{t.note}</p>}
              </td>
              <td className="whitespace-nowrap"><Badge tone={VISIBILITY[t.visibility].tone}>{VISIBILITY[t.visibility].label}</Badge></td>
              <td>{t.tasks}</td><td>{t.points}</td><td className="whitespace-nowrap text-xs">{t.limit || "Без лимита"}</td>
              <td><div className="flex justify-end">
                <Link href={href} className={iconButton} title="Просмотреть" aria-label={`Просмотреть «${t.title}»`}><Eye size={16}/></Link>
                {canAssign && t.tasks > 0 && <Link href={`/dashboard/assignments/new?test=${t.id}&module=${moduleId}`}
                  className={iconButton} title="Назначить" aria-label={`Назначить «${t.title}»`}><Send size={15}/></Link>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
        {!rows.length && <p className="p-3 text-fg-soft">{mine.data && shared.data ? "Тестов пока нет. Создайте или привяжите тест через меню вверху." : "Загрузка…"}</p>}
      </div>
    </Modal>;
  }

  const assigned = works.data ?? [];
  const open = shared.data ?? [];
  return <Modal open compact wide title="Тесты и практические работы" onClose={onClose}>
    {(works.error || shared.error) && <Alert>{works.error || shared.error}</Alert>}
    {!assigned.length && !open.length ? <p className="text-fg-soft">{works.data && shared.data ? "Доступных тестов пока нет" : "Загрузка…"}</p> :
      <div className="max-h-[60dvh] overflow-auto rounded-lg border border-line">
        <table className={tableStyle}>
          <thead><tr><th>Тест</th><th>Статус</th><th>Действия</th></tr></thead>
          <tbody>
            {assigned.map(a => {
              const st = studentStatus(a, a.students[0]);
              return <tr key={a.id}>
                <td>{a.title}<p className="text-xs text-fg-soft">{a.teacher_name}{a.deadline && !a.closed && " · до " + fmtDateTime(a.deadline)}</p></td>
                <td><Badge tone={st.tone}>{st.text}</Badge></td>
                <td><Link className="text-brand-text hover:underline" href={`/dashboard/assignments/${a.id}`}>Открыть</Link></td>
              </tr>;
            })}
            {open.map(t => <SelfRow key={t.id} test={t} signedIn={signedIn} onChanged={shared.reload}/>)}
          </tbody>
        </table>
      </div>}
  </Modal>;
}

function AttachTest({ moduleId, onAttached, onClose }: { moduleId: string; onAttached: () => Promise<void>; onClose: () => void }) {
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const tests = useLoad(() => assessment.tests(), []);
  const options = tests.data?.filter(t => !t.shared_with_me && !t.module && !t.pending);
  return <div className="mb-3 space-y-2 rounded-lg border border-line p-2.5 [&_button]:h-8! [&_button]:text-xs! [&_select]:h-8 [&_select]:text-[13px]">
    {!tests.data ? "Загрузка…" : options?.length ? <Select label="Мои тесты без привязки" value={id} onChange={e => setId(e.target.value)}>
      <option value="">Выберите тест</option>
      {options.map(t => <option key={t.id} value={t.id}>{t.title} · {t.grade_level ? t.grade_level + " кл." : "без класса"} · заданий {t.tasks_count}</option>)}
    </Select> : <p className="text-sm text-fg-soft">Нет свободных тестов. Перенести тест из другого модуля можно в настройках теста.</p>}
    {(error || tests.error) && <Alert>{error || tests.error}</Alert>}
    <div className="flex gap-2">
      <Button disabled={!id} loading={busy} onClick={async () => {
        setBusy(true);
        setError(undefined);
        try {
          await assessment.attachTest(id, moduleId);
          await onAttached();
          setId("");
          onClose();
        } catch (e) { setError(errorText(e)); }
        finally { setBusy(false); }
      }}>Привязать</Button>
      <Button variant="secondary" disabled={busy} onClick={onClose}>Отмена</Button>
    </div>
  </div>;
}

function SelfRow({ test, signedIn, onChanged }: { test: CourseTest; signedIn: boolean; onChanged: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const a = test.self_assignment;
  const row = a?.students[0];
  const inProgress = lastAttempt(row)?.status === "in_progress";
  const st = a ? studentStatus(a, row) : null;

  async function go() {
    setBusy(true);
    setError(undefined);
    try {
      const attempt = await assessment.startSelf(test.id);
      router.push(`/dashboard/attempts/${attempt.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
      onChanged();
    }
  }

  return <tr>
    <td>{test.title}<p className="text-xs text-fg-soft">Заданий {test.tasks_count} · {test.max_score} б. · {fmtLimit(test) || "Без лимита"}</p></td>
    <td>{st && row?.attempts.length ? <Badge tone={st.tone}>{st.text}</Badge> : "Самостоятельно"}</td>
    <td>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {a && row?.attempts.some(t => t.status === "submitted") && <Link href={`/dashboard/assignments/${a.id}`} className="text-brand-text hover:underline">Мои попытки</Link>}
        {signedIn ? <Button onClick={go} loading={busy} disabled={!test.tasks_count} className="h-8! text-xs!">
          {inProgress ? "Продолжить" : row?.attempts.length ? "Пройти ещё раз" : "Пройти"}
        </Button> : <Link href="/login">Войти</Link>}
      </div>
      {error && <Alert>{error}</Alert>}
    </td>
  </tr>;
}
