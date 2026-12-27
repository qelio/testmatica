import type { ReactNode } from "react";

export function ModuleStepBar({
  path,
  title,
  children,
  actions,
  stepsBelow = false,
}: {
  path: ReactNode;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  stepsBelow?: boolean;
}) {
  return (
    <div className="tm-card flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-line bg-surface px-4 py-2.5">
      <div className={stepsBelow ? "min-w-0 flex-[1_1_16rem]" : "min-w-0"}>
        <nav className="tm-eyebrow truncate text-[11px] leading-tight text-fg-soft">{path}</nav>
        <h1 className="tm-compact-h1 truncate font-semibold text-fg" title={title}>
          {title}
        </h1>
      </div>
      {stepsBelow ? (
        <>
          {actions}
          <div className="@container w-full border-t border-line pt-2">{children}</div>
        </>
      ) : (
        <>
          {children}
          {actions}
        </>
      )}
    </div>
  );
}

export function ModuleStep({
  index,
  label,
  current,
  done,
  exam = false,
  disabled,
  select,
  marker,
}: {
  index: number;
  label: string;
  current: boolean;
  done: boolean;
  exam?: boolean;
  disabled: boolean;
  select: () => void;
  marker?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-current={current ? "step" : undefined}
      disabled={disabled}
      onClick={select}
      className={
        "relative grid size-8 cursor-pointer place-items-center rounded-lg border text-xs font-semibold tabular-nums transition-colors disabled:opacity-50 " +
        (exam
          ? (done ? "bg-sky/30 hover:bg-sky/40 " : "bg-surface hover:bg-muted ") +
            (current ? "border-sky ring-2 ring-sky text-fg" : "border-line text-fg")
          : current
          ? done
            ? "border-ok bg-ok/15 text-ok ring-2 ring-sky ring-offset-2"
            : "border-sky bg-sky/15 text-fg ring-1 ring-sky"
          : done
            ? "border-ok/40 bg-ok/10 text-ok hover:bg-ok/20"
            : "border-line bg-bg text-fg hover:bg-muted")
      }
    >
      {index + 1}
      {marker}
    </button>
  );
}

export const moduleTaskCard =
  "tm-card grid w-full min-w-0 grid-cols-1 gap-4 rounded-2xl border border-line bg-surface p-4 [overflow-wrap:anywhere] sm:p-6";
export const moduleShortAnswer = "grid gap-3 sm:grid-cols-[1fr_auto]";
