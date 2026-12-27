import { api, apiFile, video } from "@/lib/api";

export type Risk = "high" | "questions" | "insufficient" | "clean";
export type Verdict = "correct" | "false_positive";
export type Student = { student_id: string; full_name: string; proctor_alerts: number };
export type Summary = {
  attempt_id: string;
  attempt_number: number;
  student_id: string;
  order_id: string;
  risk: Risk;
  demo: boolean;
  model: string;
  expires_at: string;
  metrics?: {
    grid?: { id: string; number: number; risk: Risk; reviewed: boolean; duration_ms: number; frames: number }[];
    duration_ms: number;
    away_ms: number;
    frames: number;
    pastes: number;
    tabs: number;
    tasks: number;
    reviewed: number;
    flagged: number;
  };
};
export type Frame = {
  media_id: string;
  at_ms: number;
  recording_id: string;
  offset_ms: number;
  width: number;
  height: number;
  observation?: {
    application: string;
    alongside?: string;
    description: string;
    activity: string;
    category: string;
  };
};
export type Feedback = { verdict: Verdict; comment: string | null; reviewed_at: string };
export type Task = {
  frame_labels?: Record<string, string>;
  id: string;
  number: number;
  risk: Risk;
  analysis_version?: number;
  rule_version: number;
  duration_ms: number;
  away_ms: number;
  intervals: number[][];
  applications: string[];
  events: { kind: string; at_ms: number; size?: number | null }[];
  counts: Record<string, number>;
  explanation: string;
  limitations: string[];
  evidence_available: boolean;
  evidence_expires_at: string;
  evidence: Frame[];
  reel?: Frame[];
  readable: number;
  frame_count: number;
  behavior?: {
    episodes?: {
      visit: number;
      source: string;
      status: string;
      images: { at: number; kind: string }[];
      paste_ms?: number;
      saved_ms?: number;
    }[];
    journey?: {
      submitted_ms?: number | null;
      outside_saves: number;
      outside_pastes: number;
      inserts: {
        visit: number; paste_ms: number; size: number; saved_growth: boolean; changed_later: boolean;
        source: string | null; seen_ms: number | null; return_ms: number | null;
        saved_ms: number | null; edit_ms: number | null; late_save_ms?: number; late_same_length?: boolean;
      }[];
      visits: {
        start: number; end: number; saves: number; edits: number;
        steps: { at: number; kind: string; value: string | number | null }[];
      }[];
    };
    changes: number;
    pastes: number;
    active_before_change_ms: number | null;
    large_increases: number;
    last_save_ms: number | null;
    workspaces: { application: string; first_ms: number; last_ms: number; frames: number }[];
    numeric_match?: {
      source: string;
      seen_ms: number;
      saved_ms: number;
      method?: "ocr" | "model";
      confirmed_twice: boolean;
      corroborated: boolean;
    };
  };
  feedback: Verdict | null;
  comment: string | null;
  reviewed_at: string | null;
};
export type Report = Summary & {
  tasks: Task[];
  repeated_pauses?: { numbers: number[]; explanation: string } | null;
};
export type Order = {
  order_id: string;
  attempts_count: number;
  prepared: number;
  checked: number;
  status: string;
  amount_kop: number;
  created_at: string;
  expires_at: string;
};
export type Quote = {
  estimate_id: string;
  expires_at: string;
  amount_kop: number;
  estimated_processing_seconds: number;
  recording_seconds: number;
  students_count: number;
  attempts_count: number;
  minimum_kop: number;
};
export type Eligible = {
  distributed?: boolean;
  student_id: string;
  attempt_id: string;
  number: number;
  duration_s: number;
  reserved: boolean;
  expires_at: string;
};
export type Pricing = { version: number; parameters: Record<string, number> };
export type Rule = { number: number; version: number; instruction: string };
const base = "/api/proctoring";
export const client = {
  summaries: (id: string) => api<Summary[]>(base + "/assignments/" + id + "/reports"),
  history: (id: string) => api<{ orders: Order[]; test_mode: boolean; personal_enabled?: boolean }>(base + "/assignments/" + id + "/orders"),
  eligible: (id: string) => api<Eligible[]>(base + "/assignments/" + id + "/eligibility"),
  estimate: (assignment_id: string, attempt_ids: string[], scope: "personal" | "network" = "network") =>
    api<Quote>(base + "/estimates", { method: "POST", body: { assignment_id, attempt_ids, scope } }),
  create: (estimate_id: string, idempotency_key: string) =>
    api<{ order_id: string }>(base + "/orders", { method: "POST", body: { estimate_id, idempotency_key } }),
  launch: (id: string) =>
    api<unknown>(base + "/orders/" + id + "/test-payment", { method: "POST", body: { success: true } }),
  report: (id: string) => api<Report>(base + "/attempts/" + id + "/report"),
  frame: (s: Summary, f: Frame) =>
    apiFile(base + "/orders/" + s.order_id + "/attempts/" + s.attempt_id + "/frames/" + f.media_id, {
      method: "GET",
    }),
  feedback: (id: string, verdict: Verdict, comment: string) =>
    api<Feedback>(base + "/task-reports/" + id + "/feedback", { method: "PUT", body: { verdict, comment } }),
  recording: async (id: string, s: Summary, f: Frame) =>
    (await video.proctorRecordings(id)).find(
      (r) => r.id === f.recording_id && r.attempt_id === s.attempt_id && r.status === "ready",
    )?.url,
  rules: () => api<{ global_rule: string; profiles: Rule[] }>(base + "/admin/rules"),
  pricing: () => api<Pricing>(base + "/admin/pricing"),
  saveRule: (body: Rule) => api<unknown>(base + "/admin/rules", { method: "PATCH", body }),
  savePricing: (body: Pricing) => api<unknown>(base + "/admin/pricing", { method: "PATCH", body }),
};
export type Client = typeof client;
