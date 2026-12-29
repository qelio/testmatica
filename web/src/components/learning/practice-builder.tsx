import { useState } from "react";
import { Modal } from "../ui";
import { ChevronDown, SlidersHorizontal, Shuffle, Timer, ListChecks } from "lucide-react";
import { button, box, picked, field } from "./types";
import { builderError, requestedCount, type BuilderSettings, type SubtypeIndex } from "./practice-data";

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
  const [open, toggle] = useState(false);
  const [names, expand] = useState(false);
  const chosen = s.allowed;
  const personal = s.distribution === "individual";
  const total = requestedCount(s);
  function numbers(next: number[]) {
    const keep = new Set(next);
    const retained = Object.fromEntries(Object.entries(s.subtypes).filter(([id]) => keep.has(+id)));
    const counts = Object.fromEntries(Object.entries(s.counts).filter(([id]) => keep.has(+id)));
    update({ allowed: [...keep].sort((a, b) => a - b), subtypes: retained, counts });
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
        {!!chosen.length && (
          <button
            className={button + " inline-flex items-center gap-1.5 text-brand-text"}
            onClick={() => toggle(true)}
          >
            <SlidersHorizontal size={14} />
            {personal ? "Настроить подтипы" : "Количество и подтипы"}
          </button>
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
      {open && (
        <Modal
          compact
          wide
          open
          onClose={() => toggle(false)}
          title={personal ? "Подтипы заданий" : "Количество и подтипы"}
        >
          <Setup settings={s} index={index} title={title} close={() => toggle(false)} update={update} />
        </Modal>
      )}
    </section>
  );
}

function Setup({
  settings,
  index,
  title,
  close,
  update,
}: Omit<Props, "available" | "learned"> & { close: () => void }) {
  const [draft, set] = useState(settings);
  const [expanded, expand] = useState<number | null>(null);
  const common = draft.distribution === "common";
  const error = builderError({ ...draft, minutes: 1, count: 1 }, index);
  const grid =
    "grid items-center gap-2 " + (common ? "grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_70px]" : "grid-cols-2");
  return (
    <div className="space-y-3 text-xs">
      <div className="max-h-[60vh] overflow-y-auto">
        <div className={grid + " sticky top-0 z-10 rounded-lg bg-muted px-2 py-2 font-semibold"}>
          <span>Задание</span>
          <span>Подтип</span>
          {common && <span>Количество</span>}
        </div>
        {draft.allowed.map((n) => {
          const selected = draft.subtypes[n] ?? [];
          const options = index.get(n);
          const label = (v: string) => v || "Без подтипа";
          const apply = (values: string[]) => set({ ...draft, subtypes: { ...draft.subtypes, [n]: values } });
          return (
            <div key={n} className="border-b border-line px-2 py-2">
              <div className={grid}>
                <div className="flex flex-wrap gap-x-1.5">
                  <b>№{n}</b>
                  <span>{title(n)}</span>
                </div>
                <button
                  aria-expanded={expanded === n}
                  aria-label={"Подтип №" + n}
                  onClick={() => expand(expanded === n ? null : n)}
                  className={
                    field +
                    " flex min-w-0 items-center justify-between gap-1 text-left hover:border-brand-text"
                  }
                >
                  <span className="truncate" title={selected.map(label).join(", ")}>
                    {selected.length > 1
                      ? "Выбрано · " + selected.length
                      : selected.length
                        ? label(selected[0])
                        : "Любые"}
                  </span>
                  <ChevronDown size={14} className="shrink-0" />
                </button>
                {common && (
                  <Amount
                    label={"Количество заданий №" + n}
                    value={draft.counts[n] ?? 1}
                    max={30}
                    change={(v) => set({ ...draft, counts: { ...draft.counts, [n]: v } })}
                  />
                )}
              </div>
              {expanded === n && (
                <div className="mt-1 rounded-lg border border-line bg-muted/40 p-1 sm:ml-[35%]">
                  <button
                    className="w-full rounded-md p-1.5 text-left font-medium text-brand-text hover:bg-surface"
                    onClick={() => {
                      apply([]);
                      expand(null);
                    }}
                  >
                    Любые подтипы
                  </button>
                  {[...new Set([...(options?.keys() ?? []), ...selected])].map((v) => (
                    <label
                      key={v}
                      className="flex cursor-pointer items-center gap-2 rounded-md p-1.5 hover:bg-surface"
                    >
                      <input
                        type="checkbox"
                        className="accent-brand"
                        checked={selected.includes(v)}
                        onChange={(e) =>
                          apply(e.target.checked ? [...selected, v] : selected.filter((x) => x !== v))
                        }
                      />
                      <span className="flex-1">{label(v)}</span>
                      <span className="text-fg-soft">{options?.get(v) ?? 0}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {common && <b>На ученика · {requestedCount(draft)}</b>}
        <button
          className="mr-auto text-brand-text"
          onClick={() => {
            set({ ...draft, counts: common ? {} : draft.counts, subtypes: {} });
            expand(null);
          }}
        >
          Сбросить
        </button>
        <button className={button} onClick={close}>
          Отмена
        </button>
        <button
          disabled={!!error}
          className={picked + " disabled:opacity-50"}
          onClick={() => {
            if (draft !== settings) update({ counts: draft.counts, subtypes: draft.subtypes });
            close();
          }}
        >
          Применить
        </button>
      </div>
    </div>
  );
}
