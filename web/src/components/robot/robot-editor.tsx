"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import type { RobotConfig, RobotField } from "@/lib/kumir";

type Tool = "start" | "target" | "paint" | "wall";

export function defaultRobotConfig(): RobotConfig {
  return {
    fields: [
      {
        name: "Поле 1",
        width: 6,
        height: 6,
        start: [1, 4],
        target: [5, 4],
        walls: [],
        paint_targets: [],
        initial_painted: [],
        hidden: false,
      },
    ],
    max_steps: 1000,
  };
}

/** Визуальный редактор обстановок (полей) Исполнителя Робот в конструкторе задач. */
export function RobotEditor({
  value,
  onChange,
}: {
  value: RobotConfig;
  onChange: (next: RobotConfig) => void;
}) {
  const fields = value.fields.length > 0 ? value.fields : defaultRobotConfig().fields;
  const [activeIdx, setActiveIdx] = useState(0);
  const [tool, setTool] = useState<Tool>("wall");
  const idx = Math.min(activeIdx, fields.length - 1);
  const field = fields[idx];

  function patchField(patch: Partial<RobotField>) {
    const next = fields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    onChange({ ...value, fields: next });
  }

  function resize(w: number, h: number) {
    const width = Math.min(12, Math.max(3, w));
    const height = Math.min(12, Math.max(3, h));
    patchField({
      width,
      height,
      start: [Math.min(field.start[0], width - 1), Math.min(field.start[1], height - 1)],
      target: field.target
        ? [Math.min(field.target[0], width - 1), Math.min(field.target[1], height - 1)]
        : null,
      paint_targets: field.paint_targets.filter(([x, y]) => x < width && y < height),
      walls: field.walls.filter((wall) => {
        const [k, c] = wall.split(":");
        const [wx, wy] = (c ?? "").split(",").map(Number);
        return k === "h" ? wx < width && wy > 0 && wy < height : wx > 0 && wx < width && wy < height;
      }),
    });
  }

  function clickCell(x: number, y: number) {
    if (tool === "start") {
      patchField({ start: [x, y] });
      return;
    }
    if (tool === "target") {
      const same = field.target && field.target[0] === x && field.target[1] === y;
      patchField({ target: same ? null : [x, y] });
      return;
    }
    if (tool === "paint") {
      const exists = field.paint_targets.some(([px, py]) => px === x && py === y);
      const next = exists
        ? field.paint_targets.filter(([px, py]) => !(px === x && py === y))
        : [...field.paint_targets, [x, y] as [number, number]];
      patchField({ paint_targets: next });
    }
  }

  function toggleWall(wallKey: string) {
    const exists = field.walls.includes(wallKey);
    patchField({
      walls: exists ? field.walls.filter((w) => w !== wallKey) : [...field.walls, wallKey],
    });
  }

  function addField() {
    const copy: RobotField = {
      ...field,
      name: `Поле ${fields.length + 1}`,
      walls: [...field.walls],
      paint_targets: field.paint_targets.map(([x, y]) => [x, y]),
      initial_painted: [...(field.initial_painted ?? [])],
    };
    onChange({ ...value, fields: [...fields, copy] });
    setActiveIdx(fields.length);
  }

  function removeField(i: number) {
    if (fields.length <= 1) return;
    const next = fields.filter((_, j) => j !== i);
    onChange({ ...value, fields: next });
    setActiveIdx(Math.max(0, i - 1));
  }

  const paintSet = new Set(field.paint_targets.map(([x, y]) => `${x},${y}`));
  const wallSet = new Set(field.walls);

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Поля Исполнителя Робот (Кумир)</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {fields.map((f, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setActiveIdx(i)}
              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                i === idx
                  ? "border-brand bg-brand text-on-brand"
                  : "border-line bg-surface text-fg-soft hover:bg-muted hover:text-fg"
              }`}
            >
              {f.name || `Поле ${i + 1}`}
              {f.hidden ? " 🔒" : ""}
            </button>
          ))}
          <button
            type="button"
            onClick={addField}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-dashed border-line px-2.5 py-1 text-xs font-medium text-brand-text hover:bg-brand/10"
          >
            <Plus size={13} /> Поле
          </button>
        </div>
      </div>

      {/* Параметры активного поля */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <input
          value={field.name}
          onChange={(e) => patchField({ name: e.target.value })}
          placeholder="Название поля"
          maxLength={80}
          className="h-8 w-36 rounded-lg border border-line bg-surface px-2.5 outline-none focus:border-brand"
        />
        <label className="flex items-center gap-1.5 text-fg-soft">
          Ширина:
          <input
            type="number"
            min={3}
            max={12}
            value={field.width}
            onChange={(e) => resize(Number(e.target.value), field.height)}
            className="h-8 w-14 rounded-lg border border-line bg-surface px-2 text-center text-fg outline-none focus:border-brand"
          />
        </label>
        <label className="flex items-center gap-1.5 text-fg-soft">
          Высота:
          <input
            type="number"
            min={3}
            max={12}
            value={field.height}
            onChange={(e) => resize(field.width, Number(e.target.value))}
            className="h-8 w-14 rounded-lg border border-line bg-surface px-2 text-center text-fg outline-none focus:border-brand"
          />
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 text-fg-soft">
          <input
            type="checkbox"
            checked={Boolean(field.hidden)}
            onChange={(e) => patchField({ hidden: e.target.checked })}
            className="h-3.5 w-3.5 accent-brand"
          />
          Скрытый тест
        </label>
        {fields.length > 1 && (
          <button
            type="button"
            onClick={() => removeField(idx)}
            className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-danger hover:bg-danger/10"
          >
            <Trash2 size={13} /> Удалить поле
          </button>
        )}
      </div>

      {/* Инструменты рисования на сетке */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ["start", "🤖 Старт робота"],
            ["target", "🟩 База (финиш)"],
            ["paint", "🔶 Закрасить (цель)"],
            ["wall", "🧱 Стены (клик по границам)"],
          ] as [Tool, string][]
        ).map(([t, label]) => (
          <button
            key={t}
            type="button"
            onClick={() => setTool(t)}
            className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
              tool === t ? "border-brand bg-brand/12 text-brand-text" : "border-line bg-surface text-fg-soft hover:bg-muted"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Интерактивная сетка редактора */}
      <div className="overflow-x-auto rounded-xl bg-muted/40 p-3">
        <div
          className="mx-auto inline-grid"
          style={{
            gridTemplateColumns: `repeat(${field.width}, 42px)`,
            gridTemplateRows: `repeat(${field.height}, 42px)`,
          }}
        >
          {Array.from({ length: field.height }, (_, y) =>
            Array.from({ length: field.width }, (_, x) => {
              const isStart = field.start[0] === x && field.start[1] === y;
              const isTarget = field.target && field.target[0] === x && field.target[1] === y;
              const isPaint = paintSet.has(`${x},${y}`);
              const wallTop = wallSet.has(`h:${x},${y}`);
              const wallLeft = wallSet.has(`v:${x},${y}`);
              return (
                <div key={`${x},${y}`} className="relative">
                  <button
                    type="button"
                    onClick={() => clickCell(x, y)}
                    className={`flex h-full w-full cursor-pointer items-center justify-center border border-line/80 text-sm transition-colors ${
                      isTarget
                        ? "bg-ok/25 font-bold"
                        : isPaint
                          ? "bg-sun/30"
                          : "bg-surface hover:bg-muted/60"
                    }`}
                  >
                    {isStart ? "🤖" : isTarget ? "★" : isPaint ? "◆" : ""}
                  </button>
                  {/* Кликабельная верхняя граница для стены (если y > 0) */}
                  {y > 0 && (
                    <button
                      type="button"
                      title="Поставить/убрать стену сверху"
                      onClick={() => toggleWall(`h:${x},${y}`)}
                      className={`absolute -top-1 right-0.5 left-0.5 z-10 h-2 cursor-pointer rounded-full transition-colors ${
                        wallTop ? "bg-fg" : tool === "wall" ? "hover:bg-brand/60" : "hover:bg-fg/30"
                      }`}
                    />
                  )}
                  {/* Кликабельная левая граница для стены (если x > 0) */}
                  {x > 0 && (
                    <button
                      type="button"
                      title="Поставить/убрать стену слева"
                      onClick={() => toggleWall(`v:${x},${y}`)}
                      className={`absolute top-0.5 bottom-0.5 -left-1 z-10 w-2 cursor-pointer rounded-full transition-colors ${
                        wallLeft ? "bg-fg" : tool === "wall" ? "hover:bg-brand/60" : "hover:bg-fg/30"
                      }`}
                    />
                  )}
                </div>
              );
            }),
          )}
        </div>
      </div>

      <p className="text-[11px] text-fg-soft">
        Подсказка: кликайте по клеткам для старта/базы/закраски и прямо по границам между клетками для стен. Скрытые поля проверяются на сервере при сдаче решения.
      </p>
    </div>
  );
}
