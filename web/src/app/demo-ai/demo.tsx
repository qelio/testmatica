"use client";
import { ReviewProvider, ReviewBar } from "@/components/ai-review";
import type {
  Client,
  Task,
  Risk,
  Order,
  Quote,
  Feedback,
  Rule,
  Pricing,
  Frame,
  Summary,
} from "@/components/ai-review/client";
import { screen } from "./screen";

const names = [
  "Алексеева Дарья",
  "Белов Матвей",
  "Власова Анна",
  "Горин Никита",
  "Денисова София",
  "Ершов Иван",
  "Жукова Ева",
  "Зотов Артём",
  "Исаева Мария",
  "Кириллов Роман",
  "Лебедева Кира",
  "Морозов Даниил",
  "Орлова Полина",
  "Панов Алексей",
];
const students = names.map((full_name, i) => ({ student_id: String(i), full_name, proctor_alerts: i % 3 }));
const risks: Risk[] = [
  "high",
  "questions",
  "clean",
  "questions",
  "insufficient",
  "clean",
  "clean",
  "questions",
  "clean",
  "clean",
];
const key = "tm:review-demo-v1:";
function load<T>(name: string, fallback: T): T {
  return JSON.parse(sessionStorage.getItem(key + name) ?? "null") ?? fallback;
}
function save(name: string, x: unknown) {
  sessionStorage.setItem(key + name, JSON.stringify(x));
}
const iso = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const expiry = () => iso(86400 * 10);
const order = (id: string, n: number): Order => ({
  order_id: id,
  attempts_count: n,
  checked: n,
  prepared: n,
  status: "completed",
  amount_kop: 18900,
  created_at: iso(-3600),
  expires_at: expiry(),
});
function history() {
  const list = load<Order[]>("orders", [order("first", 10)]);
  return list.map((o) => {
    if (o.status !== "queued") return o;
    const checked = Math.min(o.attempts_count, Math.floor((Date.now() - Date.parse(o.created_at)) / 4000));
    return {
      ...o,
      checked,
      prepared: Math.min(o.attempts_count, checked + 1),
      status: checked === o.attempts_count ? "completed" : "queued",
    };
  });
}
function attempts() {
  return students.map((s, i) => ({
    ...s,
    attempt_id: String(i),
    number: 1,
    duration_s: 1200 + i * 45,
    expires_at: expiry(),
    reserved: i < 10 || history().some((o) => load<string[]>(o.order_id, []).includes(String(i))),
  }));
}
function data(id: string) {
  const i = Number(id);
  const risk = risks[i] ?? "clean";
  let start = 0;
  const tasks = [1, 2, 3, 4, 5, 7, 9, 11, 14, 18, 22].map((number, j): Task => {
    const a = start;
    const duration_ms = (65 + ((j * 53 + i * 31) % 120)) * 1000;
    const end = a + duration_ms;
    start = end;
    const tid = id + "-" + number;
    const status: Risk =
      number === (i === 3 ? 3 : i === 7 ? 22 : 18)
        ? risk
        : number === 9 && risk === "high"
          ? "questions"
          : "clean";
    const high = status === "high",
      asked = status === "questions",
      gap = status === "insufficient";
    const work = [3, 9, 18, 22].includes(number)
      ? "LibreOffice Calc"
      : [2, 5, 14].includes(number)
        ? "VS Code"
        : "ТестМатика";
    const outside = work !== "ТестМатика";
    const saved = end - 2000,
      seen = saved - 9000;
    const change = high || asked || outside;
    const events = [
      { kind: "task_open", at_ms: a },
      ...(change ? [{ kind: "focus_lost", at_ms: a + 9000 }] : []),
      ...(high || asked ? [{ kind: "tab_hidden", at_ms: seen - 14500 }] : []),
      ...(change ? [{ kind: "focus_back", at_ms: saved - 3000 }] : []),
      ...(high || asked
        ? [
            { kind: "tab_visible", at_ms: saved - 2500 },
            { kind: "paste", at_ms: saved - 1550, size: 7 },
          ]
        : []),
      { kind: "answer_delta", at_ms: saved, size: 7 },
      { kind: "answer_saved", at_ms: saved },
    ];
    const counts: Record<string, number> = {};
    for (const e of events) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    const times = gap
      ? [a]
      : [
          a,
          a + 9100,
          ...Array.from({ length: Math.floor(duration_ms / 12000) }, (_, k) => a + 13000 + k * 8500).filter(
            (x) => x < seen - 15000,
          ),
          seen - 14000,
          seen,
          saved - 2900,
          saved - 1400,
          saved,
        ];
    const reel = times.map((at_ms, k): Frame => {
      const chat = high && (at_ms === seen || at_ms === seen - 14000);
      const application = chat ? "ГигаЧат" : at_ms >= a + 9000 && at_ms < saved - 3000 ? work : "ТестМатика";
      return {
        media_id: tid + "-" + k + (at_ms >= saved - 1400 ? "-filled" : ""),
        recording_id: "",
        offset_ms: at_ms,
        at_ms,
        width: 1600,
        height: 900,
        observation: {
          application,
          description: chat
            ? at_ms === seen
              ? "Видно возможное готовое решение задания."
              : "Виден запрос по условию задания."
            : application === "ТестМатика"
              ? "Открыто задание."
              : "Видна работа во внешней программе.",
          activity: chat ? (at_ms === seen ? "solution" : "request") : "workspace",
          category: chat ? "ai_chat" : "normal",
        },
      };
    });
    const review = load<Feedback | null>(tid, null);
    return {
      id: tid,
      number,
      risk: status,
      analysis_version: 6,
      rule_version: 1,
      duration_ms,
      away_ms: change ? saved - 3000 - a - 9000 : 0,
      intervals: [[a, end]],
      applications: [...new Set(reel.map((f) => f.observation!.application))],
      events,
      counts,
      explanation: high
        ? "В ГигаЧате видны условие и готовый ответ. Через 9 секунд ученик сохранил то же число в ТестМатике. Проверьте последовательность кадров."
        : asked
          ? "После возврата на вкладку зафиксирована вставка. В таблице видна работа с данными. Уточните источник ответа."
          : gap
            ? "Недостаточно данных для оценки задания."
            : "На доступных кадрах признаков запрещённой помощи не обнаружено.",
      limitations: gap ? ["Доступен только один кадр."] : [],
      evidence_available: true,
      evidence_expires_at: expiry(),
      evidence: gap ? reel : [reel.at(-4)!, reel.at(-5)!, reel.at(-2)!, reel.at(-1)!],
      reel,
      readable: reel.length,
      frame_count: reel.length,
      feedback: review?.verdict ?? null,
      comment: review?.comment ?? null,
      reviewed_at: review?.reviewed_at ?? null,
      behavior: {
        episodes: high ? [{
          visit: 1, source: "ГигаЧат", status: "matched", paste_ms: saved - 1550, saved_ms: saved,
          images: [{ at: seen - 14000, kind: "request" }, { at: seen, kind: "solution" },
            { at: saved - 2900, kind: "task" }],
        }] : [],
        journey: {
          outside_saves: 0, outside_pastes: 0,
          visits: [{ start: a, end, saves: 1, edits: 1, steps: [
            ...events.map(e => ({ at: e.at_ms, kind: e.kind, value: "size" in e ? e.size ?? null : null })),
            ...reel.filter((f, index) => !index || f.observation?.application !== reel[index - 1].observation?.application || f.observation?.activity !== reel[index - 1].observation?.activity).map(f => ({ at: f.at_ms,
              kind: f.observation?.application === "ТестМатика" ? "task" :
                f.observation?.activity === "workspace" ? "tool" : f.observation?.activity ?? "unknown",
              value: f.observation?.application === "ТестМатика" ? null : f.observation?.application ?? null })),
          ].sort((a,b) => a.at - b.at) }],
          inserts: high || asked ? [{ visit: 1, paste_ms: saved - 1550, size: 7, saved_growth: true,
            changed_later: false, source: high ? "ГигаЧат" : null, seen_ms: high ? seen : null,
            return_ms: high ? saved - 2900 : null, saved_ms: saved, edit_ms: saved }] : [],
        },
        active_before_change_ms: saved - a,
        changes: 1,
        pastes: counts.paste ?? 0,
        large_increases: 0,
        last_save_ms: saved,
        workspaces:
          outside && !gap
            ? [
                {
                  application: work,
                  first_ms: a + 9100,
                  last_ms: seen - 14000,
                  frames: reel.filter((f) => f.observation?.application === work).length,
                },
              ]
            : [],
        numeric_match: high
          ? { source: "ГигаЧат", seen_ms: seen, saved_ms: saved, method: "ocr", confirmed_twice: true, corroborated: false }
          : undefined,
      },
    };
  });
  const sum = (key: "duration_ms" | "away_ms" | "frame_count") => tasks.reduce((n, t) => n + t[key], 0);
  const summary: Summary = {
    attempt_id: id,
    attempt_number: 1,
    student_id: id,
    order_id: "first",
    demo: false,
    model: "Учебный пример",
    risk,
    expires_at: iso(86400 * 90),
    metrics: {
      grid: tasks.map((t) => ({
        id: t.id,
        number: t.number,
        risk: t.risk,
        reviewed: !!t.feedback,
        duration_ms: t.duration_ms,
        frames: t.frame_count,
      })),
      duration_ms: sum("duration_ms"),
      away_ms: sum("away_ms"),
      frames: sum("frame_count"),
      pastes: tasks.filter((t) => t.counts.paste).length,
      tabs: tasks.filter((t) => t.counts.tab_hidden).length,
      flagged: tasks.filter((t) => ["high", "questions"].includes(t.risk)).length,
      tasks: tasks.length,
      reviewed: tasks.filter((t) => t.feedback).length,
    },
  };
  return { summary, tasks };
}
const demo: Client = {
  summaries: async () =>
    attempts()
      .filter(
        (a, i) =>
          i < 10 ||
          history().some((o) => o.status === "completed" && load<string[]>(o.order_id, []).includes(a.attempt_id)),
      )
      .map((a) => data(a.attempt_id).summary),
  history: async () => ({ test_mode: true, orders: history() }),
  eligible: async () => attempts().map(a=>({...a,distributed:true})),
  estimate: async (_, ids, scope): Promise<Quote> => {
    const estimate_id = crypto.randomUUID();
    save(estimate_id, ids);
    save(estimate_id+"-scope",scope);
    return {
      estimate_id,
      amount_kop: scope==="personal"?0:18900,
      estimated_processing_seconds: 360 + ids.length * 60,
      minimum_kop: 18900,
      students_count: ids.length,
      attempts_count: ids.length,
      recording_seconds: attempts()
        .filter((a) => ids.includes(a.attempt_id))
        .reduce((n, a) => n + a.duration_s, 0),
      expires_at: iso(900),
    };
  },
  create: async (id, order_id) => {
    const ids = load<string[]>(id, []);
    save(order_id, ids);
    save("orders", [
      { ...order(order_id, ids.length), ...(load<string>(id+"-scope","network")==="personal"?{status:"queued",amount_kop:0}:{status:"pending"}) },
      ...history().filter((o) => o.order_id !== order_id),
    ]);
    return { order_id };
  },
  launch: async (id) =>
    save(
      "orders",
      history().map((o) => (o.order_id === id ? { ...o, status: "queued", created_at: iso(0) } : o)),
    ),
  report: async (id) => {
    const { summary, tasks } = data(id);
    return { ...summary, tasks };
  },
  frame: async (_, f) => screen(f),
  recording: async () => null,
  feedback: async (id, verdict, comment) => {
    const result = { verdict, comment, reviewed_at: iso(0) };
    save(id, result);
    return result;
  },
  pricing: async () =>
    load<Pricing>("pricing", {
      version: 1,
      parameters: {
        hour_kop: 12000,
        step_s: 3600,
        startup_s: 360,
        idle_s: 240,
        seconds_per_45min: 90,
        minimum_kop: 18900,
        overhead_kop: 0,
        reserve_pct: 10,
        markup_pct: 40,
        commission_pct: 0,
      },
    }),
  rules: async () => ({
    global_rule: "Пример профилей. Изменения действуют только в этой вкладке.",
    profiles: Array.from({ length: 27 }, (_, i) =>
      load<Rule>("rule" + i, {
        number: i + 1,
        version: 1,
        instruction: [3, 9, 18, 22].includes(i + 1)
          ? "Ожидается работа в табличном процессоре."
          : "Учитывать работу на бумаге и во внешних программах.",
      }),
    ),
  }),
  saveRule: async (r) => save("rule" + (r.number - 1), { ...r, version: r.version + 1 }),
  savePricing: async (r) => save("pricing", { ...r, version: r.version + 1 }),
};
const personal: Client = {
  ...demo,
  history: async () => ({ test_mode: false, personal_enabled: true, orders: [
    ...history().filter((o) => !o.amount_kop),
    { ...order("718af2", 9), prepared: 4, checked: 0, status: "queued", amount_kop: 0,
      created_at: "2026-12-25T09:06:20Z" },
  ] }),
};

export default function Demo({ personalOnly = false }: { personalOnly?: boolean }) {
  return (
    <main className="mx-auto w-full max-w-6xl space-y-4 p-6">
      <h1 className="font-semibold">ТестМатика · Демонстрация отчётов</h1>
      <ReviewProvider id="demo" title="Информатика · ЕГЭ · 10 класс" students={students} admin api={personalOnly ? personal : demo} preview>
        <ReviewBar />
      </ReviewProvider>
      <p className="text-sm">
        Все данные вымышлены. Отзывы и заказы сохраняются в этой вкладке. Видеозаписи отсутствуют.
      </p>
    </main>
  );
}
