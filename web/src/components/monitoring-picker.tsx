"use client";
import Link from "next/link";
import { assessment, billing, type Monitoring } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

type Props = {
  value: Monitoring;
  onChange: (mode: Monitoring) => void;
  disabled?: boolean;
  informatics?: boolean;
};

export function MonitoringPicker(props: Props) {
  const pilot = useLoad(assessment.aiPilot);
  const plan = useLoad(billing.subscription);
  return (
    <MonitoringOptions
      {...props}
      plus={plan.data?.plan === "basic"}
      pilot={!!pilot.data?.enabled}
      problem={
        plan.error ? "Не удалось проверить тариф." : pilot.error ? "Не удалось проверить доступ к ИИ." : ""
      }
      loading={(!plan.data && !plan.error) || (!pilot.data && !pilot.error)}
      retry={() => {
        void plan.reload();
        void pilot.reload();
      }}
    />
  );
}

export function MonitoringOptions({
  value,
  onChange,
  disabled,
  informatics = true,
  plus,
  pilot,
  problem,
  loading,
  retry,
}: Props & { plus: boolean; pilot: boolean; problem?: string; loading?: boolean; retry?: () => void }) {
  const ai = value === "required" || value === "optional";
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2 text-xs">
      <legend className="text-sm font-medium">Прокторинг</legend>
      <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-muted p-1">
        {(
          [
            ["off", "Без прокторинга"],
            ["screen", "Обычный"],
            ["required", "Интеллектуальный"],
          ] as const
        ).map(([v, label]) => {
          const selected = v === "required" ? ai : value === v;
          return (
            <button
              type="button"
              aria-pressed={selected}
              key={v}
              disabled={v !== "off" && (!plus || (v === "required" && (!pilot || !informatics)))}
              className={
                "flex-1 rounded-lg px-2.5 py-2 font-medium whitespace-nowrap disabled:opacity-50 " +
                (selected ? "bg-brand text-on-brand" : "text-fg-soft hover:bg-surface")
              }
              onClick={() => onChange(v)}
            >
              {label}
            </button>
          );
        })}
      </div>
      {value === "screen" && (
        <p>Показ и запись всего экрана, сигналы о смене вкладки. Запись хранится до 14 дней.</p>
      )}
      {ai && (
        <div className="space-y-1.5">
          <p>
            Показ и запись экрана. После работы можно запустить ИИ-анализ записи и действий по заданиям ЕГЭ и
            ОГЭ по информатике.
          </p>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-brand"
              checked={value === "required"}
              onChange={(e) => onChange(e.target.checked ? "required" : "optional")}
            />
            Обязательное согласие на ИИ для старта
          </label>
          {value === "optional" && (
            <p className="text-fg-soft">Без согласия на ИИ остаётся обычный прокторинг.</p>
          )}
        </div>
      )}
      <div className="text-fg-soft">
        {problem ? (
          <>
            {problem}{" "}
            <button type="button" onClick={retry} className="text-brand-text underline">
              Повторить
            </button>
          </>
        ) : loading ? (
          "Проверяем доступ…"
        ) : !plus ? (
          <Link href="/dashboard/subscription" className="text-brand-text">
            Прокторинг доступен на тарифе «ТестМатика Plus» ↗
          </Link>
        ) : !pilot ? (
          "ИИ доступен участникам закрытого тестирования."
        ) : !informatics ? (
          "ИИ доступен только для информатики."
        ) : null}
      </div>
    </fieldset>
  );
}
