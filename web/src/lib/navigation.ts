// Разделы сайдбара по ролям (ТЗ, раздел 2).
// ready: false — раздел появится на следующих этапах, пока показывается как «скоро».

import type { LucideIcon } from "lucide-react";
import {
  Award,
  FlaskConical,
  ReceiptText,
  PenLine,
  BookOpen,
  CalendarClock,
  ChartLine,
  ChartNoAxesCombined,
  Network,
  CircleUserRound,
  Boxes,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  ContactRound,
  FileText,
  GraduationCap,
  Handshake,
  House,
  IdCard,
  Inbox,
  LayoutDashboard,
  LibraryBig,
  LifeBuoy,
  MonitorUp,
  Lightbulb,
  ListChecks,
  MessageSquare,
  NotebookPen,
  Scale,
  School,
  ScrollText,
  Search,
  Settings,
  Shapes,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tags,
  Target,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  Wallet,
} from "lucide-react";

export type NavItem = { title: string; href: string; icon: LucideIcon; ready: boolean; badge?: "chats" | "support" };

const DASHBOARD: NavItem = { title: "Дашборд", href: "/dashboard", icon: LayoutDashboard, ready: true };
const ACCOUNT: NavItem = { title: "Личный кабинет", href: "/dashboard/account", icon: IdCard, ready: true };
// В ТЗ чаты не перечислены среди разделов, но без пункта меню до них не добраться.
const CHATS: NavItem = { title: "Сообщения", href: "/dashboard/chats", icon: MessageSquare, ready: true, badge: "chats" };
// Пользователю — свои обращения (значок: есть непрочитанный ответ); поддержке — очередь (значок: ждут ответа).
const SUPPORT: NavItem = { title: "Поддержка", href: "/dashboard/support", icon: LifeBuoy, ready: true, badge: "support" };
const SUPPORT_QUEUE: NavItem = { title: "Обращения", href: "/dashboard/support", icon: LifeBuoy, ready: true, badge: "support" };
const soon = (title: string, href: string, icon: LucideIcon): NavItem => ({ title, href, icon, ready: false });

export type NavSection = { title: string | null; icon?: LucideIcon; items: NavItem[] };

const TOP: NavSection = { title: null, items: [DASHBOARD, CHATS] };

/** Разделы меню по ролям, сгруппированные по смыслу (подписи групп — как в школьных системах). */
export const NAV = {
  // Одно меню педагога: режимов «учитель/репетитор» нет — платно или бесплатно указывается у группы и ученика.
  teacher: [
    TOP,
    {
      title: "Мой день",
      icon: CalendarDays,
      items: [
        { title: "Расписание", href: "/dashboard/schedule", icon: CalendarClock, ready: true },
        { title: "Доски", href: "/dashboard/boards", icon: PenLine, ready: true },
        { title: "Показать на доске", href: "/dashboard/board", icon: MonitorUp, ready: true },
      ],
    },
    {
      title: "Ученики и коллеги",
      icon: Users,
      items: [
        { title: "Классы, группы, ученики", href: "/dashboard/groups", icon: School, ready: true },
        { title: "Мои коллеги", href: "/dashboard/colleagues", icon: Handshake, ready: true },
        { title: "Журнал", href: "/dashboard/journal", icon: NotebookPen, ready: true },
        { title: "Аналитика", href: "/dashboard/analytics", icon: ChartLine, ready: true },
      ],
    },
    {
      title: "Учебный процесс",
      icon: BookOpen,
      items: [
        { title: "Планирование (КТП)", href: "/dashboard/planning", icon: ClipboardList, ready: true },
        { title: "ЕГЭ и ОГЭ", href: "/dashboard/exams", icon: Target, ready: true },
        { title: "Тесты", href: "/dashboard/tests", icon: ListChecks, ready: true },
        { title: "Назначение тестов", href: "/dashboard/assignments", icon: ClipboardCheck, ready: true },
        { title: "Мои устройства", href: "/dashboard/compute-devices", icon: Network, ready: true },
        { title: "Уроки по модулям", href: "/dashboard/module-lessons", icon: ClipboardCheck, ready: true },
        { title: "Банк задач", href: "/dashboard/tasks", icon: Boxes, ready: true },
        { title: "Банк ЕГЭ и ОГЭ", href: "/dashboard/exam-bank", icon: Target, ready: true },
        { title: "Библиотека", href: "/dashboard/library", icon: LibraryBig, ready: true },
      ],
    },
    {
      title: "Репетиторство",
      icon: GraduationCap,
      items: [
        { title: "Профиль репетитора", href: "/dashboard/profile", icon: UserRound, ready: true },
        { title: "Заявки учеников", href: "/dashboard/requests", icon: Inbox, ready: true },
        { title: "Наборы в группы", href: "/dashboard/offers", icon: UsersRound, ready: true },
      ],
    },
    {
      title: "Аккаунт",
      icon: CircleUserRound,
      items: [
        { title: "Подписка", href: "/dashboard/subscription", icon: Sparkles, ready: true },
        soon("Финансы и баланс", "/dashboard/finance", Wallet),
        SUPPORT,
        ACCOUNT,
      ],
    },
  ],
  student: [
    TOP,
    {
      title: "Учёба",
      icon: BookOpen,
      items: [
        { title: "Расписание", href: "/dashboard/schedule", icon: CalendarClock, ready: true },
        { title: "Назначенные тесты", href: "/dashboard/assignments", icon: ClipboardCheck, ready: true },
        { title: "Уроки по модулям", href: "/dashboard/module-lessons", icon: ClipboardCheck, ready: true },
        { title: "Доски", href: "/dashboard/boards", icon: PenLine, ready: true },
        { title: "Аналитика", href: "/dashboard/solutions", icon: ChartLine, ready: true },
        { title: "Оценки", href: "/dashboard/grades", icon: Star, ready: true },
        { title: "ЕГЭ и ОГЭ", href: "/dashboard/exams", icon: Target, ready: true },
        { title: "Библиотека", href: "/dashboard/library", icon: LibraryBig, ready: true },
      ],
    },
    {
      title: "Педагоги",
      icon: GraduationCap,
      items: [
        { title: "Мои педагоги", href: "/dashboard/teachers", icon: ContactRound, ready: true },
        { title: "Найти репетитора", href: "/dashboard/tutors", icon: Search, ready: true },
        { title: "Группы", href: "/dashboard/find-groups", icon: UsersRound, ready: true },
        { title: "Мои заявки", href: "/dashboard/requests", icon: FileText, ready: true },
      ],
    },
    { title: "Аккаунт", icon: CircleUserRound, items: [{ title: "Подписка", href: "/dashboard/subscription", icon: Sparkles, ready: true }, soon("Баланс", "/dashboard/balance", Wallet), SUPPORT, ACCOUNT] },
  ],
  staff: [
    { title: null, items: [DASHBOARD, CHATS] }, // споры по отзывам — чаты поддержки
    {
      title: "Модерация",
      icon: ShieldCheck,
      items: [{ title: "Очередь модерации", href: "/dashboard/moderation", icon: Scale, ready: true }, SUPPORT_QUEUE],
    },
    {
      // Штатный редактор ведёт курсы библиотеки — и тесты к их модулям (решение №44).
      title: "Материалы",
      icon: BookOpen,
      items: [
        { title: "Банк задач", href: "/dashboard/tasks", icon: Boxes, ready: true },
        { title: "Банк ЕГЭ и ОГЭ", href: "/dashboard/exam-bank", icon: Target, ready: true },
        { title: "Библиотека", href: "/dashboard/library", icon: LibraryBig, ready: true },
        { title: "Тесты", href: "/dashboard/tests", icon: ListChecks, ready: true },
      ],
    },
    {
      title: "Справочники",
      icon: Tags,
      items: [
        { title: "Типы оценок", href: "/dashboard/grade-types", icon: Award, ready: true },
        { title: "Предметы", href: "/dashboard/subjects", icon: Shapes, ready: true },
        { title: "Компетенции", href: "/dashboard/competencies", icon: Lightbulb, ready: true },
      ],
    },
    { title: "Аккаунт", icon: CircleUserRound, items: [ACCOUNT] },
  ],
  // Администратор — всё, что у модератора, и управление платформой (ТЗ, раздел 2).
  admin: [] as NavSection[],
} satisfies Record<string, NavSection[]>;

NAV.admin = [
  ...NAV.staff.slice(0, -1),
  {
    title: "Платформа",
    icon: Settings,
    items: [
      { title: "Пользователи", href: "/dashboard/users", icon: UserCog, ready: true },
      { title: "Платежи и чеки", href: "/dashboard/payments", icon: ReceiptText, ready: true },
      { title: "Статистика платформы", href: "/dashboard/platform-stats", icon: ChartNoAxesCombined, ready: true },
      { title: "Лаборатория ИИ", href: "/dashboard/ai-lab", icon: FlaskConical, ready: true },
      { title: "Вычислительная сеть", href: "/dashboard/compute", icon: Network, ready: true },
      { title: "Журнал аудита", href: "/dashboard/audit", icon: ScrollText, ready: true },
      { title: "Главная страница", href: "/dashboard/site", icon: House, ready: true },
      { title: "Настройки платформы", href: "/dashboard/platform", icon: SlidersHorizontal, ready: true },
    ],
  },
  ...NAV.staff.slice(-1),
];

export function navFor(roles: string[]): NavSection[] {
  if (roles.includes("admin")) return NAV.admin;
  if (roles.includes("moderator")) return NAV.staff;
  if (roles.includes("teacher")) return NAV.teacher;
  return NAV.student;
}

