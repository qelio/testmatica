import { useEffect, useRef, type ReactNode } from "react";
import { X, ShieldCheck, ShieldAlert, CircleHelp, AlertTriangle } from "lucide-react";
import type { Risk } from "./client";

export const risks = {
  high: ["Высокий риск", "bg-danger/10 text-danger", "bg-danger", ShieldAlert],
  questions: ["Есть вопросы", "bg-sun/20 text-fg", "bg-sun", AlertTriangle],
  insufficient: ["Мало данных", "bg-muted text-fg-soft", "bg-fg-soft/50", CircleHelp],
  clean: ["Чисто", "bg-brand/10 text-ok", "bg-ok", ShieldCheck],
} as const;
export const levels = Object.keys(risks) as Risk[];
export function Tag({ risk }: { risk: Risk }) {
  const [label, tone, , Icon] = risks[risk];
  return (
    <span
      className={
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold " +
        tone
      }
    >
      <Icon size={13} />
      {label}
    </span>
  );
}
export const btn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50";
export const primary =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-fill px-3 py-2 text-xs font-semibold text-on-brand disabled:opacity-50";
export const field = "rounded-lg border border-line bg-surface px-2 py-1.5 text-xs! text-fg";
export function clock(ms: number | null | undefined) {
  if (ms == null) return "—";
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}
export const date = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const money = (kop: number) => (kop / 100).toLocaleString("ru-RU") + " ₽";
export function Window({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = old;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      className="fixed inset-0 m-auto max-h-[96dvh] w-[min(1320px,97vw)] max-w-[99vw] overflow-auto rounded-2xl border border-line bg-surface text-xs text-fg shadow-xl backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
    >
      <div className="absolute top-3 right-3 z-10">
        <button aria-label="Закрыть" className={btn} onClick={close}>
          <X size={15} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Metrics({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label} className="bg-surface px-3 py-2">
          <dt className="text-[11px] text-fg-soft">{label}</dt>
          <dd className="mt-0.5 text-sm font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
