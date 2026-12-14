"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Alert, Button, Modal } from "@/components/ui";
import { academic, type GradingPeriod, type GradingPeriodInput } from "@/lib/api";
import { errorText } from "@/lib/hooks";

type DraftPeriod = {
  key: string;
  id?: string | null;
  school_year: string;
  name: string;
  starts_on: string;
  ends_on: string;
};

/** Текущий учебный год вида «2026/2027» (с сентября начинается новый). */
export function defaultSchoolYear(now = new Date()): string {
  const y = now.getFullYear();
  const start = now.getMonth() >= 7 ? y : y - 1;
  return `${start}/${start + 1}`;
}

function parseStartYear(schoolYear: string): number {
  const m = schoolYear.match(/^(\d{4})/);
  return m ? Number(m[1]) : new Date().getFullYear();
}

function presetPeriods(kind: "quarters" | "trimesters" | "halves", schoolYear: string): Omit<DraftPeriod, "key">[] {
  const y = parseStartYear(schoolYear);
  const y2 = y + 1;
  if (kind === "quarters") {
    return [
      { school_year: schoolYear, name: "1 четверть", starts_on: `${y}-09-01`, ends_on: `${y}-10-31` },
      { school_year: schoolYear, name: "2 четверть", starts_on: `${y}-11-01`, ends_on: `${y}-12-31` },
      { school_year: schoolYear, name: "3 четверть", starts_on: `${y2}-01-09`, ends_on: `${y2}-03-31` },
      { school_year: schoolYear, name: "4 четверть", starts_on: `${y2}-04-01`, ends_on: `${y2}-05-31` },
    ];
  }
  if (kind === "trimesters") {
    return [
      { school_year: schoolYear, name: "1 триместр", starts_on: `${y}-09-01`, ends_on: `${y}-11-30` },
      { school_year: schoolYear, name: "2 триместр", starts_on: `${y}-12-01`, ends_on: `${y2}-02-28` },
      { school_year: schoolYear, name: "3 триместр", starts_on: `${y2}-03-01`, ends_on: `${y2}-05-31` },
    ];
  }
  return [
    { school_year: schoolYear, name: "1 полугодие", starts_on: `${y}-09-01`, ends_on: `${y}-12-31` },
    { school_year: schoolYear, name: "2 полугодие", starts_on: `${y2}-01-09`, ends_on: `${y2}-05-31` },
  ];
}

export function PeriodsModal({
  open,
  groupId,
  groupTitle,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  groupId: string;
  groupTitle: string;
  initial: GradingPeriod[];
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={`Аттестационные периоды — ${groupTitle}`}>
      {open && (
        <PeriodsForm
          key={`${groupId}:${initial.map((p) => p.id).join(",")}`}
          groupId={groupId}
          initial={initial}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function PeriodsForm({
  groupId,
  initial,
  onClose,
  onSaved,
}: {
  groupId: string;
  initial: GradingPeriod[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [items, setItems] = useState<DraftPeriod[]>(() =>
    initial.map((p, i) => ({
      key: p.id || `init-${i}`,
      id: p.id,
      school_year: p.school_year || defaultSchoolYear(),
      name: p.name,
      starts_on: p.starts_on,
      ends_on: p.ends_on,
    })),
  );
  const existingYears = Array.from(new Set(items.map((p) => p.school_year).filter(Boolean))).sort();
  const [activeYear, setActiveYear] = useState<string>(() => existingYears[existingYears.length - 1] ?? defaultSchoolYear());
  const [newYearInput, setNewYearInput] = useState("");
  const [addingYear, setAddingYear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const years = Array.from(new Set([...existingYears, activeYear].filter(Boolean))).sort();
  const yearItems = items.filter((p) => p.school_year === activeYear);

  function applyPreset(kind: "none" | "quarters" | "trimesters" | "halves") {
    const rest = items.filter((p) => p.school_year !== activeYear);
    if (kind === "none") {
      setItems(rest);
      return;
    }
    const next = presetPeriods(kind, activeYear).map((p, i) => ({
      ...p,
      key: `preset-${Date.now()}-${i}`,
    }));
    setItems([...rest, ...next]);
  }

  function addRow() {
    const y = parseStartYear(activeYear);
    setItems((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}-${Math.random()}`,
        school_year: activeYear,
        name: `Период ${yearItems.length + 1}`,
        starts_on: `${y}-09-01`,
        ends_on: `${y}-11-30`,
      },
    ]);
  }

  function updateRow(key: string, patch: Partial<DraftPeriod>) {
    setItems((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }

  function removeRow(key: string) {
    setItems((prev) => prev.filter((p) => p.key !== key));
  }

  function addSchoolYear() {
    const cleaned = newYearInput.trim();
    if (!cleaned) return;
    setActiveYear(cleaned);
    setNewYearInput("");
    setAddingYear(false);
  }

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const payload: GradingPeriodInput[] = items.map((p, idx) => ({
        id: p.id ?? null,
        school_year: p.school_year.trim(),
        name: p.name.trim(),
        starts_on: p.starts_on,
        ends_on: p.ends_on,
        position: idx,
      }));
      await academic.savePeriods(groupId, payload);
      onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-soft">
        Настройте периоды вручную или выберите готовый шаблон. Если удалить все периоды — журнал будет работать единой лентой без деления. Для многолетних классов можно добавить несколько учебных лет.
      </p>

      {error && <Alert>{error}</Alert>}

      {/* Учебные годы (для многолетних классов) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {years.map((y) => (
          <button
            key={y}
            type="button"
            onClick={() => setActiveYear(y)}
            className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              y === activeYear ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-fg-soft hover:bg-muted hover:text-fg"
            }`}
          >
            {y}
          </button>
        ))}
        {addingYear ? (
          <div className="flex items-center gap-1">
            <input
              value={newYearInput}
              onChange={(e) => setNewYearInput(e.target.value)}
              placeholder="2027/2028"
              maxLength={20}
              className="h-8 w-28 rounded-lg border border-line bg-surface px-2 text-xs outline-none focus:border-brand"
            />
            <button
              type="button"
              onClick={addSchoolYear}
              className="h-8 cursor-pointer rounded-lg bg-brand px-2.5 text-xs font-medium text-on-brand"
            >
              OK
            </button>
            <button
              type="button"
              onClick={() => setAddingYear(false)}
              className="h-8 cursor-pointer rounded-lg px-2 text-xs text-fg-soft hover:bg-muted"
            >
              Отмена
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              const last = parseStartYear(years[years.length - 1] ?? defaultSchoolYear());
              setNewYearInput(`${last + 1}/${last + 2}`);
              setAddingYear(true);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-xs font-medium text-fg-soft hover:bg-muted hover:text-fg"
          >
            <Plus size={13} /> Учебный год
          </button>
        )}
      </div>

      {/* Быстрые пресеты для выбранного года */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-muted/60 p-2.5">
        <span className="mr-1 text-xs font-medium text-fg-soft">Шаблон на {activeYear}:</span>
        {(
          [
            ["trimesters", "Триместры (3)"],
            ["quarters", "Четверти (4)"],
            ["halves", "Полугодия (2)"],
            ["none", "Без периодов"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => applyPreset(k)}
            className="cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-fg transition-colors hover:border-brand/50 hover:text-brand-text"
          >
            {label}
          </button>
        ))}
      </div>

      {/* Список периодов активного года */}
      <div className="space-y-2">
        {yearItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-sm text-fg-soft">
            На {activeYear} периодов нет — работает общий журнал. Выберите шаблон выше или добавьте период вручную.
          </div>
        ) : (
          yearItems.map((p) => (
            <div key={p.key} className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-surface p-2.5 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center">
              <input
                value={p.name}
                onChange={(e) => updateRow(p.key, { name: e.target.value })}
                placeholder="Название периода"
                maxLength={80}
                className="h-9 rounded-lg border border-line bg-surface px-2.5 text-sm outline-none focus:border-brand"
              />
              <input
                type="date"
                value={p.starts_on}
                onChange={(e) => updateRow(p.key, { starts_on: e.target.value })}
                aria-label="Дата начала"
                className="h-9 rounded-lg border border-line bg-surface px-2 text-xs outline-none focus:border-brand"
              />
              <input
                type="date"
                value={p.ends_on}
                onChange={(e) => updateRow(p.key, { ends_on: e.target.value })}
                aria-label="Дата окончания"
                className="h-9 rounded-lg border border-line bg-surface px-2 text-xs outline-none focus:border-brand"
              />
              <button
                type="button"
                onClick={() => removeRow(p.key)}
                title="Удалить период"
                className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-fg-soft hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))
        )}

        <button
          type="button"
          onClick={addRow}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-brand-text hover:bg-brand/10"
        >
          <Plus size={14} /> Добавить период
        </button>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Отмена
        </Button>
        <Button onClick={save} loading={busy}>
          Сохранить периоды
        </Button>
      </div>
    </div>
  );
}
