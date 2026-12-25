import { Cpu, ScanLine } from "lucide-react";

type Counts = { prepared: number; checked: number; attempts_count: number };
export function Meter({
  label,
  value,
  total,
  running = false,
}: {
  label: string;
  value: number;
  total: number;
  running?: boolean;
}) {
  const percent = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={value}
      className="relative h-1.5 overflow-hidden rounded-full bg-muted"
    >
      <div
        className="h-full rounded-full bg-brand motion-safe:transition-[width] motion-safe:duration-700"
        style={{ width: percent + "%" }}
      />
      {running && value < total && (
        <div className="tm-progress-sweep absolute inset-0 bg-linear-to-r from-transparent via-brand/35 to-transparent" />
      )}
    </div>
  );
}

export function Stages({
  order,
  live,
  personal,
  frames,
  processing,
}: {
  order: Counts;
  live: boolean;
  personal: boolean;
  processing?: boolean;
  frames?: { checked: number; frames: number };
}) {
  const { prepared, checked, attempts_count: total } = order;
  const cpu = prepared < total;
  return (
    <div className="space-y-2 text-xs">
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-6">
        {[
          { icon: Cpu, label: "Подготовка кадров · CPU", n: prepared },
          { icon: ScanLine, label: "ИИ-анализ", n: checked },
        ].map(({ icon: Icon, label, n }, i) => {
          const current = live && (i === 0 ? cpu : !cpu && checked < total);
          return (
            <div key={label} className={current ? "text-brand-text" : "text-fg-soft"}>
              <div className="mb-1.5 flex items-center gap-1.5">
                <Icon size={15} />
                <span className="font-medium">{label}</span>
                <b className="ml-auto tabular-nums">
                  {n} из {total}
                </b>
              </div>
              <Meter
                label={label}
                total={total}
                value={n}
                running={current && (cpu || (processing ?? !!checked))}
              />
            </div>
          );
        })}
      </div>
      {live && (
        <p className="text-[11px] leading-4 text-fg-soft">
          {cpu
            ? "Сервер извлекает кадры из записей." +
              (personal ? " Когда все записи будут готовы, заявка появится в приложении на Mac." : "")
            : frames && frames.frames === frames.checked
              ? "Кадры проверены. Формируем отчёты."
              : processing && !frames?.checked
                ? "Устройство анализирует первый кадр."
                : frames?.checked
                  ? "Проверено кадров — " + frames.checked + " из " + frames.frames
                  : checked
                    ? "Формируем отчёты по попыткам."
                    : personal
                      ? "Кадры готовы. Проверьте заявку в приложении на Mac."
                      : "Кадры готовы к ИИ-анализу."}
        </p>
      )}
    </div>
  );
}
