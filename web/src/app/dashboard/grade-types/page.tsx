"use client";

import { useState } from "react";

import { Alert, Badge, Button, Field, Select, Spinner } from "@/components/ui";
import { academic } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";

const WEIGHTS = [1, 2, 3, 4, 5];

/** Справочник типов оценок — ведёт модератор/админ, с весом 1..5 для средневзвешенного балла. */
export default function GradeTypesPage() {
  const types = useLoad(() => academic.gradeTypes(true), []);
  const [name, setName] = useState("");
  const [weight, setWeight] = useState(1);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      types.reload();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Типы оценок</h1>
        <p className="mt-1 text-fg-soft">
          Педагоги выбирают тип при выставлении оценки. Вес (×1…×5) используется при расчёте средневзвешенного балла в журнале.
        </p>
      </div>
      {(error || types.error) && <Alert>{error ?? types.error}</Alert>}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const position = (types.data?.length ?? 0) + 1;
          if (await act(() => academic.createGradeType(name, position, weight))) {
            setName("");
            setWeight(1);
          }
        }}
      >
        <div className="min-w-48 flex-1">
          <Field label="Новый тип" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="w-28">
          <Select label="Вес" value={String(weight)} onChange={(e) => setWeight(Number(e.target.value))}>
            {WEIGHTS.map((w) => (
              <option key={w} value={w}>
                ×{w}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" loading={busy} disabled={!name.trim()}>
          Добавить
        </Button>
      </form>
      {!types.data ? (
        <Spinner />
      ) : (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {types.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <span className={`min-w-0 flex-1 ${t.is_active ? "font-medium" : "text-fg-soft line-through"}`}>{t.name}</span>
              {!t.is_active && <Badge>скрыт</Badge>}
              <div className="flex items-center gap-1" role="group" aria-label={`Вес для «${t.name}»`}>
                <span className="mr-1 text-xs text-fg-soft">Вес:</span>
                {WEIGHTS.map((w) => {
                  const active = (t.weight ?? 1) === w;
                  return (
                    <button
                      key={w}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (!active) void act(() => academic.updateGradeType(t.id, { weight: w }));
                      }}
                      className={`h-8 w-8 cursor-pointer rounded-lg border text-xs font-semibold transition-colors ${
                        active
                          ? "border-brand bg-brand text-on-brand"
                          : "border-line bg-surface text-fg-soft hover:bg-muted hover:text-fg"
                      }`}
                    >
                      ×{w}
                    </button>
                  );
                })}
              </div>
              <Button
                variant="ghost"
                className="h-9"
                disabled={busy}
                onClick={() => act(() => academic.updateGradeType(t.id, { is_active: !t.is_active }))}
              >
                {t.is_active ? "Скрыть" : "Вернуть"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
