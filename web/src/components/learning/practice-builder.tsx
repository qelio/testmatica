import { useState } from "react";
import { Shuffle, Timer, ListChecks } from "lucide-react";
import { button, box, picked, field } from "./types";
import { requestedCount, type BuilderSettings, type SubtypeIndex } from "./practice-data";

type Props = {
  settings: BuilderSettings;
  available: number[];
  learned: number[];
  index: SubtypeIndex;
  title: (n: number) => string | undefined;
  update: (patch: Partial<BuilderSettings>) => void;
};

function Amount({
  label,
  value,
  max,
  change,
}: {
  label: string;
  value: number;
  max: number;
  change: (n: number) => void;
}) {
  return (
    <input
      type="number"
      step={1}
      min={1}
      max={max}
      inputMode="numeric"
      value={value || ""}
      aria-label={label}
      aria-invalid={value < 1 || value > max || !Number.isInteger(value)}
      className={field + " w-[4.25rem] text-center font-semibold tabular-nums aria-invalid:border-danger"}
      onChange={(e) => change(e.currentTarget.valueAsNumber || 0)}
    />
  );
}

export function PracticeBuilder({ settings: s, available, learned, index, title, update }: Props) {
  const [pickedNumber, pick] = useState<number | null>(null);
  const [names, expand] = useState(false);
  const chosen = s.allowed;
  const n =
    pickedNumber !== null && chosen.includes(pickedNumber)
      ? pickedNumber
      : (chosen.find((x) => s.subtypes[x]?.length) ?? chosen[0]);
  const options = index.get(n);
  const selected = s.subtypes[n] ?? [];
  const personal = s.distribution === "individual";
  const total = requestedCount(s);
  function numbers(next: number[]) {
    const keep = new Set(next);
    const retained = Object.fromEntries(Object.entries(s.subtypes).filter(([id]) => keep.has(+id)));
    const counts = Object.fromEntries(Object.entries(s.counts).filter(([id]) => keep.has(+id)));
    update({ allowed: [...keep].sort((a, b) => a - b), subtypes: retained, counts });
  }
  function selectFilters(keys: string[]) {
    const subtypes = { ...s.subtypes };
    if (keys.length) subtypes[n] = keys;
    else delete subtypes[n];
    update({ subtypes });
  }
  return (
    <section className={box + " space-y-2.5 p-3"} aria-label="Состав тренировки">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex max-w-full flex-wrap gap-1" role="group" aria-label="Распределение заданий">
          {(["individual", "common"] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={s.distribution === mode}
              className={s.distribution === mode ? picked : button}
              onClick={() => {
                if (mode !== s.distribution) update({ distribution: mode });
              }}
            >
              {mode === "individual" ? "По ошибкам ученика" : "Задать количество по номерам"}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-1.5">
          <Timer size={14} className="text-fg-soft" /> Таймер, мин
          <Amount
            label="Таймер в минутах"
            value={s.minutes}
            max={360}
            change={(minutes) => update({ minutes })}
          />
        </label>
        {personal ? (
          <label className="inline-flex items-center gap-1.5">
            <ListChecks size={14} className="text-fg-soft" /> Заданий на ученика
            <Amount
              label="Заданий на ученика"
              value={s.count}
              max={30}
              change={(count) => update({ count })}
            />
          </label>
        ) : (
          <span aria-live="polite">
            На ученика{" "}
            <b className={total > 30 ? "ml-1 text-danger" : "ml-1 text-brand-text"}>{total} из 30</b>
          </span>
        )}
        <button
          className={button + " ml-auto inline-flex items-center gap-1"}
          disabled={!chosen.length}
          onClick={() => update({ seed: s.seed + 1 })}
        >
          <Shuffle size={13} />
          Пересобрать
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-fg-soft">
        {personal
          ? "Если есть ошибки, даём больше практики по этим подтипам. Без истории начинаем с диагностики."
          : "Задайте количество по каждому номеру. Состав одинаковый для всех, условия подбираются индивидуально."}{" "}
        Номер может повторяться, условие — нет. Таймер действует с начала попытки.
      </p>
      <div className="flex flex-wrap items-center gap-1 border-t border-line pt-2">
        <b className="mr-1">Номера</b>
        {[...new Set([...available, ...chosen])]
          .sort((a, b) => a - b)
          .map((k) => {
            const active = chosen.includes(k);
            const filtered = s.subtypes[k]?.length;
            return (
              <button
                key={k}
                className={
                  (active ? picked : button) + " min-w-8 " + (!index.has(k) ? "ring-1 ring-danger" : "")
                }
                title={
                  (title(k) || "Задание №" + k) + (filtered ? " · Подтипы: " + s.subtypes[k].join(", ") : "")
                }
                aria-label={"Номер " + k}
                aria-pressed={active}
                onClick={() => {
                  if (!active) pick(k);
                  numbers(active ? chosen.filter((x) => x !== k) : [...chosen, k]);
                }}
              >
                {k}
                {filtered ? <sup className="ml-0.5">•</sup> : null}
              </button>
            );
          })}
        <div className="ml-auto flex flex-wrap gap-3 px-1 text-brand-text">
          {!!chosen.length && (
            <button aria-expanded={names} onClick={() => expand(!names)}>
              {names ? "Скрыть названия" : "Показать названия"}
            </button>
          )}
          {learned.length > 0 && <button onClick={() => numbers(learned)}>Из истории</button>}
          <button onClick={() => numbers(available)}>Все</button>
          <button onClick={() => numbers([])}>Снять</button>
        </div>
      </div>
      {(!chosen.length || names) && (
        <div className="space-y-2 border-t border-line pt-2">
          {!chosen.length && (
            <p className="text-fg-soft">
              Выберите номера заданий. После выбора можно уточнить подтипы и проверить варианты учеников.
            </p>
          )}
          <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
            {available.map((k) => {
              const active = chosen.includes(k);
              const count = Array.from(index.get(k)?.keys() ?? []).filter(Boolean).length;
              return (
                <button
                  key={k}
                  className={
                    "flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left " +
                    (active ? "border-brand-text bg-brand/10" : "border-line hover:bg-muted")
                  }
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) pick(k);
                    numbers(active ? chosen.filter((x) => x !== k) : [...chosen, k]);
                  }}
                >
                  <b className="w-7 shrink-0 text-brand-text">№{k}</b>
                  <span className="flex-1">{title(k) || "Задание " + k}</span>
                  {count > 0 && <span className="shrink-0 text-[11px] text-fg-soft">Подтипов · {count}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {!personal && !!chosen.length && (
        <div className="flex flex-wrap items-center gap-1.5">
          <b className="mr-1">Количество</b>
          {chosen.map((k) => (
            <div key={k} className="inline-flex items-center gap-1">
              <button
                className={k === n ? "font-semibold text-brand-text" : "text-fg-soft"}
                onClick={() => pick(k)}
                title={"Подтипы №" + k}
              >
                №{k}
              </button>
              <Amount
                label={"Количество заданий №" + k}
                value={s.counts[k] ?? 1}
                max={30}
                change={(count) => {
                  pick(k);
                  update({ counts: { ...s.counts, [k]: count } });
                }}
              />
            </div>
          ))}
          <button className="ml-auto px-1 text-brand-text" onClick={() => update({ counts: {} })}>
            По одному
          </button>
        </div>
      )}
      {!!chosen.length && (
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex max-w-full flex-wrap items-center gap-2 font-semibold">
            Подтипы
            <select
              className={field + " min-w-0 max-w-56 font-normal"}
              aria-label="Подтипы номера"
              value={n}
              onChange={(e) => pick(+e.target.value)}
            >
              {chosen.map((k) => (
                <option key={k} value={k}>
                  №{k} · {title(k) || "Задания"}
                  {s.subtypes[k]?.length ? " •" : ""}
                </option>
              ))}
            </select>
          </label>
          <button
            className={selected.length ? button : picked}
            aria-pressed={!selected.length}
            onClick={() => selectFilters([])}
          >
            Любые
          </button>
          {[...new Set([...(options?.keys() ?? []), ...selected])].map((key) => {
            const active = selected.includes(key);
            return (
              <button
                key={key}
                aria-pressed={active}
                className={(active ? picked : button) + " max-w-full break-words text-left"}
                title={"Доступно в банке до исключения выданных · " + (options?.get(key) ?? 0)}
                onClick={() => selectFilters(active ? selected.filter((x) => x !== key) : [...selected, key])}
              >
                {key || "Без подтипа"} <span className="ml-0.5 opacity-75">{options?.get(key) ?? 0}</span>
              </button>
            );
          })}
        </div>
      )}
      {chosen.some((k) => s.subtypes[k]?.length) && (
        <div className="flex flex-wrap gap-2 text-[11px]">
          {chosen
            .filter((k) => s.subtypes[k]?.length)
            .map((k) => (
              <button
                key={k}
                onClick={() => pick(k)}
                className="max-w-full break-words rounded bg-muted px-2 py-1 text-left"
              >
                <b>№{k}</b> · {s.subtypes[k].map((x) => x || "Без подтипа").join(", ")}
              </button>
            ))}
          <button className="text-brand-text" onClick={() => update({ subtypes: {} })}>
            Снять фильтры подтипов
          </button>
        </div>
      )}
    </section>
  );
}
