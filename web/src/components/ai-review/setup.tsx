import Link from "next/link";
import { useState } from "react";
import { errorText, useLoad } from "@/lib/hooks";
import type { Client, Student, Quote, Rule, Pricing } from "./client";
import { btn, primary, field, clock, money, date } from "./shared";

export function SelectAttempts({
  api,
  personalOnly,
  id,
  students,
  refresh,
  done,
}: {
  api: Client;
  personalOnly: boolean;
  id: string;
  students: Student[];
  refresh: () => void;
  done: () => void;
}) {
  const { data, error, reload } = useLoad(() => api.eligible(id));
  const [selection, set] = useState<string[]>([]);
  const [quote, show] = useState<Quote & { request: string }>();
  const [scope, choose] = useState<"personal" | "network">(personalOnly ? "personal" : "network");
  const [busy, lock] = useState(false);
  const [failure, fail] = useState("");
  const available = data?.filter((i) => !i.reserved) ?? [];
  const ids = available.map((a) => a.attempt_id);
  function select(ids: string[]) {
    set(ids);
    show(undefined);
    fail("");
  }
  async function submit() {
    lock(true);
    fail("");
    try {
      if (!quote) {
        const q = await api.estimate(id, selection, scope);
        show({ ...q, request: crypto.randomUUID() });
        return;
      }
      const { order_id } = await api.create(quote.estimate_id, quote.request);
      if (scope === "network") await api.launch(order_id);
      done();
    } catch (e) {
      fail(errorText(e));
      refresh();
    } finally {
      lock(false);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong>
          Выбрано {selection.length} из {available.length}
        </strong>
        <button className={btn} disabled={busy} onClick={() => select(ids)}>
          Все доступные
        </button>
        <button
          className={btn}
          disabled={busy}
          onClick={() =>
            select(
              available
                .filter((a) => students.some((s) => s.student_id === a.student_id && s.proctor_alerts > 0))
                .map((a) => a.attempt_id),
            )
          }
        >
          Ученики с сигналами
        </button>
        <button
          className={btn}
          disabled={busy}
          onClick={() => {
            select([]);
            void reload();
          }}
        >
          Обновить
        </button>
      </div>
      <p className="text-fg-soft">
        Только завершённые попытки с готовой записью и действующим согласием. Повторные попытки считаются отдельно.
      </p>
      <div className="max-h-[47vh] overflow-auto rounded-lg border border-line">
        {data?.map((a) => (
          <label
            key={a.attempt_id}
            className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2.5 last:border-0 hover:bg-muted"
          >
            <input
              className="accent-brand"
              type="checkbox"
              disabled={a.reserved || busy}
              checked={selection.includes(a.attempt_id)}
              onChange={(e) =>
                select(
                  e.target.checked ? [...selection, a.attempt_id] : selection.filter((x) => x !== a.attempt_id),
                )
              }
            />
            <b className="flex-1">{students.find((s) => s.student_id === a.student_id)?.full_name ?? "Ученик"}</b>
            Попытка №{a.number}
            <span className="tabular-nums">{clock(a.duration_s * 1000)}</span>
            <span className="text-fg-soft">
              {a.reserved ? "Уже в заказе" : "Доступна до " + date(a.expires_at)}
            </span>
          </label>
        ))}
        {!data?.length && <p className="p-4">{error ?? (data ? "Нет доступных записей" : "Проверяем записи…")}</p>}
      </div>
      {available.some((a) => a.distributed) && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            {(["personal", "network"] as const).filter(mode=>!personalOnly || mode==="personal").map((mode) => (
              <button
                key={mode}
                disabled={busy}
                aria-pressed={scope === mode}
                onClick={() => {
                  choose(mode);
                  show(undefined);
                  fail("");
                }}
                className={
                  "rounded-xl border p-3 text-left " +
                  (scope === mode ? "border-brand bg-brand/10" : "border-line")
                }
              >
                <b>{mode === "personal" ? "На моих компьютерах · 0 ₽" : "Вычислительная сеть ТестМатики"}</b>
                <p className="mt-1 text-xs text-fg-soft">
                  {mode === "personal"
                    ? "Заявку увидят только ваши устройства. Нужен запущенный ИИ-анализ."
                    : "Подготовленные кадры получают допущенные устройства. Тестовая оплата."}
                </p>
              </button>
            ))}
          </div>
          <Link className="text-brand-text underline" href="/dashboard/compute-devices" target="_blank">
            Мои устройства и автоприём
          </Link>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted p-3">
        {quote ? (
          <>
            <strong className="text-base">{money(quote.amount_kop)}</strong>Учеников {quote.students_count} ·
            Попыток {quote.attempts_count} · Запись {clock(quote.recording_seconds * 1000)} ·{" "}
            {scope === "network"
              ? "Минимум " + money(quote.minimum_kop)
              : "Срок зависит от скорости ваших устройств"}{" "}
            · До {date(quote.expires_at)}
            <button className={btn} disabled={busy} onClick={() => show(undefined)}>
              Пересчитать
            </button>
          </>
        ) : (
          personalOnly ? "На своих устройствах · без доплаты" : "Тестовый режим · деньги не списываются"
        )}
        <button
          disabled={!selection.length || busy}
          className={primary + " ml-auto"}
          onClick={() => void submit()}
        >
          {busy
            ? "Подождите…"
            : quote
              ? scope === "personal"
                ? "Отправить на мои устройства"
                : "Запустить без списания"
              : "Рассчитать стоимость"}
        </button>
      </div>
      {failure && (
        <p role="alert" className="text-danger">
          {failure}
        </p>
      )}
    </div>
  );
}

const names: Record<string, string> = {
  hour_kop: "Час GPU, коп.",
  step_s: "Шаг тарифа, с",
  startup_s: "Запуск, с",
  idle_s: "Простой, с",
  seconds_per_45min: "На 45 мин записи, с",
  minimum_kop: "Минимум, коп.",
  overhead_kop: "Расходы, коп.",
  reserve_pct: "Резерв, %",
  markup_pct: "Наценка, %",
  commission_pct: "Комиссия, %",
};
export function Settings({ api }: { api: Client }) {
  const rules = useLoad(() => api.rules()),
    pricing = useLoad(() => api.pricing());
  const [number, pick] = useState(1);
  const [rule, edit] = useState<Rule>();
  const [tariff, set] = useState<Pricing>();
  const profile = rule ?? rules.data?.profiles.find((x) => x.number === number);
  const current = tariff ?? pricing.data;
  const [notice, info] = useState("");
  const [busy, lock] = useState(false);
  async function save(kind: "rule" | "pricing") {
    lock(true);
    info("");
    try {
      if (kind === "rule" && rule) {
        await api.saveRule(rule);
        await rules.reload();
        edit(undefined);
      }
      if (kind === "pricing" && tariff) {
        await api.savePricing(tariff);
        await pricing.reload();
        set(undefined);
      }
      info("Изменения сохранены для новых расчётов.");
    } catch (e) {
      info(errorText(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="space-y-4">
      <p>
        {rules.error || pricing.error || notice || "Настройки администратора действуют для всех новых заказов."}
      </p>
      <fieldset disabled={busy} className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <strong>Профили ЕГЭ · редакция {profile?.version}</strong>
          <p className="leading-relaxed text-fg-soft">{rules.data?.global_rule}</p>
          <select
            aria-label="Профиль задания"
            className={field}
            value={number}
            onChange={(e) => {
              pick(+e.target.value);
              edit(undefined);
              info("");
            }}
          >
            {rules.data?.profiles.map((r) => (
              <option key={r.number} value={r.number}>
                Задание №{r.number}
              </option>
            ))}
          </select>
          {profile && (
            <textarea
              className={field + " block w-full"}
              maxLength={4000}
              rows={5}
              value={profile.instruction}
              onChange={(e) => edit({ ...profile, instruction: e.target.value })}
            />
          )}
          <button disabled={!rule?.instruction.trim()} className={primary} onClick={() => void save("rule")}>
            Сохранить профиль
          </button>
        </div>
        {current && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save("pricing");
            }}
          >
            <strong>Тариф · редакция {current.version}</strong>
            <div className="grid grid-cols-2 gap-3">
              {Object.entries(current.parameters).map(([k, v]) => (
                <label key={k}>
                  {names[k] ?? k}
                  <input
                    className={field + " mt-1 w-full"}
                    required
                    type="number"
                    min={0}
                    step={1}
                    value={Number.isNaN(v) ? "" : v}
                    onChange={(e) =>
                      set({ ...current, parameters: { ...current.parameters, [k]: e.target.valueAsNumber } })
                    }
                  />
                </label>
              ))}
            </div>
            <button disabled={!tariff} className={primary}>
              Сохранить тариф
            </button>
          </form>
        )}
      </fieldset>
    </div>
  );
}
