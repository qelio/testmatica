"use client";

import { avatarTone } from "@/lib/avatar";
import {
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  Inbox,
  LibraryBig,
  MonitorUp,
  NotebookPen,
  Plus,
  School,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { NotificationRow } from "@/components/notifications";
import { Alert } from "@/components/ui";
import { assessment, classroom, type Lesson, marketplace, type NotificationItem, schedule, type UserInfo } from "@/lib/api";
import { KIND_LABELS, summary } from "@/lib/assignments";
import { addDays, fmtDate, fmtDateTime, fmtTime, sameDay, startOfDay, unzoned, zoned } from "@/lib/dates";
import { useLoad } from "@/lib/hooks";

export type TeacherNotificationsProps = {
  items: NotificationItem[] | null;
  unread: number;
  error?: string;
  markAllRead: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
};

const QUICK_TOOLS = [
  { href: "/dashboard/tests/new", label: "Новый тест", icon: FilePlus2 },
  { href: "/dashboard/tasks", label: "Банк задач", icon: Boxes },
  { href: "/dashboard/journal", label: "Журнал", icon: NotebookPen },
  { href: "/dashboard/board", label: "Доска", icon: MonitorUp },
  { href: "/dashboard/library", label: "Библиотека", icon: LibraryBig },
  { href: "/dashboard/analytics", label: "Аналитика", icon: BarChart3 },
] as const;

/** Главная педагога: шапка дня, метрики, активные тесты, мини-неделя, классы, инструменты и уведомления. */
export function TeacherHome({
  user,
  notifications,
}: {
  user: UserInfo;
  notifications: TeacherNotificationsProps;
}) {
  const firstName = user.first_name || user.full_name;
  const initials = (user.full_name || firstName)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  // Занятия — с начала сегодняшнего дня (по часам пользователя) на неделю вперёд.
  const today = startOfDay(zoned(new Date()));
  const lessons = useLoad(() => schedule.lessons(unzoned(today), unzoned(addDays(today, 7))), []);
  const assignments = useLoad(() => assessment.assignments("teacher"), []);
  const requests = useLoad(() => schedule.requests(), []);
  const groups = useLoad(() => classroom.groups(false).catch(() => []), []);
  // Заявки учеников по предметам педагога (если у него нет анкеты репетитора — просто не показываем).
  const open = useLoad(() => marketplace.openRequests({}).catch(() => []), []);

  const [now, setNow] = useState(() => Date.now());
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [showAllNotifications, setShowAllNotifications] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const activeLessons = (lessons.data ?? []).filter(
    (l) => l.status === "scheduled" && new Date(l.ends_at).getTime() > now,
  );
  const todayLessons = activeLessons.filter((l) => sameDay(zoned(l.starts_at), today));
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i);
    const count = activeLessons.filter((l) => sameDay(zoned(l.starts_at), day)).length;
    return { index: i, day, count };
  });
  const visibleLessons =
    selectedDay === null
      ? activeLessons.slice(0, 5)
      : activeLessons.filter((l) => sameDay(zoned(l.starts_at), weekDays[selectedDay].day));

  const toReview = (assignments.data ?? [])
    .map((a) => ({ a, n: summary(a).toReview }))
    .filter((x) => x.n > 0);
  const totalToReview = toReview.reduce((s, x) => s + x.n, 0);

  // Активные (незакрытые) тесты — сначала те, что в работе или с ближайшим сроком.
  const activeAssignments = (assignments.data ?? [])
    .filter((a) => !a.closed)
    .slice(0, 5);

  const incoming = (requests.data ?? []).filter((r) => !r.requested_by_me);

  const nowDate = new Date(now);
  const greeting = getGreeting(nowDate.getHours());
  const todayLabel = capitalize(fmtDate(nowDate.toISOString(), { weekday: "long", day: "numeric", month: "long" }));
  const clockHm = fmtTime(nowDate.toISOString());

  const summaryParts: string[] = [];
  if (lessons.data) {
    summaryParts.push(
      todayLessons.length > 0 ? `${todayLessons.length} ${plural(todayLessons.length, "занятие", "занятия", "занятий")} сегодня` : "сегодня занятий нет",
    );
  }
  if (assignments.data) {
    summaryParts.push(
      totalToReview > 0
        ? `${totalToReview} ${plural(totalToReview, "работа ждёт", "работы ждут", "работ ждут")} проверки`
        : "все работы проверены",
    );
  }

  const visibleNotifications = showAllNotifications
    ? notifications.items
    : notifications.items?.slice(0, 4) ?? null;

  return (
    <div className="min-w-0 space-y-5">
      {/* Шапка дня с аватаром, датой и часами и главными действиями */}
      <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
          <Link
            href="/dashboard/account"
            title="Личный кабинет"
            className={`grid h-12 w-12 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full text-base font-semibold ${avatarTone(user.full_name)} ring-2 ring-line transition-transform hover:scale-105 sm:h-14 sm:w-14 sm:text-lg`}
          >
            {user.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.avatar_url} alt={user.full_name} className="h-full w-full object-cover" />
            ) : (
              initials
            )}
          </Link>
          <div className="min-w-0">
            <p className="text-xs font-medium text-fg-soft tabular-nums">
              {todayLabel} · {clockHm}
            </p>
            <h1 className="mt-0.5 text-xl leading-tight font-semibold tracking-tight sm:text-3xl">
              {greeting}, {firstName}!
            </h1>
            {summaryParts.length > 0 && (
              <p className="mt-1 text-xs text-fg-soft sm:text-sm">{capitalize(summaryParts.join(" · "))}</p>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:flex sm:flex-wrap sm:items-center lg:shrink-0">
          <Link
            href="/dashboard/assignments/new"
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-on-brand transition-colors hover:bg-brand-strong"
          >
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Назначить тест
          </Link>
          <Link
            href="/dashboard/schedule"
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium text-fg transition-colors hover:bg-muted"
          >
            <CalendarPlus size={16} strokeWidth={1.8} aria-hidden />
            Запланировать занятие
          </Link>
        </div>
      </section>

      {/* Компактные метрики */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        <MetricTile
          href="/dashboard/schedule"
          icon={CalendarClock}
          value={lessons.data ? todayLessons.length : null}
          label="занятий сегодня"
          tone="brand"
        />
        <MetricTile
          href="/dashboard/assignments"
          icon={ClipboardCheck}
          value={assignments.data ? totalToReview : null}
          label="работ ждут проверки"
          tone="tutor"
        />
        <MetricTile
          href="/dashboard/schedule"
          icon={ArrowLeftRight}
          value={requests.data ? incoming.length : null}
          label="предложений переноса"
          tone="school"
        />
        <MetricTile
          href="/dashboard/requests"
          icon={Inbox}
          value={open.data ? open.data.length : null}
          label="заявок учеников"
          tone="ok"
        />
      </div>

      {/* Основная бенто-сетка: 2/3 рабочая зона + 1/3 правая панель */}
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          {/* Ждут проверки — показываем первым, если есть непроверенные работы */}
          {toReview.length > 0 && (
            <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className="truncate font-semibold">Ждут вашей проверки</h2>
                  <span className="shrink-0 rounded-full bg-tutor/15 px-2 py-0.5 text-xs font-semibold text-tutor tabular-nums">
                    {totalToReview}
                  </span>
                </div>
                <Link href="/dashboard/assignments" className="shrink-0 cursor-pointer text-sm text-brand-text hover:underline">
                  Все тесты
                </Link>
              </div>
              <ul className="divide-y divide-line">
                {toReview.slice(0, 5).map(({ a, n }) => (
                  <li key={a.id}>
                    <Link
                      href={`/dashboard/assignments/${a.id}`}
                      className="group flex min-w-0 cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/70 sm:px-5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium group-hover:text-brand-text">{a.title}</span>
                        <span className="block truncate text-xs text-fg-soft">{a.target_title}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-tutor/15 px-2.5 py-0.5 text-xs font-semibold text-tutor tabular-nums">
                        {n} {plural(n, "работа", "работы", "работ")}
                      </span>
                      <ArrowUpRight size={16} className="shrink-0 text-fg-soft transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-fg" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Активные тесты с прогрессом выполнения */}
          <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
              <h2 className="truncate font-semibold">Активные тесты</h2>
              <Link href="/dashboard/assignments" className="shrink-0 cursor-pointer text-sm text-brand-text hover:underline">
                Все назначения
              </Link>
            </div>
            {!assignments.data ? (
              <p className="px-5 py-6 text-sm text-fg-soft">Загрузка…</p>
            ) : activeAssignments.length === 0 ? (
              <div className="flex flex-col items-start justify-between gap-3 px-5 py-5 sm:flex-row sm:items-center">
                <p className="text-sm text-fg-soft">Сейчас нет активных назначенных тестов.</p>
                <Link
                  href="/dashboard/assignments/new"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-muted"
                >
                  <Plus size={14} aria-hidden />
                  Назначить тест
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {activeAssignments.map((a) => {
                  const s = summary(a);
                  const pct = s.total > 0 ? Math.round((s.submitted / s.total) * 100) : 0;
                  return (
                    <li key={a.id}>
                      <Link
                        href={`/dashboard/assignments/${a.id}`}
                        className="group block cursor-pointer px-4 py-3.5 transition-colors hover:bg-muted/60 sm:px-5"
                      >
                        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <div className="min-w-0">
                            <p className="truncate font-medium group-hover:text-brand-text">{a.title}</p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-soft">
                              <span>{a.target_title}</span>
                              <span>·</span>
                              <span>{KIND_LABELS[a.kind]}</span>
                              {a.deadline && (
                                <>
                                  <span>·</span>
                                  <span className={a.overdue ? "text-danger" : ""}>
                                    до {fmtDateTime(a.deadline)}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                            {s.inProgress > 0 && (
                              <span className="rounded-full bg-brand/12 px-2 py-0.5 text-[11px] font-medium text-brand-text">
                                решают: {s.inProgress}
                              </span>
                            )}
                            {s.toReview > 0 && (
                              <span className="rounded-full bg-tutor/15 px-2 py-0.5 text-[11px] font-medium text-tutor">
                                проверить: {s.toReview}
                              </span>
                            )}
                            <span className="text-xs font-medium text-fg-soft tabular-nums">
                              {s.submitted}/{s.total}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2.5 flex items-center gap-3">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-brand transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {s.avg !== null && (
                            <span className="shrink-0 text-[11px] text-fg-soft tabular-nums">ср. {s.avg}%</span>
                          )}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Мини-неделя + ближайшие занятия */}
          <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
              <h2 className="truncate font-semibold">Ближайшие занятия</h2>
              <Link href="/dashboard/schedule" className="shrink-0 cursor-pointer text-sm text-brand-text hover:underline">
                Расписание
              </Link>
            </div>
            <div className="border-b border-line/70 px-2.5 py-2.5 sm:px-4 sm:py-3">
              <div className="grid grid-cols-7 gap-1">
                {weekDays.map(({ index, day, count }) => {
                  const isToday = index === 0;
                  const isSelected = selectedDay === index;
                  return (
                    <button
                      key={index}
                      type="button"
                      onClick={() => setSelectedDay(isSelected ? null : index)}
                      className={`flex cursor-pointer flex-col items-center rounded-xl py-1.5 text-center transition-colors sm:py-2 ${
                        isSelected
                          ? "bg-brand text-on-brand"
                          : isToday
                            ? "bg-brand/12 text-brand-text hover:bg-brand/20"
                            : "text-fg hover:bg-muted"
                      }`}
                    >
                      <span className={`text-[10px] uppercase sm:text-[11px] ${isSelected ? "text-on-brand/80" : "text-fg-soft"}`}>
                        {fmtDate(day.toISOString(), { weekday: "short" })}
                      </span>
                      <span className="mt-0.5 text-xs font-semibold tabular-nums sm:text-sm">{day.getDate()}</span>
                      <span
                        className={`mt-1 h-1.5 w-1.5 rounded-full ${
                          count > 0 ? (isSelected ? "bg-on-brand" : "bg-brand") : "bg-transparent"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
            {!lessons.data ? (
              <p className="px-5 py-6 text-sm text-fg-soft">Загрузка…</p>
            ) : visibleLessons.length === 0 ? (
              <div className="flex flex-col items-start justify-between gap-3 px-5 py-5 sm:flex-row sm:items-center">
                <p className="text-sm text-fg-soft">
                  {selectedDay === null ? "На этой неделе занятий нет." : "В этот день занятий нет."}
                </p>
                <div className="flex items-center gap-2">
                  {selectedDay !== null && (
                    <button
                      type="button"
                      onClick={() => setSelectedDay(null)}
                      className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium text-brand-text hover:bg-muted"
                    >
                      Показать всю неделю
                    </button>
                  )}
                  <Link
                    href="/dashboard/schedule"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-muted"
                  >
                    <CalendarPlus size={14} aria-hidden />
                    Запланировать
                  </Link>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {visibleLessons.map((l) => (
                  <LessonRow key={l.id} lesson={l} today={today} now={now} />
                ))}
              </ul>
            )}
          </section>

          {/* Мои классы и группы */}
          {groups.data && groups.data.length > 0 && (
            <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
                <h2 className="truncate font-semibold">Классы и группы</h2>
                <Link href="/dashboard/groups" className="shrink-0 cursor-pointer text-sm text-brand-text hover:underline">
                  Все ({groups.data.length})
                </Link>
              </div>
              <div className="grid gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3">
                {groups.data.slice(0, 6).map((g) => (
                  <Link
                    key={g.id}
                    href={`/dashboard/groups/${g.id}`}
                    className="group flex cursor-pointer items-start gap-2.5 rounded-xl border border-line/80 bg-surface p-3 transition-colors hover:border-brand/40 hover:bg-muted/50"
                  >
                    <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted text-fg-soft group-hover:bg-brand/12 group-hover:text-brand-text">
                      {g.kind === "class" ? <School size={16} strokeWidth={1.8} /> : <Users size={16} strokeWidth={1.8} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium group-hover:text-brand-text">{g.title}</span>
                      <span className="block truncate text-xs text-fg-soft">
                        {g.student_count} {plural(g.student_count, "ученик", "ученика", "учеников")}
                        {g.subject ? ` · ${g.subject}` : ""}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Правая колонка: инструменты и компактные уведомления */}
        <div className="min-w-0 space-y-5 lg:col-span-4">
          <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface p-4">
            <h2 className="px-1 text-sm font-semibold">Инструменты</h2>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {QUICK_TOOLS.map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className="group flex cursor-pointer items-center gap-2 rounded-xl border border-line/80 bg-surface px-2.5 py-2.5 text-xs font-medium text-fg transition-colors hover:border-brand/40 hover:bg-muted/60 sm:gap-2.5 sm:px-3 sm:text-sm"
                >
                  <Icon size={16} strokeWidth={1.8} className="shrink-0 text-fg-soft group-hover:text-brand-text" aria-hidden />
                  <span className="truncate">{label}</span>
                </Link>
              ))}
            </div>
          </section>

          {toReview.length === 0 && assignments.data && (
            <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 text-sm">
              <CheckCircle2 size={18} className="shrink-0 text-ok" aria-hidden />
              <span className="text-fg-soft">Все сданные работы проверены</span>
            </div>
          )}

          {/* Компактные уведомления */}
          <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
              <h2 className="text-sm font-semibold">
                Уведомления
                {notifications.unread > 0 && (
                  <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-[11px] font-medium text-on-brand">
                    {notifications.unread}
                  </span>
                )}
              </h2>
              {notifications.unread > 0 && (
                <button
                  type="button"
                  className="cursor-pointer text-xs text-brand-text hover:underline"
                  onClick={() => void notifications.markAllRead()}
                >
                  Прочитать все
                </button>
              )}
            </div>
            {notifications.error && (
              <div className="p-4">
                <Alert>{notifications.error}</Alert>
              </div>
            )}
            {visibleNotifications === null && !notifications.error && (
              <p className="px-4 py-5 text-sm text-fg-soft">Загрузка…</p>
            )}
            {visibleNotifications?.length === 0 && (
              <p className="px-4 py-5 text-sm text-fg-soft">Пока нет уведомлений</p>
            )}
            {visibleNotifications && visibleNotifications.length > 0 && (
              <ul className="divide-y divide-line">
                {visibleNotifications.map((n) => (
                  <NotificationRow key={n.id} n={n} onOpen={() => void (n.read_at || notifications.markRead(n.id))} />
                ))}
              </ul>
            )}
            {notifications.items && notifications.items.length > 4 && (
              <div className="border-t border-line px-4 py-2.5 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllNotifications((v) => !v)}
                  className="cursor-pointer text-xs font-medium text-brand-text hover:underline"
                >
                  {showAllNotifications ? "Свернуть" : `Показать все (${notifications.items.length})`}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

const TONES = {
  brand: { text: "text-brand-text", icon: "bg-brand/12 text-brand-text" },
  tutor: { text: "text-tutor", icon: "bg-tutor/12 text-tutor" },
  school: { text: "text-school", icon: "bg-school/12 text-school" },
  ok: { text: "text-ok", icon: "bg-ok/12 text-ok" },
} as const;

function MetricTile({
  href,
  icon: Icon,
  value,
  label,
  tone,
}: {
  href: string;
  icon: typeof CalendarClock;
  value: number | null;
  label: string;
  tone: keyof typeof TONES;
}) {
  const active = Boolean(value && value > 0);
  return (
    <Link
      href={href}
      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-line bg-surface px-3 py-3 transition-colors hover:border-brand/50 sm:gap-3.5 sm:px-4 sm:py-3.5"
    >
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition-colors sm:h-10 sm:w-10 ${
          active ? TONES[tone].icon : "bg-muted text-fg-soft group-hover:text-fg"
        }`}
      >
        <Icon size={17} strokeWidth={1.85} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-xl leading-tight font-semibold tabular-nums sm:text-2xl ${active ? TONES[tone].text : "text-fg-soft"}`}>
          {value ?? "…"}
        </span>
        <span className="block text-[11px] leading-tight text-fg-soft sm:text-xs">{label}</span>
      </span>
    </Link>
  );
}

function LessonRow({ lesson, today, now }: { lesson: Lesson; today: Date; now: number }) {
  // Комната педагогу открыта за 30 минут до начала.
  const live = new Date(lesson.starts_at).getTime() <= now + 30 * 60_000;
  const day = zoned(lesson.starts_at);
  const when = sameDay(day, today)
    ? "сегодня"
    : sameDay(day, addDays(today, 1))
      ? "завтра"
      : fmtDate(lesson.starts_at, { weekday: "short", day: "numeric", month: "short" });
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <span className="w-16 shrink-0 text-sm sm:w-20">
        <span className="block font-semibold tabular-nums">{fmtTime(lesson.starts_at)}</span>
        <span className="block text-xs text-fg-soft">{when}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{lesson.title}</span>
        <span className="block truncate text-xs text-fg-soft">
          {[lesson.subject, lesson.topic, `${lesson.duration_min} мин`].filter(Boolean).join(" · ")}
        </span>
      </span>
      {live && (
        <Link
          href={`/room/${lesson.id}`}
          className="shrink-0 cursor-pointer rounded-xl bg-brand px-3 py-1.5 text-sm font-medium text-on-brand hover:bg-brand-strong"
        >
          Войти
        </Link>
      )}
    </li>
  );
}

function getGreeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  return "Добрый вечер";
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
