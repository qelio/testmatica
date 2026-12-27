// Клиент API. Все запросы идут на тот же домен: Traefik направляет /api/<сервис>/... в нужный сервис.
// Access-токен хранится только в памяти; refresh-токен — в httpOnly-cookie, JS его не видит.

import { monitoringFlags } from "./exam-work";

/** Имя по частям (решение №35); full_name — «Фамилия Имя Отчество» для показа. */
export type PersonName = { last_name: string; first_name: string; middle_name: string };

export type UserInfo = PersonName & {
  id: string;
  email: string | null;
  login: string | null;
  /** «Фамилия Имя Отчество» — так имя показывается во всех списках. */
  full_name: string;
  roles: string[];
  two_factor_method: string | null;
  timezone: string;
  email_verified?: boolean;
  managed?: boolean;
  two_factor_required?: boolean;
  avatar_url?: string | null;
  /** Нужно принять соглашение и дать согласие на обработку ПД (текущие редакции) — окно при входе. */
  consent_required?: boolean;
  previous_by_representative?: boolean | null;
  /** false — почтового сервера пока нет: вход с кодом, смена email и сброс пароля «скоро». */
  email_codes?: boolean;
};

export type ApiKey = { id: string; name: string; prefix: string; created_at: string; last_used_at: string | null };

export type Authenticated = {
  status: "authenticated";
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  user: UserInfo;
};

export type TwoFactorRequired = {
  status: "2fa_required";
  challenge_id: string;
  method: string;
  destination: string;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }

  fieldErrors(): Record<string, string> {
    const fields = (this.details.fields as { field: string; message: string }[] | undefined) ?? [];
    return Object.fromEntries(fields.map((f) => [f.field, f.message]));
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<Authenticated | null> | null = null;
let onSessionLost: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

/** Действующий access-токен (для WebSocket); при необходимости обновляется. */
export async function currentAccessToken(): Promise<string | null> {
  if (accessToken) return accessToken;
  return (await refreshSession())?.access_token ?? null;
}

export function setSessionLostHandler(handler: (() => void) | null) {
  onSessionLost = handler;
}

async function parse<T>(resp: Response): Promise<T> {
  if (resp.status === 204) return undefined as T;
  const body = await resp.json().catch(() => null);
  if (!resp.ok) {
    const err = body?.error;
    throw new ApiError(
      resp.status,
      err?.code ?? "http_error",
      err?.message ?? "Не удалось выполнить запрос. Попробуйте ещё раз.",
      err?.details ?? {},
    );
  }
  return body as T;
}

async function send(path: string, init: RequestInit, withToken: boolean): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (withToken && accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  try {
    return await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "network_error", "Нет связи с сервером. Проверьте интернет.");
  }
}

/** Обновить access-токен по refresh-cookie. Параллельные вызовы объединяются в один запрос. */
export function refreshSession(): Promise<Authenticated | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const session = await parse<Authenticated>(
          await send("/api/identity/auth/refresh", { method: "POST" }, false),
        );
        accessToken = session.access_token;
        return session;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          accessToken = null;
          return null;
        }
        throw e;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

type Options = { method?: string; body?: unknown; auth?: boolean; signal?: AbortSignal };

/** Запрос к API. При 401 один раз пробует обновить токен и повторить. */
export async function api<T>(path: string, { method = "GET", body, auth = true, signal }: Options = {}): Promise<T> {
  const init: RequestInit = { method, signal, body: body === undefined ? undefined : JSON.stringify(body) };
  let resp = await send(path, init, auth);
  if (resp.status === 401 && auth) {
    const session = await refreshSession();
    if (!session) {
      onSessionLost?.();
      return parse<T>(resp);
    }
    resp = await send(path, init, auth);
  }
  return parse<T>(resp);
}

/** Запрос, который возвращает файл (PDF, Excel): так же с токеном и повтором при 401. */
export async function apiFile(path: string, { method = "POST", body }: Omit<Options, "auth"> = {}): Promise<Blob> {
  const init: RequestInit = { method, body: body === undefined ? undefined : JSON.stringify(body) };
  let resp = await send(path, init, true);
  if (resp.status === 401 && (await refreshSession())) resp = await send(path, init, true);
  if (!resp.ok) await parse(resp); // бросит ApiError с сообщением сервера
  return resp.blob();
}

/** Сохранить файл из ответа API на компьютер. */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

import { timezone } from "@/lib/dates";
import type { Landing, LandingOut, NewsFull, NewsSummary } from "@/lib/server-api";

// ---- identity ----

const ID = "/api/identity";

export type AiConsent = {
  consent_id: string | null;
  version: string;
  accepted_at: string | null;
  by_representative: boolean | null;
};

export type ActivitySignal = {
  task_id: string | null;
  sequence: number;
  elapsed_ms: number;
  client_at: string;
  kind: "task_enter" | "task_leave" | "heartbeat" | "paste" | "focus_lost" | "focus_back" | "tab_hidden" | "tab_visible";
  size?: number;
};

export const identity = {
  aiConsent: () => api<AiConsent>(`${ID}/me/ai-consent`),
  acceptAi: (version: string, by_representative: boolean) =>
    api<AiConsent>(`${ID}/me/ai-consent`, { method: "PUT", body: { version, by_representative } }),
  revokeAi: () => api<AiConsent>(`${ID}/me/ai-consent`, { method: "DELETE" }),
  features: () => api<{ email_codes: boolean }>(`${ID}/auth/features`, { auth: false }),
  me: () => api<UserInfo>(`${ID}/me`),
  nameLocked: () => api<boolean>(`${ID}/me/name-locked`),
  updateMe: (data: { name?: PersonName; timezone?: string }) => api<UserInfo>(`${ID}/me`, { method: "PATCH", body: data }),
  setAvatar: (fileId: string | null) => api<UserInfo>(`${ID}/me/avatar`, { method: "PUT", body: { file_id: fileId } }),
  changeEmail: (email: string, password: string) =>
    api<{ challenge_id: string; destination: string }>(`${ID}/me/email`, { method: "POST", body: { email, password } }),
  confirmEmail: (challenge_id: string, code: string) =>
    api<UserInfo>(`${ID}/me/email/confirm`, { method: "POST", body: { challenge_id, code } }),
  changePassword: (current_password: string, new_password: string) =>
    api<void>(`${ID}/me/password`, { method: "POST", body: { current_password, new_password } }),
  /** Личные ключи доступа — подключение Claude (MCP, решение №41). Сам ключ показывается один раз. */
  apiKeys: () => api<ApiKey[]>(`${ID}/me/api-keys`),
  createApiKey: (name: string) => api<ApiKey & { key: string }>(`${ID}/me/api-keys`, { method: "POST", body: { name } }),
  revokeApiKey: (id: string) => api<void>(`${ID}/me/api-keys/${id}`, { method: "DELETE" }),
  setTwoFactor: (enabled: boolean, password: string) => api<UserInfo>(`${ID}/me/2fa`, { method: "PUT", body: { enabled, password } }),
  giveConsents: (byRepresentative: boolean) =>
    api<UserInfo>(`${ID}/me/consents`, { method: "POST", body: { accept_terms: true, consent_pdn: true, by_representative: byRepresentative } }),
  register: (data: PersonName & {
    email: string;
    password: string;
    role: "student" | "teacher";
    consent_pdn: boolean;
    accept_terms: boolean;
  }) =>
    // Без почтового сервера (решение №29) регистрация сразу открывает сессию.
    api<{ user_id: string; challenge_id: string; destination: string } | Authenticated>(`${ID}/auth/register`, {
      method: "POST",
      body: data,
      auth: false,
    }),
  verifyEmail: (challenge_id: string, code: string) =>
    api<Authenticated>(`${ID}/auth/verify-email`, {
      method: "POST",
      body: { challenge_id, code },
      auth: false,
    }),
  resendCode: (challenge_id: string) =>
    api<{ status: string }>(`${ID}/auth/resend-code`, { method: "POST", body: { challenge_id }, auth: false }),
  login: (identifier: string, password: string) =>
    api<TwoFactorRequired | Authenticated>(`${ID}/auth/login`, {
      method: "POST",
      body: { identifier, password },
      auth: false,
    }),
  loginVerify: (challenge_id: string, code: string) =>
    api<Authenticated>(`${ID}/auth/login/verify`, { method: "POST", body: { challenge_id, code }, auth: false }),
  logout: () => api<void>(`${ID}/auth/logout`, { method: "POST", auth: false }),
  forgotPassword: (email: string) =>
    api<{ challenge_id: string }>(`${ID}/auth/password/forgot`, { method: "POST", body: { email }, auth: false }),
  resetPassword: (challenge_id: string, code: string, new_password: string) =>
    api<{ status: string }>(`${ID}/auth/password/reset`, {
      method: "POST",
      body: { challenge_id, code, new_password },
      auth: false,
    }),
};

// ---- notification ----

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  payload: { starts_at?: string; new_starts_at?: string; [key: string]: unknown };
  read_at: string | null;
  created_at: string;
};

export const notifications = {
  list: () =>
    api<{ items: NotificationItem[]; unread: number }>("/api/notification/notifications?limit=20"),
  markRead: (id: string) => api<void>(`/api/notification/notifications/${id}/read`, { method: "POST" }),
  markAllRead: () => api<void>("/api/notification/notifications/read-all", { method: "POST" }),
};

// ---- classroom ----

export type Portraits = Record<string,{url:string|null;at:string|null;online:boolean}>;
export type Group = {
  lock_names?: boolean;
  preview?: {id:string;name:string;url:string|null}[];
  id: string;
  kind: "class" | "group";
  paid: boolean;
  title: string;
  subject: string | null;
  description: string;
  archived: boolean;
  student_count: number;
  created_at: string;
  /** Класс коллеги, которым он поделился (решение №57): только свои занятия и тесты. */
  shared?: boolean;
  owner_name?: string | null;
};

export type Member = {
  student_id: string;
  full_name: string;
  login: string | null;
  joined_at: string;
  /** Коллега, который добавил ученика (решение №61); null — владелец класса. */
  added_by?: string | null;
  added_by_name?: string | null;
  can_remove?: boolean;
};

/** Права коллеги в общем классе (решение №61). */
export type SharePermission = "add_students" | "class_works" | "journal_all" | "manage";
export const SHARE_PERMISSIONS: { id: SharePermission; label: string; hint: string }[] = [
  { id: "add_students", label: "Добавлять своих учеников", hint: "убирать — только тех, кого добавил сам" },
  { id: "class_works", label: "Работы класса", hint: "все работы класса: ход вживую, проверка, результаты и оценки" },
  { id: "journal_all", label: "Правка всех оценок в журнале", hint: "и ваших, и других коллег" },
  { id: "manage", label: "Управлять составом и классом", hint: "убирать любых учеников, менять название и предмет" },
];

export type GroupDetail = Group & {
  members: Member[];
  shares: { user_id: string; full_name: string; permissions: SharePermission[] }[];
  /** Права смотрящего: "owner" — владелец, иначе права коллеги. */
  permissions: string[];
};

export type Student = {
  student_id: string;
  full_name: string;
  login: string | null;
  status: "active" | "pending";
  source: "invite" | "manual" | "request" | "marketplace" | "colleague";
  managed: boolean;
  group_ids: string[];
  paid: boolean; // индивидуальные занятия платные
};

export type StudentCredentials = { student: Student; login: string | null; password: string | null };

export type Invitation = { id: string; email: string; group_id: string | null; expires_at: string; created_at: string };

export type InvitationPublic = {
  status: "valid" | "expired" | "used" | "revoked";
  teacher_name: string;
  group_title: string | null;
  group_kind: "class" | "group" | null;
};

export type MyTeacher = {
  link_id: string;
  teacher_id: string;
  full_name: string;
  status: "active" | "pending";
  groups: { id: string; title: string }[];
};

export type MyGroup = {
  id: string;
  title: string;
  subject: string | null;
  kind: string;
  teacher_id: string;
  teacher_name: string;
};

const CR = "/api/classroom";

/** Мои коллеги (решение №56). */
export type ColleaguePerson = { user_id: string; full_name: string; login: string | null };
export type Colleagues = {
  colleagues: (ColleaguePerson & { since: string })[];
  incoming: (ColleaguePerson & { id: string; created_at: string })[];
  outgoing: (ColleaguePerson & { id: string; created_at: string })[];
};
export const colleagues = {
  portraits: () => api<Portraits>(`${CR}/colleagues/portraits`),
  list: () => api<Colleagues>(`${CR}/colleagues`),
  request: (identifier: string) => api<Colleagues>(`${CR}/colleagues`, { method: "POST", body: { identifier } }),
  accept: (id: string) => api<Colleagues>(`${CR}/colleagues/requests/${id}/accept`, { method: "POST" }),
  decline: (id: string) => api<Colleagues>(`${CR}/colleagues/requests/${id}/decline`, { method: "POST" }),
  remove: (userId: string) => api<Colleagues>(`${CR}/colleagues/${userId}`, { method: "DELETE" }),
};

export const classroom = {
  portraits:(id:string)=>api<Portraits>(`${CR}/groups/${id}/portraits`),
  grants:(id:string)=>api<{id:string;title:string;permissions:SharePermission[]}[]>(`${CR}/groups/colleagues/${id}/access`),
  groups: (archived = false, preview = false) => api<Group[]>(`${CR}/groups?archived=${archived}&preview=${preview}`),
  group: (id: string) => api<GroupDetail>(`${CR}/groups/${id}`),
  /** Поделиться классом с коллегой / закрыть доступ (или отказаться от класса коллеги) — решение №57. */
  shareGroup: (id: string, colleagueId: string, permissions: SharePermission[] = []) =>
    api<GroupDetail>(`${CR}/groups/${id}/shares`, { method: "POST", body: { colleague_id: colleagueId, permissions } }),
  setSharePermissions: (id: string, colleagueId: string, permissions: SharePermission[]) =>
    api<GroupDetail>(`${CR}/groups/${id}/shares/${colleagueId}`, { method: "PUT", body: { permissions } }),
  unshareGroup: (id: string, colleagueId: string) => api<void>(`${CR}/groups/${id}/shares/${colleagueId}`, { method: "DELETE" }),
  createGroup: (data: { title: string; kind: "class" | "group"; paid: boolean; subject?: string | null }) =>
    api<Group>(`${CR}/groups`, { method: "POST", body: data }),
  updateGroup: (id: string, data: { lock_names?:boolean; title?: string; subject?: string | null; description?: string; paid?: boolean }) =>
    api<Group>(`${CR}/groups/${id}`, { method: "PATCH", body: data }),
  archiveGroup: (id: string) => api<Group>(`${CR}/groups/${id}/archive`, { method: "POST" }),
  /** Выйти из аккаунтов всех учеников группы на всех устройствах (оставили вход на школьных компьютерах). */
  signOutGroup: (id: string) => api<{ count: number }>(`${CR}/groups/${id}/sign-out`, { method: "POST" }),
  signOutStudent: (id: string) => api<{ count: number }>(`${CR}/students/${id}/sign-out`, { method: "POST" }),
  restoreGroup: (id: string) => api<Group>(`${CR}/groups/${id}/restore`, { method: "POST" }),
  addMember: (groupId: string, studentId: string) =>
    api<void>(`${CR}/groups/${groupId}/members`, { method: "POST", body: { student_id: studentId } }),
  removeMember: (groupId: string, studentId: string) =>
    api<void>(`${CR}/groups/${groupId}/members/${studentId}`, { method: "DELETE" }),

  students: () => api<Student[]>(`${CR}/students`),
  createManual: (data: PersonName & { login?: string | null; password?: string | null; group_id?: string | null }) =>
    api<StudentCredentials>(`${CR}/students/manual`, { method: "POST", body: data }),
  createManualBulk: (fullNames: string[], groupId?: string | null) =>
    api<{ created: StudentCredentials[]; errors: { full_name: string; message: string }[] }>(`${CR}/students/manual/bulk`, {
      method: "POST",
      body: { full_names: fullNames, group_id: groupId ?? null },
    }),
  /** PDF с карточками входа — только для что созданных учеников (пароли больше нигде не показываются). */
  credentialCards: (students: { full_name: string; login: string; password: string }[], title?: string) =>
    apiFile(`${CR}/students/cards.pdf`, { body: { students, title: title ?? null } }),
  requestLink: (identifier: string, group_id?: string | null) =>
    api<Student>(`${CR}/students/requests`, { method: "POST", body: { identifier, group_id } }),
  renameStudent: (id: string, name: PersonName) => api<Student>(`${CR}/students/${id}`, { method: "PATCH", body: { name } }),
  resetPassword: (id: string,password?:string) => api<StudentCredentials>(`${CR}/students/${id}/reset-password`, { method: "POST",body:{password} }),
  setStudentBilling: (id: string, paid: boolean) => api<Student>(`${CR}/students/${id}/billing`, { method: "PUT", body: { paid } }),
  unlinkStudent: (id: string) => api<void>(`${CR}/students/${id}`, { method: "DELETE" }),

  invitations: () => api<Invitation[]>(`${CR}/invitations`),
  invite: (email: string, group_id?: string | null) =>
    api<Invitation>(`${CR}/invitations`, { method: "POST", body: { email, group_id } }),
  revokeInvitation: (id: string) => api<void>(`${CR}/invitations/${id}`, { method: "DELETE" }),
  viewInvitation: (token: string) => api<InvitationPublic>(`${CR}/invitations/token/${token}`, { auth: false }),
  acceptInvitation: (token: string) => api<void>(`${CR}/invitations/token/${token}/accept`, { method: "POST" }),

  myTeachers: () => api<MyTeacher[]>(`${CR}/me/teachers`),
  myGroups: () => api<MyGroup[]>(`${CR}/me/groups`),
  acceptRequest: (linkId: string) => api<void>(`${CR}/me/requests/${linkId}/accept`, { method: "POST" }),
  declineRequest: (linkId: string) => api<void>(`${CR}/me/requests/${linkId}/decline`, { method: "POST" }),
};

// ---- schedule ----

export type PersonRef = { id: string; full_name: string };

export type RescheduleRequest = {
  id: string;
  lesson_id: string;
  requested_by: string;
  requested_by_me: boolean;
  new_starts_at: string;
  new_ends_at: string;
  comment: string | null;
  status: string;
  created_at: string;
};

export type Lesson = {
  id: string;
  series_id: string | null;
  teacher: PersonRef;
  paid: boolean;
  trial: boolean;
  kind: "individual" | "group";
  group_id: string | null;
  title: string;
  subject: string | null;
  topic: string | null;
  exam_item_ids: string[];
  starts_at: string;
  ends_at: string;
  duration_min: number;
  status: "scheduled" | "cancelled";
  video_url: string | null;
  cancel_reason: string | null;
  participants: PersonRef[] | null;
  pending_reschedule: RescheduleRequest | null;
};

/** Расписание звонков педагога (решение №55): уроки по порядку, «ЧЧ:ММ»; weekdays — 0 (пн) … 6 (вс). */
export type BellSchedule = { periods: { start: string; end: string }[]; weekdays: number[] };
export type TeacherTodo = { id: string; title: string; day: string; done: boolean; done_at: string | null; created_at: string };

export type Repeat = { weekdays: number[]; interval_weeks: number; until?: string | null; count?: number | null };

export type LessonCreate = {
  kind: "individual" | "group";
  trial?: boolean;
  group_id?: string | null;
  student_id?: string | null;
  starts_at: string;
  duration_min: number;
  subject?: string | null;
  topic?: string | null;
  exam_item_ids?: string[];
  paid?: boolean | null;
  video_url?: string | null;
  repeat?: Repeat | null;
  timezone: string;
};

export type Scope = "this" | "following";

const SC = "/api/schedule";

export const schedule = {
  lessons: (from: Date, to: Date) =>
    api<Lesson[]>(`${SC}/lessons?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`),
  lesson: (id: string) => api<Lesson>(`${SC}/lessons/${id}`),
  create: (data: LessonCreate) => api<{ count: number; lessons: Lesson[] }>(`${SC}/lessons`, { method: "POST", body: data }),
  update: (
    id: string,
    data: { scope: Scope; starts_at?: string; duration_min?: number; subject?: string | null; topic?: string | null; exam_item_ids?: string[]; paid?: boolean; trial?: boolean; video_url?: string | null },
  ) => api<Lesson>(`${SC}/lessons/${id}`, { method: "PATCH", body: data }),
  cancel: (id: string, scope: Scope, reason?: string | null) =>
    api<Lesson>(`${SC}/lessons/${id}/cancel`, { method: "POST", body: { scope, reason } }),
  /** Вернуть отменённое занятие (решение №54). */
  restore: (id: string) => api<Lesson>(`${SC}/lessons/${id}/restore`, { method: "POST" }),
  /** Удалить занятие совсем: из расписания и журнала (решение №54). */
  remove: (id: string, scope: Scope) => api<void>(`${SC}/lessons/${id}?scope=${scope}`, { method: "DELETE" }),
  /** Планировщик педагога: дела по дням (решение №54); from/to — даты «ГГГГ-ММ-ДД». */
  todos: (from: string, to: string) => api<TeacherTodo[]>(`${SC}/todos?from=${from}&to=${to}`),
  addTodo: (title: string, day: string) => api<TeacherTodo>(`${SC}/todos`, { method: "POST", body: { title, day } }),
  updateTodo: (id: string, data: { title?: string; day?: string; done?: boolean }) =>
    api<TeacherTodo>(`${SC}/todos/${id}`, { method: "PATCH", body: data }),
  deleteTodo: (id: string) => api<void>(`${SC}/todos/${id}`, { method: "DELETE" }),
  bells: () => api<BellSchedule>(`${SC}/bells`),
  saveBells: (data: BellSchedule) => api<BellSchedule>(`${SC}/bells`, { method: "PUT", body: data }),
  reschedule: (id: string, starts_at: string, comment?: string | null) =>
    api<Lesson>(`${SC}/lessons/${id}/reschedule`, { method: "POST", body: { starts_at, comment } }),
  requests: () => api<(RescheduleRequest & { lesson: Lesson })[]>(`${SC}/reschedule-requests`),
  acceptRequest: (id: string) => api<void>(`${SC}/reschedule-requests/${id}/accept`, { method: "POST" }),
  declineRequest: (id: string) => api<void>(`${SC}/reschedule-requests/${id}/decline`, { method: "POST" }),
  withdrawRequest: (id: string) => api<void>(`${SC}/reschedule-requests/${id}`, { method: "DELETE" }),
};

// ---- academic ----

export type AttendanceStatus = "present" | "absent" | "late" | "sick";

export type GradeType = { id: string; name: string; weight: number; position: number; is_active: boolean };

export type Grade = {
  id: string;
  /** Урок; null — оценка за работу (колонка work_id). */
  lesson_id: string | null;
  work_id?: string | null;
  title?: string | null;
  student_id: string;
  value: number;
  weight?: number;
  grade_type_id: string;
  grade_type: string;
  comment: string;
  source: "manual" | "test";
  lesson_starts_at: string;
  created_at: string;
  /** Кто поставил — в общем журнале класса (решение №59). */
  teacher_name?: string | null;
  /** Своя оценка. */
  own?: boolean;
  /** Можно менять: своя или право «правка всех оценок» в классе (решение №61). */
  can_edit?: boolean;
};

export type Stats = {
  average: number | null;
  grades_count: number;
  present: number;
  late: number;
  absent: number;
  sick: number;
  attendance_rate: number | null;
};

export type GradingPeriod = {
  id: string;
  group_id: string;
  school_year: string;
  name: string;
  starts_on: string;
  ends_on: string;
  position: number;
};

export type GradingPeriodInput = {
  id?: string | null;
  school_year: string;
  name: string;
  starts_on: string;
  ends_on: string;
  position?: number;
};

export type PeriodGrade = {
  id: string;
  student_id: string;
  period_id: string | null;
  school_year: string;
  value: number;
  comment: string;
  updated_at: string;
};

export type Journal = {
  title: string;
  /** Предмет журнала; null — «Без предмета» (решение №59). */
  subject: string | null;
  /** Журналы класса или ученика по предметам. */
  subjects: (string | null)[];
  /** own — своё занятие; занятие коллеги в общем журнале класса — только смотреть. */
  lessons: {
    id: string;
    starts_at: string;
    subject: string | null;
    topic: string | null;
    started: boolean;
    ktp: string[];
    own: boolean;
    teacher_name: string | null;
  }[];
  /** Колонки оценок за тесты и ДЗ без привязки к уроку. */
  works: {
    id: string;
    title: string;
    at: string;
    grade_type?: string;
    weight?: number;
    own: boolean;
    teacher_name: string | null;
  }[];
  students: { id: string; full_name: string; current: boolean; stats: Stats }[];
  grades: Grade[];
  attendance: { lesson_id: string; student_id: string; status: AttendanceStatus }[];
  stats: Stats;
  periods: GradingPeriod[];
  period_grades: PeriodGrade[];
  can_manage_periods: boolean;
};

export type MyGrades = {
  subjects: { subject: string; teacher_names: string[]; stats: Stats; grades: Grade[] }[];
  stats: Stats;
};

const AC = "/api/academic";

function period(from: Date, to: Date): string {
  return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
}

// ---------- КТП ----------

export type PlanItem = { kind: "module" | "test" | "link" | "note"; ref_id?: string | null; title: string; url?: string | null };
export type PlanLessonInput = { topic: string; goals: string; class_items: PlanItem[]; home_items: PlanItem[]; exam_item_ids: string[] };
export type PlanLesson = PlanLessonInput & {
  id: string;
  position: number;
  planned_date: string | null;
  schedule_lesson_id: string | null;
  done: boolean;
};
export type TemplateStatus = "private" | "pending" | "published" | "rejected" | "removed";
export type PlanTemplateSummary = {
  id: string;
  title: string;
  subject: string | null;
  level: string | null;
  status: TemplateStatus;
  owner_id: string;
  author_name: string;
  lessons_count: number;
  updated_at: string;
};
export type PlanTemplate = PlanTemplateSummary & {
  description: string;
  review_comment: string | null;
  based_on_id: string | null;
  can_edit: boolean;
  lessons: (PlanLessonInput & { id: string })[];
};
export type PlanTemplateInput = { title: string; subject: string | null; level: string | null; description: string; lessons: PlanLessonInput[] };
export type PlanSummary = {
  id: string;
  title: string;
  subject: string | null;
  target_type: "student" | "group";
  target_id: string;
  target_title: string;
  lessons_count: number;
  done_count: number;
  next_topic: string | null;
  next_date: string | null;
  updated_at: string;
};
export type Plan = {
  id: string;
  title: string;
  subject: string | null;
  target_type: "student" | "group";
  target_id: string;
  target_title: string;
  template_id: string | null;
  start_date: string | null;
  lessons: PlanLesson[];
  slots: { id: string; starts_at: string; topic: string | null }[];
  updated_at: string;
};
export type LessonKtp = { plan_id: string; plan_title: string; lesson: PlanLesson };

// Пояс пользователя из профиля (lib/dates) — по нему сервер считает дни и недели.
const tzParam = () => `tz=${encodeURIComponent(timezone())}`;

export const planning = {
  templates: (scope: "mine" | "public", q = "") =>
    api<PlanTemplateSummary[]>(`${AC}/plan-templates?scope=${scope}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  template: (id: string) => api<PlanTemplate>(`${AC}/plan-templates/${id}`),
  createTemplate: (data: PlanTemplateInput) => api<PlanTemplate>(`${AC}/plan-templates`, { method: "POST", body: data }),
  updateTemplate: (id: string, data: PlanTemplateInput) => api<PlanTemplate>(`${AC}/plan-templates/${id}`, { method: "PUT", body: data }),
  deleteTemplate: (id: string) => api<void>(`${AC}/plan-templates/${id}`, { method: "DELETE" }),
  copyTemplate: (id: string) => api<PlanTemplate>(`${AC}/plan-templates/${id}/copy`, { method: "POST" }),
  submitTemplate: (id: string) => api<PlanTemplate>(`${AC}/plan-templates/${id}/submit`, { method: "POST" }),
  unpublishTemplate: (id: string) => api<PlanTemplate>(`${AC}/plan-templates/${id}/unpublish`, { method: "POST" }),

  plans: (targetId?: string) => api<PlanSummary[]>(`${AC}/plans${targetId ? `?target_id=${targetId}` : ""}`),
  plan: (id: string) => api<Plan>(`${AC}/plans/${id}`),
  createPlan: (data: {
    target_type: "student" | "group";
    target_id: string;
    title?: string | null;
    subject?: string | null;
    template_id?: string | null;
    start_date?: string | null;
    distribute?: boolean;
  }) => api<Plan>(`${AC}/plans?${tzParam()}`, { method: "POST", body: data }),
  updatePlan: (id: string, data: { title?: string; subject?: string | null; start_date?: string | null }) =>
    api<Plan>(`${AC}/plans/${id}`, { method: "PATCH", body: data }),
  deletePlan: (id: string) => api<void>(`${AC}/plans/${id}`, { method: "DELETE" }),
  distribute: (id: string, fromDate?: string | null) =>
    api<{ placed: number; left: number }>(`${AC}/plans/${id}/distribute`, { method: "POST", body: { from_date: fromDate || null, tz: timezone() } }),
  addLesson: (planId: string, data: PlanLessonInput, after?: string) =>
    api<PlanLesson>(`${AC}/plans/${planId}/lessons${after ? `?after=${after}` : ""}`, { method: "POST", body: data }),
  updateLesson: (planId: string, lessonId: string, data: Partial<PlanLessonInput> & { planned_date?: string | null; schedule_lesson_id?: string | null; done?: boolean }) =>
    api<PlanLesson>(`${AC}/plans/${planId}/lessons/${lessonId}?${tzParam()}`, { method: "PATCH", body: data }),
  deleteLesson: (planId: string, lessonId: string) => api<void>(`${AC}/plans/${planId}/lessons/${lessonId}`, { method: "DELETE" }),
  moveLesson: (planId: string, lessonId: string, to: number) =>
    api<Plan>(`${AC}/plans/${planId}/lessons/${lessonId}/move?to=${to}`, { method: "POST" }),
  saveAsTemplate: (planId: string) => api<PlanTemplate>(`${AC}/plans/${planId}/save-as-template`, { method: "POST" }),
  byLesson: (scheduleLessonId: string) => api<LessonKtp[]>(`${AC}/ktp/by-lesson/${scheduleLessonId}`),
};

export const academic = {
  gradeTypes: (all = false) => api<GradeType[]>(`${AC}/grade-types${all ? "?all=true" : ""}`),
  createGradeType: (name: string, position = 0, weight = 1) =>
    api<GradeType>(`${AC}/grade-types`, { method: "POST", body: { name, position, weight } }),
  updateGradeType: (id: string, data: Partial<Pick<GradeType, "name" | "weight" | "position" | "is_active">>) =>
    api<GradeType>(`${AC}/grade-types/${id}`, { method: "PATCH", body: data }),

  /** subject: undefined — первый журнал (предмет класса), null — «Без предмета». Без from/to — весь журнал. */
  journal: (target: { group_id?: string; student_id?: string }, from?: Date | null, to?: Date | null, subject?: string | null) => {
    const t = target.group_id ? `group_id=${target.group_id}` : `student_id=${target.student_id}`;
    const range = from && to ? `&${period(from, to)}` : "";
    const s = subject === undefined ? "" : `&subject=${encodeURIComponent(subject ?? "")}`;
    return api<Journal>(`${AC}/journal?${t}${range}${s}`);
  },
  periods: (groupId: string) => api<GradingPeriod[]>(`${AC}/groups/${groupId}/periods`),
  savePeriods: (groupId: string, periods: GradingPeriodInput[]) =>
    api<GradingPeriod[]>(`${AC}/groups/${groupId}/periods`, { method: "PUT", body: { periods } }),
  setPeriodGrade: (
    groupId: string,
    data: { student_id: string; subject: string | null; period_id?: string | null; school_year?: string; value: number | null; comment?: string },
  ) => api<PeriodGrade | null>(`${AC}/groups/${groupId}/period-grades`, { method: "PUT", body: data }),
  setAttendance: (lessonId: string, studentId: string, status: AttendanceStatus | null) =>
    api<void>(`${AC}/lessons/${lessonId}/attendance/${studentId}`, { method: "PUT", body: { status } }),
  allPresent: (lessonId: string) => api<void>(`${AC}/lessons/${lessonId}/attendance/all-present`, { method: "POST" }),
  addGrade: (lessonId: string, data: { student_id: string; value: number; grade_type_id: string; comment?: string }) =>
    api<Grade>(`${AC}/lessons/${lessonId}/grades`, { method: "POST", body: { ...data, comment: data.comment ?? "" } }),
  updateGrade: (id: string, data: { value?: number; grade_type_id?: string; comment?: string }) =>
    api<Grade>(`${AC}/grades/${id}`, { method: "PATCH", body: data }),
  deleteGrade: (id: string) => api<void>(`${AC}/grades/${id}`, { method: "DELETE" }),

  myGrades: (from: Date, to: Date) => api<MyGrades>(`${AC}/me/grades?${period(from, to)}`),
};

// ---- chat ----

export type Attachment = { kind?: "photo" | "file" | "voice" | null; id: string; filename: string; mime: string; size: number; url: string | null };

export type ChatPresence = Record<string, { at: string | null; online: boolean }>;
export type Participant = { id: string; name: string; joined_at: string; read_at: string | null; delivered_at: string | null };
export type MessageEffect = "hearts" | "stars" | "confetti" | "fire";
export type Reaction = "❤️" | "👍" | "🔥" | "😂" | "👏" | "🤯";
export type Reactions = { counts: Partial<Record<Reaction, number>>; mine: Reaction | null; version: number };
export type ChatMessage = {
  effect: MessageEffect | null;
  reactions: Reactions;
  edited_at: string | null;
  reply: { id: string; author_name: string; text: string } | null;
  id: string;
  conversation_id: string;
  author_id: string;
  author_name: string;
  text: string;
  attachments: Attachment[];
  is_announcement: boolean;
  is_system: boolean; // служебное сообщение переговоров
  deleted: boolean;
  created_at: string;
};

export type Conversation = {
  muted: boolean;
  id: string;
  kind: "direct" | "group" | "deal" | "support";
  title: string;
  group_id: string | null;
  other_user_id: string | null;
  my_role: string;
  can_write: boolean;
  unread: number;
  last_message: ChatMessage | null;
  pinned: ChatMessage | null;
  last_message_at: string | null;
};

export type Contact = { id: string; full_name: string; relation: string };

const CH = "/api/chat";
/** Чат прочитан: значки непрочитанного в шапке и меню пересчитываются сразу. */
export const CHAT_READ = "tm:chat-read";

export const chat = {
  conversations: () => api<Conversation[]>(`${CH}/conversations`),
  conversation: (id: string) => api<Conversation>(`${CH}/conversations/${id}`),
  contacts: () => api<Contact[]>(`${CH}/contacts`),
  openDirect: (userId: string) => api<Conversation>(`${CH}/conversations/direct`, { method: "POST", body: { user_id: userId } }),
  activity: () => api<void>("/api/identity/me/activity", { method: "POST" }),
  presence: () => api<ChatPresence>(`${CH}/presence`),
  participants: (id: string) => api<Participant[]>(`${CH}/conversations/${id}/participants`),
  typing: (id: string) => api<void>(`${CH}/conversations/${id}/typing`, { method: "POST" }),
  mute: (id: string, muted: boolean) => api<void>(`${CH}/conversations/${id}/mute?muted=${muted}`, { method: "PUT" }),
  edit: (id: string, text: string) => api<void>(`${CH}/messages/${id}`, { method: "PATCH", body: { text } }),
  delivered: (id: string, at: string) => api<void>(`${CH}/conversations/${id}/delivered`, { method: "POST", body: { at } }),
  pushKey: () => api<string>(`${CH}/push/key`),
  subscribe: (body: PushSubscriptionJSON) => api<void>(`${CH}/push/subscription`, { method: "PUT", body }),
  unsubscribe: (endpoint: string) => api<void>(`${CH}/push/subscription`, { method: "DELETE", body: { endpoint } }),
  messages: (id: string, before?: string, q = "") =>
    api<ChatMessage[]>(`${CH}/conversations/${id}/messages?limit=50&q=${encodeURIComponent(q)}${before ? `&before=${encodeURIComponent(before)}` : ""}`),
  react: (id: string, emoji: Reaction | null) =>
    api<Reactions>(`${CH}/messages/${id}/reaction`, { method: "PUT", body: { emoji } }),
  send: (id: string, text: string, attachmentIds: string[] = [], announcement = false, reply_to?: string, attachment_kinds?: Record<string, string>, effect?: MessageEffect) =>
    api<ChatMessage>(`${CH}/conversations/${id}/messages`, {
      method: "POST",
      body: { text, attachment_ids: attachmentIds, announcement, reply_to, attachment_kinds, effect },
    }),
  attachment: (conversationId: string, fileId: string) =>
    api<Attachment>(`${CH}/conversations/${conversationId}/attachments/${fileId}`),
  read: async (id: string, at: string) => {
    await api<void>(`${CH}/conversations/${id}/read`, { method: "POST", body: { at } });
    window.dispatchEvent(new Event(CHAT_READ));
  },
  unpin: (id: string) => api<void>(`${CH}/conversations/${id}/pin`, { method: "DELETE" }),
  deleteMessage: (id: string, scope: "me" | "all") => api<void>(`${CH}/messages/${id}?scope=${scope}`, { method: "DELETE" }),
};

// ---- поддержка (chat) ----

export type TicketCategory = "account" | "lessons" | "tests" | "tutors" | "payments" | "bug" | "idea" | "other";
export type TicketStatus = "open" | "answered" | "closed";
export type SupportTicket = {
  id: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  priority: boolean;
  requester_id: string;
  requester_name: string;
  requester_roles: string[];
  assignee_id: string | null;
  assignee_name: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  unread: number;
  last_text: string | null;
};

export const support = {
  create: (data: { category: TicketCategory; subject: string; text: string; attachment_ids: string[] }) =>
    api<SupportTicket>(`${CH}/support/tickets`, { method: "POST", body: data }),
  mine: () => api<SupportTicket[]>(`${CH}/support/tickets`),
  ticket: (id: string) => api<SupportTicket>(`${CH}/support/tickets/${id}`),
  queue: (status: TicketStatus, mine = false) => api<SupportTicket[]>(`${CH}/support/queue?status=${status}${mine ? "&mine=true" : ""}`),
  counts: () => api<{ open: number; mine_open: number }>(`${CH}/support/queue/counts`),
  assign: (id: string) => api<SupportTicket>(`${CH}/support/tickets/${id}/assign`, { method: "POST", body: {} }),
  close: (id: string) => api<SupportTicket>(`${CH}/support/tickets/${id}/close`, { method: "POST", body: {} }),
  reopen: (id: string) => api<SupportTicket>(`${CH}/support/tickets/${id}/reopen`, { method: "POST", body: {} }),
};

// ---- media ----

export type FilePurpose = "chat_attachment" | "answer" | "material" | "avatar_motion" | "avatar" | "document" | "site" | "content";

/** Постоянная ссылка на картинку или файл внутри текста (назначение «content»): media каждый раз выдаёт свежую. */
export function contentFileUrl(fileId: string): string {
  return `/api/media/files/${fileId}/content`;
}

/** Перенести картинку с другого сайта к нам (вставили текст вместе с картинкой) — сервер скачает её сам. */
export function importImage(url: string): Promise<UploadedFile> {
  return api<UploadedFile>("/api/media/files/import", { method: "POST", body: { url } });
}

export function importEgeFile(url: string): Promise<UploadedFile> {
  return api<UploadedFile>("/api/media/files/import-ege", { method: "POST", body: { url } });
}

export function isContentFileUrl(href: string | undefined): boolean {
  return !!href && /^\/api\/media\/files\/[0-9a-f-]+\/content$/.test(href);
}

export type UploadedFile = { id: string; filename: string; mime: string; size: number; purpose: FilePurpose; url: string | null };

/** Загрузить файл в media (multipart). Возвращает id для прикрепления. */
export async function uploadFile(file: File, purpose: FilePurpose): Promise<UploadedFile> {
  const form = new FormData();
  form.append("file", file);
  form.append("purpose", purpose);
  const doUpload = async () => {
    const token = await currentAccessToken();
    return fetch("/api/media/files", {
      method: "POST",
      body: form,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: "same-origin",
    });
  };
  let resp: Response;
  try {
    resp = await doUpload();
    if (resp.status === 401 && (await refreshSession())) resp = await doUpload();
  } catch {
    throw new ApiError(0, "network_error", "Не удалось загрузить файл. Проверьте интернет.");
  }
  return parse<UploadedFile>(resp);
}

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} МБ`;
}

// ---- content (библиотека) ----

export type SubjectRef = { id: string; name: string; hidden?: boolean };

export type CourseStatus = "private" | "pending" | "published" | "rejected" | "removed";

/** Оформление курса или теста для учеников (решение №42); список — lib/course-themes.ts. */
export type CourseTheme = "classic" | "comics" | "code";

export type CourseLayout = "feed" | "steps";

export type CourseSummary = {
  cover_id?:string|null;
  id: string;
  title: string;
  description: string;
  subject: SubjectRef | null;
  owner_id: string;
  author_name: string;
  status: CourseStatus;
  review_comment: string | null;
  theme: CourseTheme;
  layout: CourseLayout;
  sections_count: number;
  materials_count: number;
  updated_at: string;
};

export type MaterialKind = "text" | "card" | "video" | "pdf" | "file" | "link" | "task";

export type MaterialBrief = { id: string; kind: MaterialKind; title: string; viewed: boolean; favorite: boolean };

export type CourseTree = CourseSummary & {
  sections: { id: string; title: string; description: string; modules: { id: string; title: string; description: string; materials: MaterialBrief[] }[] }[];
  can_edit: boolean;
  viewed_count: number;
  /** Это черновик изменений опубликованного курса с этим id (решение №46). */
  revision_of: string | null;
  /** У опубликованного курса — его черновик изменений (автору и модераторам). */
  revision: { id: string; status: CourseStatus; review_comment: string | null } | null;
};

export type Material = {
  id: string;
  module_id: string;
  course_id: string;
  kind: MaterialKind;
  title: string;
  body: string;
  url: string | null;
  file: { id: string; filename: string; mime: string; size: number | null; url: string | null } | null;
  task_id: string | null;
  step_id: string | null;
  module_wide?: boolean;
  collapsed_by_default: boolean;
  solved: boolean;
  position_sec: number;
  viewed: boolean;
  favorite: boolean;
};

export type ModuleContent = {
  id: string;
  title: string;
  description: string;
  course_id: string;
  course_title: string;
  course_theme: CourseTheme;
  course_layout: CourseLayout;
  steps: string[];
  section_title: string;
  /** В черновике изменений — модуль опубликованной версии (к нему привязаны тесты). */
  origin_id: string | null;
  revision_of: string | null;
  materials: Material[];
  prev_module_id: string | null;
  next_module_id: string | null;
  can_edit: boolean;
};

export type ProgressReport = {
  materials: { id: string; title: string; kind: MaterialKind; module_title: string }[];
  students: { id: string; full_name: string; viewed: string[] }[];
};

const CT = "/api/content";

/** Публичные данные можно читать и без входа: токен передаётся, только если пользователь вошёл. */
function readOpts(authed: boolean) {
  return { auth: authed };
}

export const content = {
  subjects: () => api<SubjectRef[]>(`${CT}/subjects`, { auth: false }),
  allSubjects: () => api<SubjectRef[]>(`${CT}/subjects?all=true`),
  createSubject: (name: string) => api<SubjectRef>(`${CT}/subjects`, { method: "POST", body: { name } }),
  updateSubject: (id: string, data: { name?: string; hidden?: boolean }) =>
    api<SubjectRef>(`${CT}/subjects/${id}`, { method: "PATCH", body: data }),
  catalog: (params: { subject_id?: string; q?: string }) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
    return api<CourseSummary[]>(`${CT}/catalog?${qs}`, { auth: false });
  },
  myCourses: () => api<CourseSummary[]>(`${CT}/my/courses`),
  sharedCourses: () => api<CourseSummary[]>(`${CT}/shared/courses`),
  course: (id: string, authed: boolean) => api<CourseTree>(`${CT}/courses/${id}`, readOpts(authed)),
  module: (id: string, authed: boolean) => api<ModuleContent>(`${CT}/modules/${id}`, readOpts(authed)),

  /** Черновик изменений опубликованного курса: создаёт или возвращает существующий (решение №46). */
  startRevision: (courseId: string) => api<CourseTree>(`${CT}/courses/${courseId}/revision`, { method: "POST" }),
  createCourse: (data: { title: string; subject_id?: string | null; description?: string; theme?: CourseTheme; layout?: CourseLayout; cover_id?:string|null }) =>
    api<CourseTree>(`${CT}/courses`, { method: "POST", body: data }),
  addChild: (parentId: string, title: string) =>
    api<CourseTree>(`${CT}/nodes/${parentId}/children`, { method: "POST", body: { title } }),
  updateNode: (id: string, data: { title?: string; description?: string; subject_id?: string | null; theme?: CourseTheme; layout?: CourseLayout; cover_id?:string|null }) =>
    api<CourseTree>(`${CT}/nodes/${id}`, { method: "PATCH", body: data }),
  deleteNode: (id: string) => api<void>(`${CT}/nodes/${id}`, { method: "DELETE" }),
  moveNode: (id: string, direction: "up" | "down") =>
    api<CourseTree>(`${CT}/nodes/${id}/move`, { method: "POST", body: { direction } }),
  addModuleStep: (id: string) => api<string>(`${CT}/modules/${id}/steps`, { method: "POST" }),
  deleteModuleStep: (id: string, stepId: string) => api<void>(`${CT}/modules/${id}/steps/${stepId}`, { method: "DELETE" }),
  addMaterial: (
    moduleId: string,
    data: { kind: MaterialKind; module_wide?: boolean; title?: string; body?: string; file_id?: string | null; url?: string | null; task_id?: string | null; step_id?: string | null; collapsed_by_default?: boolean },
  ) =>
    api<Material>(`${CT}/modules/${moduleId}/materials`, { method: "POST", body: data }),
  updateMaterial: (id: string, data: { title?: string; body?: string; url?: string; step_id?: string | null; collapsed_by_default?: boolean }) =>
    api<Material>(`${CT}/materials/${id}`, { method: "PATCH", body: data }),
  deleteMaterial: (id: string) => api<void>(`${CT}/materials/${id}`, { method: "DELETE" }),
  moveMaterial: (id: string, direction: "up" | "down") =>
    api<void>(`${CT}/materials/${id}/move`, { method: "POST", body: { direction } }),
  submit: (id: string) => api<CourseTree>(`${CT}/courses/${id}/submit`, { method: "POST" }),
  unpublish: (id: string) => api<CourseTree>(`${CT}/courses/${id}/unpublish`, { method: "POST" }),

  saveProgress: (id: string, position_sec?: number) =>
    api<void>(`${CT}/materials/${id}/progress`, { method: "PUT", body: { position_sec } }),
  favorite: (id: string, on: boolean) => api<void>(`${CT}/materials/${id}/favorite`, { method: on ? "PUT" : "DELETE" }),
  favorites: () => api<Material[]>(`${CT}/favorites`),
  progress: (courseId: string, target: { group_id?: string; student_id?: string }) => {
    const t = target.group_id ? `group_id=${target.group_id}` : `student_id=${target.student_id}`;
    return api<ProgressReport>(`${CT}/courses/${courseId}/progress?${t}`);
  },
};

// ---- moderation ----

export type QueueItem = {
  id: string;
  kind: string;
  kind_label: string;
  ref_id: string;
  title: string;
  author_id: string;
  author_name: string;
  details: Record<string, unknown>;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  comment: string | null;
  decided_at: string | null;
  created_at: string;
};

export const moderation = {
  queue: (status = "pending") => api<QueueItem[]>(`/api/moderation/queue?status=${status}`),
  decide: (id: string, decision: "approve" | "reject", comment?: string) =>
    api<QueueItem>(`/api/moderation/queue/${id}/decide`, { method: "POST", body: { decision, comment } }),
};

// ---- assessment (банк задач) ----

import type { RobotConfig } from "@/lib/kumir";

export type TaskType = "choice" | "short" | "long" | "code" | "robot";
export type TaskStatus = CourseStatus;

export type TaskSummary = {
  id: string;
  /** Короткий номер задачи: «(100345) Задание 6». */
  number: number;
  title: string;
  type: TaskType;
  difficulty: 1 | 2 | 3;
  subject_id: string | null;
  subject_name: string | null;
  topic_id: string | null;
  topic_path: string[];
  exam_items: ExamLabel[];
  tags: string[];
  status: TaskStatus;
  owner_id: string;
  author_name: string;
  updated_at: string;
};

export type TaskPassport = {
  item_id: string; exam_id: string; kind: ExamKind; subject_name: string; title: string; number: number;
  skills: string[]; source: string; edition: string | null; files: number; students: number; percent: number | null;
};
export type TaskFull = TaskSummary & {
  answer_layout?: import("./answer-fields").AnswerLayout;
  passports?: TaskPassport[];
  statement: string;
  explanation: string;
  theory_material_id: string | null;
  file_mode: "none" | "optional" | "required";
  options: { id: string; text: string; is_correct: boolean | null }[];
  answers: { mode: "exact" | "regex"; value: string }[] | null;
  starter_code: string;
  forbidden_words: string[];
  show_failed_test: boolean;
  time_limit_s: number | null;
  memory_limit_mb: number | null;
  tests: { input: string; expected: string }[] | null;
  robot_config?: RobotConfig | null;
  review_comment: string | null;
  can_edit: boolean;
  multiple: boolean;
};

export type TaskInput = {
  title: string;
  statement: string;
  type: TaskType;
  subject_id: string | null;
  subject_name: string | null;
  topic_id: string | null;
  exam_item_ids: string[];
  difficulty: number;
  tags: string[];
  explanation: string;
  file_mode: "none" | "optional" | "required";
  options: { text: string; is_correct: boolean }[];
  answers: { mode: "exact" | "regex"; value: string }[];
  starter_code: string;
  forbidden_words: string[];
  show_failed_test: boolean;
  time_limit_s: number;
  memory_limit_mb: number;
  tests: { input: string; expected: string }[];
  robot_config?: RobotConfig | null;
};

export type EgePdfDraft = {
  number: number;
  title: string;
  statement: string;
  answer: string;
  explanation: string;
  source_url: string;
  source_name: string;
};

export type FailedTest = { number: number; input: string; expected: string; output: string };

export type CodeCaseSummary = {
  number: number;
  status: string;
  time_ms?: number | null;
  error?: string | null;
};

export type Submission = {
  id: string;
  task_id: string;
  student_id: string;
  context_type: "practice" | "assignment";
  context_id: string;
  answer: { option_ids?: string[]; text?: string; code?: string };
  files: Attachment[];
  status: "checking" | "correct" | "incorrect" | "error" | "pending_review" | "reviewed";
  score: number | null;
  failed_case: number | null;
  failed_test: FailedTest | null;
  forbidden_word: string | null;
  failure: "wrong_answer" | "runtime_error" | "time_limit" | "memory_limit" | null;
  teacher_comment: string | null;
  /** Когда проверил или изменил педагог. */
  reviewed_at?: string | null;
  created_at: string;
  checked_at: string | null;
  code_cases?: CodeCaseSummary[] | null;
  run_log: { number: number; status: string; time_ms: number; output: string; error: string }[] | null;
  task_title?: string | null;
  task_type?: TaskType | null;
};

export type ExamKind = "ege" | "oge";
export type ExamItem = { id: string; number: number; title: string };
export type Exam = { id: string; kind: ExamKind; subject_id: string; subject_name: string; title: string; items: ExamItem[] };
export type ExamLabel = { id: string; label: string; title: string };

export type ExamProgress = { attempted: number; solved: number; attempts: number; correct_attempts: number; last_at: string | null };
/** «Мои успехи» ученика: опыт, уровень, серия дней, достижения. */
export type GameAchievement = { code: string; title: string; text: string; icon: string; earned: boolean; current: number; target: number };
export type Game = {
  xp: number;
  level: { number: number; title: string; xp_from: number; xp_to: number };
  streak: number;
  best_streak: number;
  today_active: boolean;
  week: boolean[];
  solved: number;
  tests: number;
  achievements: GameAchievement[];
};

/** Этапы работы с заданием: материал (теория), практика (сами, не на оценку), контроль (проверка знаний). */
export type ExamStage = "theory" | "practice" | "control";
export type ExamBoardRow = {
  item_id: string;
  number: number;
  title: string;
  theory: boolean;
  practice: boolean;
  control: boolean;
  done: boolean;
  done_at: string | null;
  note: string | null;
  progress: ExamProgress;
  by_student: (ExamProgress & { student_id: string })[];
  tasks_in_bank: number;
};
export type ExamBoard = {
  exam: Exam;
  target_type: "student" | "group";
  target_id: string;
  can_edit: boolean;
  students: PersonRef[];
  rows: ExamBoardRow[];
};
export type ItemTaskProgress = {
  task_id: string;
  title: string;
  type: TaskType;
  attempts: number;
  solved: boolean;
  last_status: Submission["status"];
  last_at: string;
};

export type TimeMode = "none" | "total" | "per_task";
export type QuizSettings = {
  order_mode: "fixed" | "random";
  shuffle_options: boolean;
  time_mode: TimeMode;
  time_limit_s: number | null;
  /** У работ, выданных до появления оформлений, — нет (значит, классика). */
  theme?: CourseTheme;
};
/** Как проверяется код в тесте (решение №49): после сдачи, по кнопке «Проверить», педагогом. */
export type CodeCheckMode = "after" | "live" | "manual";
export type QuizItemInput = { task_id: string; points: number; solution_file: boolean; code_check?: CodeCheckMode };
/** Оформление теста: «как у курса» у привязанного к модулю, иначе обычное (решение №44). */
export type TestTheme = "classic" | "course";
/** Вид теста при модуле (решение №46): автора курса — public (ученикам и педагогам) или teachers (всем педагогам),
 *  любого другого педагога — private (только ему). */
export type TestVisibility = "public" | "teachers" | "private";
/** Модуль курса библиотеки, к которому привязан тест или работа (решение №43). */
export type ModuleRef = { id: string; title: string; course_id: string; course_title: string | null };
type TestSettings = Omit<QuizSettings, "theme">;
export type QuizInput = TestSettings & {
  title: string;
  description: string;
  grade_level: number;
  /** Предмет (решение №59): по нему оценки за работу идут в журнал предмета. */
  subject_id: string | null;
  subject_name: string | null;
  module_id: string | null;
  /** «Для всех, кто проходит курс» — только у автора курса (решение №44). */
  shared: boolean;
  items: QuizItemInput[];
};
export type Quiz = TestSettings & {
  id: string;
  title: string;
  description: string;
  subject_id: string | null;
  subject_name: string | null;
  theme: TestTheme;
  module: ModuleRef | null;
  shared: boolean;
  visibility: TestVisibility | null;
  /** Тест автора курса принят модератором вместе с курсом — его видят другие. */
  published: boolean;
  /** Показаны изменения, которые ждут проверки вместе с черновиком курса. */
  pending: boolean;
  /** false — чужой тест автора курса: только просмотр и назначение (решение №46). */
  can_edit: boolean;
  /** Тестом поделился коллега (решение №58): смотреть, назначать и делиться, без правки. */
  shared_with_me: boolean;
  /** Автор чужого теста. */
  owner_name: string | null;
  /** Модератору: new — тест ещё не принят с курсом, changed — показаны изменения на проверке (решение №46). */
  review?: "new" | "changed" | null;
  /** Можно поделиться с коллегой: свой тест или тест, которым поделились. */
  can_share: boolean;
  /** Для какого класса (1–11); у старых тестов — null. */
  grade_level: number | null;
  items: { task_id: string; points: number; solution_file: boolean; code_check: CodeCheckMode; task: TaskSummary }[];
  max_score: number;
  assignments_count: number;
  updated_at: string;
};
export type QuizSummary = {
  id: string;
  title: string;
  grade_level: number | null;
  subject_name: string | null;
  module: ModuleRef | null;
  shared: boolean;
  visibility: TestVisibility | null;
  published: boolean;
  pending: boolean;
  tasks_count: number;
  max_score: number;
  time_mode: TimeMode;
  time_limit_s: number | null;
  assignments_count: number;
  updated_at: string;
  shared_with_me: boolean;
  owner_name: string | null;
};
/** Коллега, с которым поделились тестом (решение №58). */
export type TestShare = { user_id: string; full_name: string; shared_by: string; shared_by_name: string; created_at: string; can_remove: boolean };

export type CourseTest = {
  id: string;
  title: string;
  description: string;
  owner_id: string;
  tasks_count: number;
  max_score: number;
  time_mode: TimeMode;
  time_limit_s: number | null;
  visibility: "public" | "teachers";
  self_assignment: Assignment | null;
  /** Модератору: new — ещё не принят с курсом, changed — изменения ждут проверки (решение №46). */
  review?: "new" | "changed" | null;
};

export type TaskDotStatus = "correct" | "incorrect" | "partial" | "pending" | "answered" | "empty";

export type DraftGrid = "none" | "grid5" | "lines";

export type DraftBlock = {
  id?: string;
  page: 1 | 2;
  kind: "task" | "scratch";
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  answer_box: boolean;
  grid: DraftGrid;
};

export type DraftConfig = {
  title: string;
  subtitle: string;
  back_title: string;
  instructions: string;
  footer_left: string;
  footer_right: string;
  duplex: boolean;
  show_class: boolean;
  show_variant: boolean;
  show_credentials: boolean;
  reserve_count: number;
  blocks: Omit<DraftBlock, "id">[];
};

export type DraftExportRequest = {
  spec: DraftConfig;
  print_mode: "single" | "duplex" | "split";
  include_roster: boolean;
  issue_temp_passwords: boolean;
  temp_password_expires_at?: string | null;
};

export type DraftRosterRow = {
  student_id: string;
  full_name: string;
  class_title: string;
  variant: number | null;
  login: string;
  password: string;
};

export type DraftBatch = {
  id: string;
  assignment_id: string;
  title: string;
  print_mode: "single" | "duplex" | "split";
  spec: DraftConfig;
  include_roster: boolean;
  has_temp_passwords: boolean;
  temp_password_expires_at: string | null;
  temp_passwords_revoked_at: string | null;
  temp_passwords_active: boolean;
  students_count: number;
  reserve_count: number;
  filename: string;
  roster: DraftRosterRow[];
  created_at: string;
};

export type AttemptBrief = {
  viewing_index?: number | null;
  hand_up: boolean;
  id: string;
  number: number;
  status: "in_progress" | "submitted";
  started_at: string;
  submitted_at: string | null;
  auto_submitted: boolean;
  finished_by_teacher?: boolean;
  /** Прокторинг: сервер видеосвязи видит показ экрана. */
  screen_sharing?: boolean;
  answered: number;
  /** Сколько заданий решено верно (после сдачи). */
  correct?: number | null;
  /** Таймер на весь тест / на текущее задание — когда выйдет время. */
  ends_at?: string | null;
  current_ends_at?: string | null;
  total: number;
  score: number | null;
  max_score: number;
  percent: number | null;
  grade: number | null;
  checked: boolean;
  /** Педагогу — статус каждого задания попытки для карточек контроля. */
  task_statuses?: TaskDotStatus[] | null;
};
export type Assignment = {
  practice_exam_id?: string | null;
  practice_batch_id?: string | null;
  is_module: boolean;
  hands_enabled: boolean;
  paused_at: string | null;
  id: string;
  test_id: string | null;
  /** Название назначения — его видят ученики. */
  title: string;
  /** Название теста на момент назначения — для педагога. */
  test_title: string;
  /** Класс теста на момент назначения. */
  grade_level: number | null;
  description: string;
  kind: AssignmentKind;
  target_type: "student" | "group";
  target_id: string;
  target_title: string;
  teacher_id: string;
  teacher_name: string;
  /** Смотрящий ведёт работу: автор или педагог класса с правом «Работы класса» (решение №61). */
  teacher_view?: boolean;
  lesson_id: string | null;
  module: ModuleRef | null;
  opens_at: string | null;
  deadline: string | null;
  not_open_yet: boolean;
  overdue: boolean;
  closed: boolean;
  max_attempts: number | null;
  attempts_left: number | null;
  settings: QuizSettings;
  /** Заданий — у ученика в его варианте, у педагога — в 1-м варианте. */
  tasks_count: number;
  max_score: number;
  /** Педагогу — варианты работы (решение №48); null — без вариантов. */
  variants?: AssignmentVariant[] | null;
  /** С какого процента 5, 4, 3. */
  grade_scale: GradeScaleStored;
  /** К заданиям прикладывают файлы с решением — итог после вашей проверки. */
  needs_review: boolean;
  /** Так выбрано при назначении: итог и оценка — ученику после вашей проверки (решение №49). */
  result_after_review?: boolean;
  grade_to_journal: boolean;
  grade_type_id: string | null;
  ai_proctoring_required?: boolean;
  ai_proctoring?: boolean;
  proctoring: boolean;
  created_at: string;
  students: {
    student_id: string;
    full_name: string;
    /** Номер варианта; null — у работы нет вариантов. */
    variant: number | null;
    allowed_attempts: number;
    attempts: AttemptBrief[];
    proctor_alerts: number;
  }[];
  can_start: boolean;
  /** Время сервера — для точных таймеров. */
  server_time?: string;
};
export type AssignmentUpdate = {
  title?: string;
  opens_at?: string | null;
  deadline?: string | null;
  max_attempts?: number | null;
  grade_scale?: GradeScale;
  result_after_review?: boolean;
  /** Баллы за задания по порядку — у каждого варианта свой список. */
  points?: number[][];
};
export type AssignmentPart = {
  variant: number | null;
  test_id: string | null;
  test_title: string;
  items: { task_id: string; number: number; title: string; points: number }[];
  /** Баллы в тесте сейчас — по тем же заданиям (null — задачу убрали из теста). */
  test_points: (number | null)[];
};
export type AssignmentVariant = {
  number: number;
  test_id: string;
  test_title: string;
  tasks_count: number;
  max_score: number;
  /** Таймер, порядок, оформление — как у теста варианта. */
  settings: QuizSettings;
};
/** self — самостоятельное прохождение общего теста курса (решение №44). */
export type AssignmentKind = "test" | "homework" | "live" | "self";
export type GradeScale = { five: number; four: number; three: number };
export type GradeScaleStored = { "5": number; "4": number; "3": number };
export type AssignInput = {
  kind: AssignmentKind;
  title?: string | null;
  opens_at?: string | null;
  max_attempts?: number | null;
  target_type: "student" | "group";
  target_id: string;
  lesson_id?: string | null;
  deadline?: string | null;
  grade_scale?: GradeScale;
  grade_to_journal?: boolean;
  grade_type_id?: string | null;
  ai_proctoring_required?: boolean;
  ai_proctoring?: boolean;
  proctoring?: boolean;
  /** Итог и оценка — ученику только после проверки педагогом. */
  result_after_review?: boolean;
  /** Тесты 2-го, 3-го… вариантов (решение №48); 1-й — сам тест. */
  variant_test_ids?: string[];
  /** Вручную: ученик → номер варианта; остальным — поровну автоматически. */
  variants?: Record<string, number>;
};
export type Monitoring = "off" | "screen" | "optional" | "required";
export type AttemptTask = {
  practice_correct?: boolean | null;
  practice_best?: boolean | null;
  teacher_version: number;
  task: TaskFull;
  points: number;
  answer: Submission["answer"] | null;
  files: Attachment[];
  locked: boolean;
  /** Нужно прикрепить файл с решением. */
  solution_file: boolean;
  solution_optional?: boolean;
  /** Задача с кодом: как проверяется (решение №49). */
  code_check: CodeCheckMode | null;
  /** Проверка по кнопке: последняя — сколько тестов не прошло; сколько раз проверял. */
  check: CodeCheck | null;
  result: Submission | null;
  earned: number | null;
};
export type CodeCheck = {
  failed_test: FailedTest | null;
  forbidden_word: string | null;
  status: "checking" | "correct" | "incorrect" | "error" | "hidden";
  failed: number | null;
  total: number | null;
  count: number;
  /** Хоть одна проверка прошла все тесты — она и пойдёт в оценку. */
  passed_once: boolean;
};
export type Attempt = {
  paused_at: string | null;
  hands_enabled: boolean;
  hand_up: boolean;
  module_session?: {
    practice?: boolean;
    course_title: string;
    section_title: string;
    layout: string;
    materials: (
      | { kind: "task"; task_id: string; step: number }
      | { kind: "text" | "card"; id: string | null; title: string; body: string; step: number; collapsed_by_default: boolean }
    )[];
  } | null;
  id: string;
  assignment_id: string;
  /** Самостоятельное прохождение: без проверки педагогом. */
  self_study: boolean;
  title: string;
  student_id: string;
  number: number;
  status: "in_progress" | "submitted";
  settings: QuizSettings;
  started_at: string;
  ends_at: string | null;
  current_index: number;
  current_ends_at: string | null;
  submitted_at: string | null;
  auto_submitted: boolean;
  score: number | null;
  max_score: number;
  percent: number | null;
  grade: number | null;
  checked: boolean;
  /** Работу проверяет педагог (файлы с решением). */
  needs_review: boolean;
  /** Ученику: «верно/неверно» и разбор — после проверки педагогом (решение №49). */
  results_hidden?: boolean;
  reviewed_at: string | null;
  /** Оценку поставил педагог вручную. */
  grade_override: number | null;
  grade_scale: GradeScaleStored;
  server_time: string;
  ai_proctoring?: boolean;
  proctoring: boolean;
  finished_by_teacher?: boolean;
  /** Прокторинг: сервер видит показ экрана — ответы принимаются. */
  screen_ok?: boolean;
  tasks: AttemptTask[];
};

/** Узел рубрикатора: раздел (parent_id = null) или тема внутри раздела. */
export type Topic = {
  id: string;
  subject_id: string;
  subject_name: string;
  parent_id: string | null;
  title: string;
  position: number;
  count: number;
};

export type SolveView = { task: TaskFull; submissions: Submission[]; solved: boolean; explanation: string | null };

const AS = "/api/assessment";

export type Revision = {version:number; code:string; teacher:boolean; at:string};
export type LiveState = {enabled:boolean; hand:boolean; paused:boolean; finished:boolean; edits: Record<string,{version:number; code:string}>};
export const assessment = {
  portraits:(id:string)=>api<Portraits>(`${AS}/assignments/${id}/portraits`),
  grants:(id:string)=>api<{id:string;title:string}[]>(`${AS}/colleagues/${id}/access`),
  moduleLesson: (id: string, target_id: string, mode: Monitoring = "off") =>
    api<Assignment>(`${AS}/modules/${id}/sessions`, { method: "POST", body: {
      target_id, target_type: "group", ...monitoringFlags(mode),
    } }),
  control: (id:string, param:string) => api<void>(`${AS}/assignments/${id}/control?${param}`, {method:"PUT"}),
  guide: (id:string) => api<TaskFull[][]>(`${AS}/assignments/${id}/guide`),
  hand: (id:string, raised:boolean) => api<boolean>(`${AS}/attempts/${id}/hand?raised=${raised}`, {method:"PUT"}),
  viewing: (id: string, task?: string) =>
    api<boolean>(`${AS}/attempts/${id}/viewing${task ? "?task_id=" + task : ""}`, {method: "PUT"}),
  live: (id:string) => api<LiveState>(`${AS}/attempts/${id}/live`),
  ownCodeRuns: (id: string, task: string, offset = 0) => api<Submission[]>(`${AS}/attempts/${id}/code/${task}/my-checks?offset=${offset}`),
  codeRun: (id: string, task: string, number: number) => api<Submission>(`${AS}/attempts/${id}/code/${task}/checks?number=${number}`),
  codeHistory: (id:string, task:string, after:number) => api<Revision[]>(`${AS}/attempts/${id}/code/${task}?after=${after}`),
  editCode: (id:string,task:string,code:string,base:number) => api<number>(`${AS}/attempts/${id}/code/${task}?base=${base}`,{method:"PUT",body:{code}}),
  saveEgeTasks: (tasks: TaskInput[]) => api<TaskFull[]>(`${AS}/tasks/import-ege/save`, { method: "POST", body: tasks }),
  parseEgePdf: async (file: File) => {
    const path = `${AS}/tasks/import-ege`;
    const init = { method: "POST", body: file, headers: { "Content-Type": "application/pdf" } };
    let response = await send(path, init, true);
    if (response.status === 401 && (await refreshSession())) response = await send(path, init, true);
    return parse<{ tasks: EgePdfDraft[]; images: string[] }>(response);
  },
  search: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== "" && v !== false)
        .map(([k, v]) => [k, String(v)]),
    );
    // full: true — ещё и полные задачи (условие, ответы, разбор) в details.
    return api<{ items: TaskSummary[]; total: number; details: TaskFull[] | null }>(`${AS}/tasks?${qs}`);
  },
  examIndex: (scope: "mine" | "public") =>
    api<Record<string, { count: number; skills: string[]; families?: Record<string, number> }>>(`${AS}/tasks/exam-index?scope=${scope}`),
  task: (id: string) => api<TaskFull>(`${AS}/tasks/${id}`),
  create: (data: TaskInput) => api<TaskFull>(`${AS}/tasks`, { method: "POST", body: data }),
  update: (id: string, data: TaskInput) => api<TaskFull>(`${AS}/tasks/${id}`, { method: "PUT", body: data }),
  remove: (id: string) => api<void>(`${AS}/tasks/${id}`, { method: "DELETE" }),
  copy: (id: string) => api<TaskFull>(`${AS}/tasks/${id}/copy`, { method: "POST" }),
  submitForReview: (id: string) => api<TaskFull>(`${AS}/tasks/${id}/submit`, { method: "POST" }),
  unpublish: (id: string) => api<TaskFull>(`${AS}/tasks/${id}/unpublish`, { method: "POST" }),

  solve: (id: string, contextId: string, contextType: "practice" | "assignment" = "practice", moduleId?: string) =>
    api<SolveView>(`${AS}/tasks/${id}/solve?context_type=${contextType}&context_id=${contextId}${moduleId ? "&module_id=" + moduleId : ""}`),
  answer: (
    id: string,
    contextId: string,
    answer: Submission["answer"],
    fileIds: string[] = [],
    contextType: "practice" | "assignment" = "practice",
  ) =>
    api<Submission>(`${AS}/tasks/${id}/submissions`, {
      method: "POST",
      body: { context_type: contextType, context_id: contextId, answer, file_ids: fileIds },
    }),
  submission: (id: string) => api<Submission>(`${AS}/submissions/${id}`),
  history: (studentId: string, taskId?: string) =>
    api<Submission[]>(`${AS}/students/${studentId}/submissions${taskId ? `?task_id=${taskId}` : ""}`),
  moveTask: (id: string, topicId: string) => api<TaskFull>(`${AS}/tasks/${id}/topic`, { method: "POST", body: { topic_id: topicId } }),

  topics: (scope: "mine" | "public" = "public", bank?: "general" | "exam") =>
    api<Topic[]>(`${AS}/topics?scope=${scope}${bank ? "&bank=" + bank : ""}`),
  createTopic: (data: { title: string; parent_id?: string | null; subject_id?: string; subject_name?: string }) =>
    api<Topic>(`${AS}/topics`, { method: "POST", body: data }),
  updateTopic: (id: string, data: { title?: string; position?: number }) =>
    api<Topic>(`${AS}/topics/${id}`, { method: "PATCH", body: data }),
  deleteTopic: (id: string) => api<void>(`${AS}/topics/${id}`, { method: "DELETE" }),

  exams: () => api<Exam[]>(`${AS}/exams`),
  createExam: (data: { kind: ExamKind; subject_id: string; subject_name: string; title: string }) =>
    api<Exam>(`${AS}/exams`, { method: "POST", body: data }),
  deleteExam: (id: string) => api<void>(`${AS}/exams/${id}`, { method: "DELETE" }),
  addExamItem: (examId: string, data: { number: number; title: string }) =>
    api<ExamItem>(`${AS}/exams/${examId}/items`, { method: "POST", body: data }),
  updateExamItem: (id: string, data: { number?: number; title?: string }) =>
    api<ExamItem>(`${AS}/exam-items/${id}`, { method: "PATCH", body: data }),
  deleteExamItem: (id: string) => api<void>(`${AS}/exam-items/${id}`, { method: "DELETE" }),
  examBoard: (examId: string, targetType: "student" | "group", targetId: string) =>
    api<ExamBoard>(`${AS}/exam-board?exam_id=${examId}&target_type=${targetType}&target_id=${targetId}`),
  myGame: (tz: string) => api<Game>(`${AS}/me/game?tz=${encodeURIComponent(tz)}`),
  /** Меняются только переданные поля. */
  setExamMark: (
    data: { target_type: "student" | "group"; target_id: string; item_id: string } & Partial<
      Record<ExamStage | "done", boolean> & { note: string }
    >,
  ) =>
    api<void>(`${AS}/exam-marks`, { method: "PUT", body: data }),
  examItemTasks: (studentId: string, itemId: string) =>
    api<ItemTaskProgress[]>(`${AS}/exam-board/tasks?student_id=${studentId}&item_id=${itemId}`),

  tests: (moduleId?: string) => api<QuizSummary[]>(`${AS}/tests${moduleId ? `?module_id=${moduleId}` : ""}`),
  /** Страница своих тестов (новые первыми); grade_level — класс или "none". */
  testsPage: (params: { offset: number; limit: number; grade_level?: string }) => {
    const qs = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]])));
    return api<QuizSummary[]>(`${AS}/tests?${qs}`);
  },
  test: (id: string) => api<Quiz>(`${AS}/tests/${id}`),
  attachTest: (testId: string, moduleId: string) =>
    api<void>(`${AS}/tests/${testId}/module/${moduleId}`, { method: "POST" }),
  createTest: (data: QuizInput) => api<Quiz>(`${AS}/tests`, { method: "POST", body: data }),
  updateTest: (id: string, data: QuizInput) => api<Quiz>(`${AS}/tests/${id}`, { method: "PUT", body: data }),
  deleteTest: (id: string) => api<void>(`${AS}/tests/${id}`, { method: "DELETE" }),
  testShares: (id: string) => api<TestShare[]>(`${AS}/tests/${id}/shares`),
  shareTest: (id: string, colleagueId: string) =>
    api<TestShare[]>(`${AS}/tests/${id}/shares`, { method: "POST", body: { colleague_id: colleagueId } }),
  unshareTest: (id: string, userId: string) => api<void>(`${AS}/tests/${id}/shares/${userId}`, { method: "DELETE" }),
  aiPilot: () => api<{ enabled: boolean }>(`${AS}/ai-pilot`),
  assign: (testId: string, data: AssignInput) => api<Assignment>(`${AS}/tests/${testId}/assign`, { method: "POST", body: data }),
  assignments: (
    role: "teacher" | "student",
    params: {
      lesson_id?: string;
      target_id?: string;
      module_id?: string;
      grade_level?: string;
      offset?: number;
      limit?: number;
      modules?: boolean;
      exam?: boolean;
      practice?: boolean;
      /** Педагогу: mine — выданные им; class — все работы класса target_id от всех его педагогов (решение №61). */
      scope?: "mine" | "class";
    } = {},
  ) => {
    const qs = new URLSearchParams({
      role,
      ...Object.fromEntries(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]]))),
    });
    return api<Assignment[]>(`${AS}/assignments?${qs}`);
  },
  /** Кому педагог назначал работы — для фильтра. */
  assignmentTargets: () => api<{ target_type: "group" | "student"; target_id: string; target_title: string }[]>(`${AS}/assignments/targets`),
  assignment: (id: string) => api<Assignment>(`${AS}/assignments/${id}`),
  /** Тесты «для всех» под модулем курса; ученику — с его самостоятельной работой (решение №44). */
  /** review — модератору: и тесты автора, которые проверяются вместе с курсом или черновиком. */
  courseTests: (moduleId: string, authed: boolean, review = false) =>
    api<CourseTest[]>(`${AS}/course-tests?module_id=${moduleId}${review ? "&review=true" : ""}`, readOpts(authed)),
  /** Публичный тест курса автора — для формы назначения (решение №44). */
  courseTest: (testId: string) => api<QuizSummary>(`${AS}/course-tests/${testId}`),
  startSelf: (testId: string) => api<Attempt>(`${AS}/course-tests/${testId}/start`, { method: "POST" }),
  selfWork: (studentId: string) => api<Assignment[]>(`${AS}/students/${studentId}/self-work`),
  reassign: (id: string, studentId: string, deadline?: string | null) => {
    const qs = new URLSearchParams({ student_id: studentId, ...(deadline ? { deadline } : {}) });
    return api<Assignment>(`${AS}/assignments/${id}/reassign?${qs}`, { method: "POST" });
  },
  setVariant: (id: string, studentId: string, variant: number) =>
    api<Assignment>(`${AS}/assignments/${id}/students/${studentId}/variant`, { method: "PUT", body: { variant } }),
  /** Изменить выданную работу (решение №52): поля, которых нет, не меняются. */
  updateAssignment: (id: string, data: AssignmentUpdate) => api<Assignment>(`${AS}/assignments/${id}`, { method: "PATCH", body: data }),
  assignmentParts: (id: string) => api<AssignmentPart[]>(`${AS}/assignments/${id}/parts`),
  closeAssignment: (id: string) => api<Assignment>(`${AS}/assignments/${id}/close`, { method: "POST" }),
  visit: (id: string, task?: string) =>
    api<{ok: boolean}>(`${AS}/attempts/${id}/visit` + (task ? "?task_id=" + task : ""), {method: "POST"}),
  activity: (id: string, session_id: string, events: ActivitySignal[]) =>
    api<{enabled: boolean}>(`${AS}/attempts/${id}/activity`, { method: "POST", body: {session_id, events} }),
  start: (assignmentId: string, consent = false, ai_consent_id?: string | null) =>
    api<Attempt>(`${AS}/assignments/${assignmentId}/start`, { method: "POST", body: { consent, ai_consent_id } }),
  proctorEvent: (attemptId: string, kind: ProctorEventKind) =>
    api<void>(`${AS}/attempts/${attemptId}/proctor-events`, { method: "POST", body: { kind } }),
  proctorEvents: (attemptId: string) => api<{ kind: string; at: string }[]>(`${AS}/attempts/${attemptId}/proctor-events`),
  attempt: (id: string) => api<Attempt>(`${AS}/attempts/${id}`),
  checkLesson: (attemptId: string, taskId: string) =>
    api<boolean>(`${AS}/attempts/${attemptId}/tasks/${taskId}/practice`, {method:"POST"}),
  checkCode: (attemptId: string, taskId: string, code: string, teacher_version = 0) =>
    api<Attempt>(`${AS}/attempts/${attemptId}/tasks/${taskId}/check`, { method: "POST", body: { code, teacher_version } }),
  attemptStatus: (id: string) =>
    api<{ status: "in_progress" | "submitted"; screen_ok: boolean; finished_by_teacher: boolean }>(`${AS}/attempts/${id}/status`),
  /** Педагог завершает работу ученика досрочно. */
  finishAttempt: (id: string) => api<Attempt>(`${AS}/attempts/${id}/finish`, { method: "POST" }),
  saveAnswer: (attemptId: string, taskId: string, answer: Submission["answer"], fileIds: string[] = [], teacher_version = 0) =>
    api<Attempt>(`${AS}/attempts/${attemptId}/answers/${taskId}`, { method: "PUT", body: { answer, file_ids: fileIds, teacher_version } }),
  nextTask: (attemptId: string) => api<Attempt>(`${AS}/attempts/${attemptId}/next`, { method: "POST" }),
  submitAttempt: (attemptId: string) => api<Attempt>(`${AS}/attempts/${attemptId}/submit`, { method: "POST" }),
  /** Удалить назначенный тест целиком (попытки и оценки в журнале — тоже). */
  deleteAssignment: (id: string) => api<void>(`${AS}/assignments/${id}`, { method: "DELETE" }),
  /** Добавить отдельных привязанных учеников в уже назначенную работу (решение №89). */
  addStudents: (id: string, body: { student_ids: string[]; variants?: Record<string, number> }) =>
    api<Assignment>(`${AS}/assignments/${id}/add-students`, { method: "POST", body }),
  /** Экспорт заданий теста в PDF (для учеников или с ответами и разбором). */
  exportTestPdf: (testId: string, withAnswers = false) =>
    apiFile(`${AS}/tests/${testId}/export.pdf?with_answers=${withAnswers ? "true" : "false"}`, { method: "GET" }),
  /** Экспорт заданий назначенной работы (или конкретного варианта) в PDF. */
  exportAssignmentTasksPdf: (assignmentId: string, opts?: { withAnswers?: boolean; variant?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.withAnswers) qs.set("with_answers", "true");
    if (opts?.variant) qs.set("variant", String(opts.variant));
    const q = qs.toString();
    return apiFile(`${AS}/assignments/${assignmentId}/tasks.pdf${q ? `?${q}` : ""}`, { method: "GET" });
  },
  /** Экспорт ведомости результатов класса по назначенной работе в PDF. */
  exportAssignmentResultsPdf: (assignmentId: string) =>
    apiFile(`${AS}/assignments/${assignmentId}/results.pdf`, { method: "GET" }),
  /** Скачать черновики PDF (или ZIP с ведомостью / раздельными лицом и оборотом). */
  exportDrafts: (assignmentId: string, body: DraftExportRequest) =>
    apiFile(`${AS}/assignments/${assignmentId}/drafts/export`, { body }),
  /** Уже созданные комплекты черновиков и ведомостей паролей по работе. */
  draftBatches: (assignmentId: string) =>
    api<DraftBatch[]>(`${AS}/assignments/${assignmentId}/drafts/batches`),
  downloadDraftBatch: (assignmentId: string, batchId: string) =>
    apiFile(`${AS}/assignments/${assignmentId}/drafts/batches/${batchId}/download`, { method: "GET" }),
  revokeDraftBatchPasswords: (assignmentId: string, batchId: string) =>
    api<{ revoked: number; batch: DraftBatch }>(
      `${AS}/assignments/${assignmentId}/drafts/batches/${batchId}/revoke-passwords`,
      { method: "POST" },
    ),
  deleteDraftBatch: (assignmentId: string, batchId: string) =>
    api<void>(`${AS}/assignments/${assignmentId}/drafts/batches/${batchId}`, { method: "DELETE" }),
  /** Убрать работу у учеников: перечисленных и/или у всех несдавших. */
  removeStudents: (id: string, body: { student_ids?: string[]; not_submitted?: boolean }) =>
    api<{ removed: number; deleted: boolean }>(`${AS}/assignments/${id}/remove-students`, { method: "POST", body }),
  recheck: (submissionId: string) => api<Submission>(`${AS}/submissions/${submissionId}/recheck`, { method: "POST" }),
  /** Проверка работы педагогом: засчитать задания (только изменённые) и оценка (null — по критериям). */
  /** points — сколько баллов засчитать за задание (от 0 до максимума). */
  reviewAttempt: (attemptId: string, points: Record<string, number>, grade: number | null) =>
    api<Attempt>(`${AS}/attempts/${attemptId}/review`, { method: "POST", body: { points, grade } }),

  review: (id: string, score: number, comment: string) =>
    api<Submission>(`${AS}/submissions/${id}/review`, { method: "POST", body: { score, comment } }),
};

// ---------- видеосвязь ----------

export type VideoRoom = {
  lesson_id: string;
  title: string;
  is_teacher: boolean;
  status: "waiting" | "active" | "ended";
  started_at: string | null;
  lesson_ends_at: string;
  limit_ends_at: string | null;
  end_reason: string | null;
  screen_share: string[];
  recording: "starting" | "active" | "stopping" | null;
  max_participants: number;
  external_url: string | null;
};
export type VideoJoin = { url: string; token: string; room: VideoRoom };
export type LessonRecording = {
  id: string;
  lesson_id: string;
  title: string;
  status: "recording" | "ready" | "failed";
  error: string | null;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  size: number | null;
  expires_at: string | null;
  url: string | null;
  download_url: string | null;
  can_delete: boolean;
};

const VD = "/api/video";

export const video = {
  room: (lessonId: string) => api<VideoRoom>(`${VD}/rooms/${lessonId}`),
  join: (lessonId: string) => api<VideoJoin>(`${VD}/rooms/${lessonId}/join`, { method: "POST" }),
  screenShare: (lessonId: string, studentId: string, allowed: boolean) =>
    api<VideoRoom>(`${VD}/rooms/${lessonId}/screen-share`, { method: "POST", body: { student_id: studentId, allowed } }),
  recording: (lessonId: string, action: "start" | "stop") =>
    api<VideoRoom>(`${VD}/rooms/${lessonId}/recording?action=${action}`, { method: "POST" }),
  end: (lessonId: string) => api<VideoRoom>(`${VD}/rooms/${lessonId}/end`, { method: "POST" }),
  recordings: (lessonId?: string) => api<LessonRecording[]>(`${VD}/recordings${lessonId ? `?lesson_id=${lessonId}` : ""}`),
  deleteRecording: (id: string) => api<void>(`${VD}/recordings/${id}`, { method: "DELETE" }),
  proctorJoin: (assignmentId: string) => api<ProctorJoin>(`${VD}/proctoring/${assignmentId}/join`, { method: "POST" }),
  proctorQuality: (id: string, signal: AbortSignal) =>
    api<ProctorQuality>(`${VD}/proctoring/${id}/quality`, { signal }),
  proctorRecordings: (assignmentId: string) => api<ProctorRecording[]>(`${VD}/proctoring/${assignmentId}/recordings`),
};

/** Показ экрана на интерактивной доске по коду (решение №53). Доска — без входа в аккаунт. */
export type BoardCreated = { id: string; code: string; secret: string; expires_at: string };
export type BoardStatus = {
  status: "waiting" | "live" | "ended" | "expired";
  code: string;
  expires_at: string;
  teacher_name: string | null;
  url: string | null;
  token: string | null;
};
export const board = {
  create: () => api<BoardCreated>(`${VD}/board/sessions`, { method: "POST", auth: false }),
  status: (id: string, secret: string) =>
    api<BoardStatus>(`${VD}/board/sessions/${id}?secret=${encodeURIComponent(secret)}`, { auth: false }),
  end: (id: string, secret: string) =>
    api<void>(`${VD}/board/sessions/${id}/end?secret=${encodeURIComponent(secret)}`, { method: "POST", auth: false }),
  pair: (code: string) => api<{ id: string; url: string; token: string }>(`${VD}/board/pair`, { method: "POST", body: { code } }),
  stop: (id: string) => api<void>(`${VD}/board/sessions/${id}/stop`, { method: "POST" }),
};

export type ProctorEventKind =
  | "screen_share_started"
  | "screen_share_stopped"
  | "tab_hidden"
  | "tab_visible"
  | "focus_lost"
  | "focus_back"
  | "camera_requested"
  | "camera_on"
  | "camera_off";
export type ProctorJoin = {
  url: string;
  token: string;
  role: "teacher" | "student";
  title: string;
  students: { id: string; full_name: string; attempt_id: string | null }[];
};
export type ProctorQuality = {
  checked_at: string;
  rows: {
    student_id: string;
    attempt_id: string;
    recording: "active" | "starting" | "no_screen" | "missing" | "failed" | "unknown";
    telemetry: "ok" | "starting" | "delayed" | "missing" | "off" | "revoked";
    age_s: number | null;
    width: number | null;
    height: number | null;
  }[];
};

export type ProctorRecording = {
  id: string;
  student_id: string;
  student_name: string;
  attempt_id: string | null;
  status: "recording" | "ready" | "failed";
  started_at: string;
  duration_s: number | null;
  url: string | null;
  download_url: string | null;
  expires_at: string | null;
};

// ---------- маркетплейс ----------

export type TutorLevel = "1-4" | "5-9" | "10-11" | "student" | "adult";
export type TutorFormat = "individual" | "group";
export type Presence = { online: boolean; last_seen_at: string | null };
export type TutorCard = {
  user_id: string;
  full_name: string;
  photo_url: string | null;
  headline: string;
  subjects: SubjectRef[];
  levels: TutorLevel[];
  formats: TutorFormat[];
  price: number | null;
  experience_years: number | null;
  rating: number | null;
  reviews_count: number;
  education_verified: boolean;
  presence: Presence;
};
export type EducationDoc = {
  id: string;
  title: string;
  institution: string;
  year: number;
  status: "pending" | "approved" | "rejected" | null;
  comment: string | null;
  filename: string | null;
  file_url: string | null;
};
export type TutorPublic = TutorCard & {
  about: string;
  published: boolean;
  share_url: string;
  education: EducationDoc[];
  blocked_reason?: string | null;
};
export type MyTutorProfile = {
  profile: TutorPublic;
  photo_file_id: string | null;
  missing: string[];
  education: EducationDoc[];
  blocked_reason: string | null;
  /** Согласие на распространение ПД уже дано. */
  public_consent: boolean;
};
export type TutorProfileInput = {
  published: boolean;
  headline: string;
  about: string;
  photo_file_id: string | null;
  subject_ids: string[];
  levels: TutorLevel[];
  formats: TutorFormat[];
  price: number | null;
  experience_years: number | null;
  public_consent?: boolean;
};
export type TutorSearch = {
  subject_id?: string;
  level?: TutorLevel | "";
  format?: TutorFormat | "";
  price_min?: number | "";
  price_max?: number | "";
  min_rating?: number | "";
  verified?: boolean;
  q?: string;
  sort?: "rating" | "price_asc" | "price_desc" | "new";
  offset?: number;
};

const MK = "/api/marketplace";

export const marketplace = {
  myProfile: () => api<MyTutorProfile>(`${MK}/me/profile`),
  saveProfile: (data: TutorProfileInput) => api<MyTutorProfile>(`${MK}/me/profile`, { method: "PUT", body: data }),
  addEducation: (data: { title: string; institution: string; year: number; file_id: string }) =>
    api<MyTutorProfile>(`${MK}/me/education`, { method: "POST", body: data }),
  deleteEducation: (id: string) => api<MyTutorProfile>(`${MK}/me/education/${id}`, { method: "DELETE" }),
  search: (params: TutorSearch, authed: boolean) => {
    const qs = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== "" && v !== false)
        .map(([k, v]) => [k, String(v)]),
    );
    return api<{ items: TutorCard[]; total: number }>(`${MK}/tutors?${qs}`, readOpts(authed));
  },
  tutor: (id: string, authed: boolean) => api<TutorPublic>(`${MK}/tutors/${id}`, readOpts(authed)),
  /** Опубликованные профили по списку id (для редактора главной). */
  tutorsByIds: (ids: string[]) =>
    ids.length
      ? api<{ items: TutorCard[]; total: number }>(`${MK}/tutors?${new URLSearchParams(ids.map((id) => ["ids", id]))}&limit=50`, { auth: false })
      : Promise.resolve({ items: [] as TutorCard[], total: 0 }),
  educationForModerator: (id: string) => api<EducationDoc>(`${MK}/moderation/education/${id}`),

  competencies: (subjectId: string) => api<Competency[]>(`${MK}/competencies?subject_id=${subjectId}`, { auth: false }),
  createCompetency: (subjectId: string, title: string) =>
    api<Competency>(`${MK}/competencies`, { method: "POST", body: { subject_id: subjectId, title } }),
  updateCompetency: (id: string, data: { title?: string; position?: number }) =>
    api<Competency>(`${MK}/competencies/${id}`, { method: "PATCH", body: data }),
  deleteCompetency: (id: string) => api<void>(`${MK}/competencies/${id}`, { method: "DELETE" }),

  createRequest: (data: RequestInput) => api<LessonRequest>(`${MK}/requests`, { method: "POST", body: data }),
  myRequests: () => api<LessonRequest[]>(`${MK}/requests/mine`),
  closeRequest: (id: string) => api<LessonRequest>(`${MK}/requests/${id}/close`, { method: "POST" }),
  openRequests: (params: { subject_id?: string; all_subjects?: boolean } = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
    return api<LessonRequest[]>(`${MK}/requests/open?${qs}`);
  },
  respond: (requestId: string, data: { price?: number | null; message: string }) =>
    api<Negotiation>(`${MK}/requests/${requestId}/respond`, { method: "POST", body: data }),
  myResponses: () => api<LessonRequest[]>(`${MK}/responses/mine`),
  negotiation: (id: string) => api<Negotiation>(`${MK}/responses/${id}`),
  proposePrice: (id: string, price: number) => api<Negotiation>(`${MK}/responses/${id}/price`, { method: "POST", body: { price } }),
  agree: (id: string) => api<Negotiation>(`${MK}/responses/${id}/agree`, { method: "POST" }),
  decline: (id: string) => api<Negotiation>(`${MK}/responses/${id}/decline`, { method: "POST" }),

  reviews: (tutorId: string, authed: boolean, offset = 0) =>
    api<ReviewsPage>(`${MK}/tutors/${tutorId}/reviews?offset=${offset}`, readOpts(authed)),
  saveReview: (tutorId: string, data: { rating: number; text: string }) =>
    api<MyReview>(`${MK}/tutors/${tutorId}/review`, { method: "PUT", body: data }),
  myReviews: () => api<MyReview[]>(`${MK}/reviews/mine`),
  deleteReview: (id: string) => api<void>(`${MK}/reviews/${id}`, { method: "DELETE" }),
  reviewsAboutMe: () => api<TutorReview[]>(`${MK}/me/reviews`),
  replyReview: (id: string, text: string) => api<TutorReview>(`${MK}/reviews/${id}/reply`, { method: "PUT", body: { text } }),
  disputeReview: (id: string, reason: string) =>
    api<TutorReview>(`${MK}/reviews/${id}/dispute`, { method: "POST", body: { reason } }),
  removeReview: (id: string, reason: string) =>
    api<void>(`${MK}/moderation/reviews/${id}`, { method: "DELETE", body: { reason } }),

  offers: (params: { subject_id?: string; level?: string; price_max?: number | "" }, authed: boolean) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
    return api<GroupOffer[]>(`${MK}/offers?${qs}`, readOpts(authed));
  },
  offer: (id: string, authed: boolean) => api<GroupOffer>(`${MK}/offers/${id}`, readOpts(authed)),
  tutorOffers: (tutorId: string, authed: boolean) => api<GroupOffer[]>(`${MK}/tutors/${tutorId}/offers`, readOpts(authed)),
  myOffers: () => api<GroupOffer[]>(`${MK}/offers/mine`),
  enrolledOffers: () => api<GroupOffer[]>(`${MK}/offers/enrolled`),
  createOffer: (data: OfferInput) => api<GroupOffer>(`${MK}/offers`, { method: "POST", body: data }),
  updateOffer: (id: string, data: OfferInput) => api<GroupOffer>(`${MK}/offers/${id}`, { method: "PUT", body: data }),
  extendOffer: (id: string, enrollUntil: string, startDate?: string) =>
    api<GroupOffer>(`${MK}/offers/${id}/extend`, { method: "POST", body: { enroll_until: enrollUntil, start_date: startDate ?? null } }),
  startOffer: (id: string) => api<GroupOffer>(`${MK}/offers/${id}/start`, { method: "POST" }),
  cancelOffer: (id: string) => api<GroupOffer>(`${MK}/offers/${id}/cancel`, { method: "POST" }),
  joinOffer: (id: string) => api<GroupOffer>(`${MK}/offers/${id}/join`, { method: "POST" }),
  leaveOffer: (id: string) => api<GroupOffer>(`${MK}/offers/${id}/leave`, { method: "POST" }),
  /** Рекламная плашка набора для выбранных классов педагога (решение №92). */
  offerPromo: (offerId: string) => api<OfferPromo>(`${MK}/offers/${offerId}/promo`),
  saveOfferPromo: (
    offerId: string,
    body: {
      enabled: boolean;
      text: string;
      button_text: string;
      dismiss_mode: "forever" | "session";
      target_group_ids: string[];
    },
  ) => api<OfferPromo>(`${MK}/offers/${offerId}/promo`, { method: "PUT", body }),
  activePromos: () => api<ActivePromo[]>(`${MK}/promos/active`),
  dismissPromo: (offerId: string) => api<void>(`${MK}/promos/${offerId}/dismiss`, { method: "POST" }),

  pendingTrials: () => api<TrialFollowup[]>(`${MK}/trials/pending`),
  answerTrial: (lessonId: string, decision: "continue" | "stop", comment: string) =>
    api<TrialFollowup>(`${MK}/trials/${lessonId}/answer`, { method: "POST", body: { decision, comment } }),
};

export type OfferPromo = {
  offer_id: string;
  enabled: boolean;
  text: string;
  button_text: string;
  dismiss_mode: "forever" | "session";
  target_group_ids: string[];
  dismissed_count: number;
  updated_at: string | null;
};

export type ActivePromo = {
  offer_id: string;
  title: string;
  text: string;
  button_text: string;
  dismiss_mode: "forever" | "session";
  tutor_name: string;
  seats_left: number;
};

export type OfferSchedule = {
  weekdays: number[];
  time: string;
  duration_min: 30 | 45 | 60 | 90 | 120;
  start_date: string;
  lessons_count: number | null;
  timezone: string;
};
export type OfferStatus = "recruiting" | "underfilled" | "started" | "closed" | "cancelled";
export type GroupOffer = {
  id: string;
  tutor: { id: string; full_name: string; photo_url: string | null; rating: number | null; reviews_count: number };
  title: string;
  subject: SubjectRef;
  levels: TutorLevel[];
  description: string;
  program: string[];
  schedule: OfferSchedule;
  price: number;
  min_students: number;
  max_students: number;
  enroll_until: string;
  private: boolean;
  status: OfferStatus;
  enrolled_count: number;
  seats_left: number;
  joinable: boolean;
  enrolled: boolean;
  is_owner: boolean;
  share_url: string;
  students: { id: string; full_name: string; enrolled_at: string }[] | null;
  started_at: string | null;
  created_at: string;
};
export type OfferInput = {
  title: string;
  subject_id: string;
  levels: TutorLevel[];
  description: string;
  program: string[];
  schedule: OfferSchedule;
  price: number;
  min_students: number;
  max_students: number;
  enroll_until: string;
  private: boolean;
};
export type TrialFollowup = {
  lesson_id: string;
  tutor: { id: string; full_name: string; photo_url: string | null; rating: number | null; reviews_count: number };
  title: string;
  lesson_starts_at: string;
  status: "pending" | "continue" | "stop";
  comment: string;
  answered_at: string | null;
  reviewed: boolean;
};

export type ReviewStatus = "pending" | "approved" | "rejected" | "removed";
export type ReviewPublic = { id: string; student_name: string; rating: number; text: string; published_at: string; reply: string | null };
export type MyReview = {
  id: string;
  tutor_id: string;
  tutor_name: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  comment: string | null;
  reply: string | null;
  updated_at: string;
};
export type TutorReview = ReviewPublic & {
  reply_text: string | null;
  reply_status: "pending" | "approved" | "rejected" | null;
  reply_comment: string | null;
  dispute_id: string | null;
  dispute_status: "open" | "upheld" | "dismissed" | null;
  dispute_comment: string | null;
};
export type ReviewsPage = {
  items: ReviewPublic[];
  total: number;
  rating: number | null;
  reviews_count: number;
  distribution: Record<string, number>;
  can_review: boolean;
  mine: MyReview | null;
};

export type Competency = { id: string; subject_id: string; title: string; position: number };
export type RequestGoal = "ege" | "oge" | "school" | "gaps" | "olympiad" | "other";
export type RequestSchedule = { weekdays: number[] };
export type RequestInput = {
  tutor_id?: string | null;
  subject_id: string;
  goal: RequestGoal;
  current_ids: string[];
  desired_ids: string[];
  schedule: RequestSchedule;
  price: number;
  duration_min: 30 | 45 | 60 | 90;
  comment: string;
};
export type PersonBrief = { id: string; full_name: string; photo_url: string | null; rating: number | null; reviews_count: number };
export type DealResponse = {
  id: string; // он же id чата переговоров
  request_id: string;
  tutor: PersonBrief;
  status: "active" | "agreed" | "closed";
  price: number;
  proposed_by: "student" | "tutor";
  message: string;
  agreed_at: string | null;
  created_at: string;
};
export type LessonRequest = {
  id: string;
  student: PersonBrief;
  tutor_id: string | null;
  direct: boolean;
  subject_id: string;
  subject_name: string;
  goal: RequestGoal;
  current: string[];
  desired: string[];
  schedule: RequestSchedule;
  price: number;
  duration_min: number;
  comment: string;
  status: "open" | "agreed" | "closed" | "expired";
  expires_at: string;
  closed_at: string | null;
  created_at: string;
  responses: DealResponse[];
};
export type Negotiation = { response: DealResponse; request: LessonRequest; role: "student" | "tutor"; can_agree: boolean };

// ---- billing (подписка педагога) ----

const BL = "/api/billing";

export type BillingPayment = {
  id: string;
  purpose: string;
  description: string;
  amount_rub: number;
  status: "pending" | "succeeded" | "canceled";
  recurring: boolean;
  confirmation_url: string | null;
  error: string | null;
  created_at: string;
  paid_at: string | null;
};
export type SubscriptionState = {
  receipt_email: string | null;
  payment_mode: "fake" | "test" | "live" | "disabled";
  plan: "free" | "basic" | "student";
  offer_plan: "basic" | "student";
  plus_active: boolean;
  teacher_benefits: boolean;
  period_end: string | null;
  auto_renew: boolean;
  payment_method_title: string | null;
  price_rub: number;
  pending_payment: BillingPayment | null;
};

export const billing = {
  subscription: () => api<SubscriptionState>(`${BL}/subscription`),
  checkout: (autoRenew: boolean, receipt_email?: string) =>
    api<BillingPayment>(`${BL}/subscription/checkout`, { method: "POST", body: { auto_renew: autoRenew, accept_offer: true, receipt_email } }),
  setAutoRenew: (enabled: boolean) => api<SubscriptionState>(`${BL}/subscription/auto-renew`, { method: "PUT", body: { enabled } }),
  forgetCard: () => api<SubscriptionState>(`${BL}/subscription/payment-method`, { method: "DELETE" }),
  payments: () => api<BillingPayment[]>(`${BL}/payments`),
  payment: (id: string) => api<BillingPayment>(`${BL}/payments/${id}`),
  /** Только для поддельного провайдера: тестовая страница оплаты сообщает результат. */
  fakeResult: (id: string, outcome: "success" | "cancel", cardLast4: string) =>
    api<BillingPayment>(`${BL}/fake-provider/payments/${id}`, { method: "POST", body: { outcome, card_last4: cardLast4 } }),
};

// ---- аналитика (academic) ----

export type AnalyticsPeriod = { from: string; to: string; subject?: string };
export type TrendPoint = { week: string; average: number | null; attendance_rate: number | null };
export type HeatDay = { day: string; marked: number; missed: number; rate: number };
export type GroupReport = {
  title: string;
  subject: string | null;
  period_from: string;
  period_to: string;
  extended: boolean;
  stats: Stats;
  students: { id: string; full_name: string; current: boolean; stats: Stats; delta: number | null; trend: TrendPoint[] | null }[];
  distribution: Record<string, number> | null;
  trend: TrendPoint[] | null;
  heatmap: HeatDay[] | null;
};
export type StudentReport = {
  full_name: string;
  period_from: string;
  period_to: string;
  extended: boolean;
  stats: Stats;
  subjects: { subject: string; stats: Stats; class_average: number | null }[];
  grades: { at: string; value: number; subject: string | null; grade_type: string; comment: string }[] | null;
  trend: TrendPoint[] | null;
};
export type Summary = {
  period_from: string;
  period_to: string;
  rows: { group_id: string | null; title: string; students: number; stats: Stats; below_three: number }[];
  total: Stats;
};

function periodQs(p: AnalyticsPeriod, extra: Record<string, string> = {}): string {
  const tz = timezone();
  return new URLSearchParams({ from: p.from, to: p.to, tz, ...(p.subject ? { subject: p.subject } : {}), ...extra }).toString();
}

export const analytics = {
  group: (groupId: string, p: AnalyticsPeriod) => api<GroupReport>(`${AC}/analytics/groups/${groupId}?${periodQs(p)}`),
  student: (studentId: string, p: AnalyticsPeriod) => api<StudentReport>(`${AC}/analytics/students/${studentId}?${periodQs(p)}`),
  summary: (p: AnalyticsPeriod) => api<Summary>(`${AC}/analytics/summary?${periodQs(p)}`),
  /** Выгрузка: path — "groups/<id>", "students/<id>" или "summary". */
  export: (path: string, p: AnalyticsPeriod, format: "pdf" | "xlsx") =>
    apiFile(`${AC}/analytics/${path}/export?${periodQs(p, { format })}`, { method: "GET" }),
};

// ---- админ-панель ----

export type AdminUser = PersonName & {
  id: string;
  full_name: string;
  email: string | null;
  login: string | null;
  phone: string | null;
  roles: string[];
  status: "active" | "pending_verification" | "banned" | "deleted";
  status_reason: string | null;
  two_factor_method: string | null;
  managed_by_teacher_id: string | null;
  email_verified: boolean;
  created_at: string;
  last_seen_at: string | null;
  deleted_at: string | null;
  restore_until: string | null;
  timezone: string;
};
export type UserStats = {
  total: number;
  by_role: Record<string, number>;
  by_status: Record<string, number>;
  dau: number;
  wau: number;
  mau: number;
  series: { day: string; active: number; registrations: number }[];
};
export type AuditRecord = { event_id: string; type: string; producer: string; actor_id: string | null; occurred_at: string; data: Record<string, unknown> };
export type AuditStats = {
  activity: { type: string; title: string; total: number; by_day: Record<string, number> }[];
  top_teachers: { actor_id: string; actions: number }[];
};
export type AdminPayment = BillingPayment & {
  user_id: string;
  provider: string;
  provider_payment_id: string | null;
  receipt_email: string | null;
  profile_email: string | null;
  receipt_state: "queued" | "sent" | "failed" | null;
  receipt_sent_at: string | null;
};
export type BillingStats = {
  subscribers: number;
  auto_renew: number;
  ever_paid: number;
  revenue_rub: number;
  months: { month: string; revenue_rub: number; payments: number }[];
};

function qs(params: Record<string, string | number | boolean | undefined | null | string[]>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else q.set(k, String(v));
  }
  return q.toString();
}

export type AdminContentKind = "course" | "task" | "template" | "offer" | "tutor";
const CONTENT_PATHS: Record<AdminContentKind, string> = {
  course: "/api/content/admin/courses",
  task: "/api/assessment/admin/tasks",
  template: "/api/academic/admin/plan-templates",
  offer: "/api/marketplace/admin/offers",
  tutor: "/api/marketplace/admin/tutors",
};

export const admin = {
  users: (p: { q?: string; role?: string; status?: string; ids?: string[]; limit?: number; offset?: number }) =>
    api<{ items: AdminUser[]; total: number }>(`${ID}/admin/users?${qs(p)}`),
  user: (id: string) => api<AdminUser>(`${ID}/admin/users/${id}`),
  editUser: (id: string, data: { name?: PersonName; email?: string; login?: string; timezone?: string }) =>
    api<AdminUser>(`${ID}/admin/users/${id}`, { method: "PATCH", body: data }),
  setRoles: (id: string, roles: string[]) => api<AdminUser>(`${ID}/admin/users/${id}/roles`, { method: "PUT", body: { roles } }),
  ban: (id: string, reason: string) => api<AdminUser>(`${ID}/admin/users/${id}/ban`, { method: "POST", body: { reason } }),
  unban: (id: string) => api<AdminUser>(`${ID}/admin/users/${id}/unban`, { method: "POST" }),
  remove: (id: string, reason: string) => api<AdminUser>(`${ID}/admin/users/${id}/delete`, { method: "POST", body: { reason } }),
  restore: (id: string) => api<AdminUser>(`${ID}/admin/users/${id}/restore`, { method: "POST" }),
  resetPassword: (id: string) => api<{ password: string }>(`${ID}/admin/users/${id}/reset-password`, { method: "POST" }),
  userStats: (days = 30) => api<UserStats>(`${ID}/admin/stats?days=${days}`),

  audit: (p: { type_prefix?: string; user_id?: string; actor_id?: string; before?: string; limit?: number }) =>
    api<AuditRecord[]>(`/api/audit/audit?${qs(p)}`),
  auditStats: (days = 30) => api<AuditStats>(`/api/audit/audit/stats?days=${days}`),

  settings: () => api<Record<string, number>>(`${BL}/admin/settings`),
  saveSettings: (values: Record<string, number>) => api<Record<string, number>>(`${BL}/admin/settings`, { method: "PUT", body: { values } }),
  sendReceipt: (id: string, email: string, content: string) =>
    api<{ state: "queued" }>(`${BL}/admin/payments/${id}/receipt`, { method: "POST", body: { email, content } }),
  payments: (p: { status?: string; email?: string; missing?: boolean; user_id?: string; limit?: number; offset?: number }) => api<AdminPayment[]>(`${BL}/admin/payments?${qs(p)}`),
  billingStats: () => api<BillingStats>(`${BL}/admin/stats`),
  /** Снять любой контент с платформы без очереди модерации / вернуть. */
  removeContent: (kind: AdminContentKind, id: string, reason: string) =>
    api<unknown>(`${CONTENT_PATHS[kind]}/${id}/${kind === "tutor" ? "hide" : "remove"}`, { method: "POST", body: { reason } }),
  restoreContent: (kind: AdminContentKind, id: string) =>
    api<unknown>(`${CONTENT_PATHS[kind]}/${id}/${kind === "tutor" ? "unhide" : "restore"}`, { method: "POST" }),
  grant: (userId: string, days: number, reason: string, plan: "basic" | "student") =>
    api<{ period_end: string }>(`${BL}/admin/subscriptions/${userId}/grant`, { method: "POST", body: { days, reason, plan } }),
};

// ---- главная страница и новости (администратор) ----

export const site = {
  landing: () => api<LandingOut>(`${CT}/admin/site/landing`),
  saveLanding: (data: Landing) => api<LandingOut>(`${CT}/admin/site/landing`, { method: "PUT", body: data }),
  news: () => api<NewsSummary[]>(`${CT}/admin/site/news`),
  newsItem: (id: string) => api<NewsFull>(`${CT}/admin/site/news/${id}`),
  createNews: (data: NewsInput) => api<NewsFull>(`${CT}/admin/site/news`, { method: "POST", body: data }),
  updateNews: (id: string, data: NewsInput) => api<NewsFull>(`${CT}/admin/site/news/${id}`, { method: "PUT", body: data }),
  deleteNews: (id: string) => api<void>(`${CT}/admin/site/news/${id}`, { method: "DELETE" }),
};
export type NewsInput = {
  title: string;
  slug?: string | null;
  summary: string;
  body: string;
  cover_file_id: string | null;
  status: "draft" | "published";
};

// ---------- доски (решение №60) ----------

const WB = "/api/whiteboard";

export type BoardAccess = "none" | "read" | "edit";
export type PaperStyle = "plain" | "lines_narrow" | "lines" | "lines_wide" | "grid_small" | "grid" | "grid_big" | "dots";
export type PaperColor = "white" | "cream" | "yellow" | "blue" | "green" | "pink" | "gray" | "chalk";
/** owner — педагог доски; edit — ученик, которому разрешено рисовать; read — только смотрит. */
export type BoardRole = "owner" | "edit" | "read";
export type BoardSummary = {
  id: string;
  title: string;
  owner_id: string;
  owner_name: string;
  lesson_id: string | null;
  lesson_starts_at: string | null;
  group_id: string | null;
  student_id: string | null;
  /** Кому видна: класс или ученик. */
  target_title: string | null;
  access: BoardAccess;
  paper_style: PaperStyle;
  paper_color: PaperColor;
  role: BoardRole;
  items_count: number;
  updated_at: string;
};
export type BoardItemKind = "stroke" | "shape" | "text" | "image" | "formula";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BoardItem = { id: string; kind: BoardItemKind; data: any; z: number; author_id?: string };
export type Board = BoardSummary & { items: BoardItem[] };

export const whiteboard = {
  list: (params: { kind?: "all" | "lesson" | "free"; offset?: number; limit?: number } = {}) => {
    const qs = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])));
    return api<BoardSummary[]>(`${WB}/boards?${qs}`);
  },
  create: (data: { title: string; group_id?: string | null; student_id?: string | null; access?: BoardAccess }) =>
    api<Board>(`${WB}/boards`, { method: "POST", body: data }),
  get: (id: string) => api<Board>(`${WB}/boards/${id}`),
  update: (
    id: string,
    data: {
      title?: string;
      access?: BoardAccess;
      paper_style?: PaperStyle;
      paper_color?: PaperColor;
      target?: { group_id?: string | null; student_id?: string | null };
    },
  ) => api<BoardSummary>(`${WB}/boards/${id}`, { method: "PATCH", body: data }),
  remove: (id: string) => api<void>(`${WB}/boards/${id}`, { method: "DELETE" }),
  /** Доска занятия: педагог открывает (первый раз — создаётся). */
  openLesson: (lessonId: string) => api<BoardSummary>(`${WB}/lessons/${lessonId}/board`, { method: "POST" }),
  /** Доска занятия для ученика: 404 — педагог её не открывал или закрыл доступ. */
  lessonBoard: (lessonId: string) => api<BoardSummary>(`${WB}/lessons/${lessonId}/board`),
  ops: (id: string, data: { upsert?: BoardItem[]; delete?: string[] }) =>
    api<void>(`${WB}/boards/${id}/ops`, { method: "POST", body: data }),
};

export type PlusFrame = "aurora" | "fire" | "bolt" | "neon" | "space" | "ice" | "pixel";
export type PlusStyle = { frame: PlusFrame; motion: string | null };
export const plus = {
  styles: (ids: string[]) => api<Record<string, PlusStyle>>(`${ID}/plus/${accessToken ? "styles" : "public"}`, { method: "POST", body: { ids }, auth: !!accessToken }),
  save: (frame: PlusFrame, motionId?: string | null) =>
    api<void>(`${ID}/plus/style`, { method: "PUT", body: { frame, motion_id: motionId } }),
};

export type Ornament = "none" | "sprout" | "crown" | "bow" | "star";
export type PetChoice = { kind: "gecko"; name: string; visible: boolean; accessory: Ornament };
export type Pet = PetChoice & { days: number };
export const pets = {
  visit: () => api<Pet | null>(`${ID}/plus/pet/visit`, { method: "POST" }),
  save: (body: PetChoice) => api<Pet>(`${ID}/plus/pet`, { method: "PUT", body }),
};
