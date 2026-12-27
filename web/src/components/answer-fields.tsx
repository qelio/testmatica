"use client";

import { useRef, useState } from "react";
import type { TaskFull } from "@/lib/api";
import { columns, pasteFields, readFields, variable, writeFields } from "@/lib/answer-fields";

type Props = {
  task: TaskFull;
  value: string;
  onChange?: (text: string) => void;
  onBlur?: () => void;
  onEnter?: () => void;
  className?: string;
};

export function AnswerFields({ task, value, onChange, onBlur, onEnter, className }: Props) {
  const [warning, setWarning] = useState("");
  const [extra, setExtra] = useState(0);
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const mode = task.answer_layout;
  const readonly = !onChange;
  const old = readFields(value);
  // Сохранённые в старом интерфейсе ответы с произвольными разделителями
  // оставляем редактируемыми целиком до явной замены учеником.
  if (
    !mode ||
    old.some((v) => !/^[+-]?\d*$/.test(v)) ||
    (!variable(mode) && old.length > (mode === "pair" ? 2 : 4))
  ) {
    if (readonly) return <p className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2">{value}</p>;
    return (
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (onEnter && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onEnter();
          }
        }}
        maxLength={500}
        placeholder="Ваш ответ"
        aria-label="Ответ"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className={className}
      />
    );
  }
  const width = columns(mode);
  const flexible = variable(mode);
  const five = task.statement.includes("Заполните пять строк таблицы");
  const needed = Math.ceil(old.length / width);
  const rows = flexible ? Math.max(needed, readonly ? 1 : (five ? 5 : 12) + extra) : mode === "files" ? 2 : 1;
  const cells = Array.from({ length: rows * width }, (_, i) => old[i] ?? "");
  const filled = cells.filter(Boolean).length;
  const incomplete =
    filled > 0 &&
    (filled < needed * width ||
      ((!flexible || five) && filled < cells.length) ||
      cells.some((v) => /^[+-]$/.test(v)));
  const fields = task.statement.match(/Первое поле — ([^\n]+?), второе — ([^\n]+?)\.(?:\n|$)/);
  const pairTitles = task.statement.match(
    /В левом столбце — (.+?) по возрастанию, в правом — (.+?) для каждого числа\./,
  );
  const titles = fields ?? pairTitles;
  const headings =
    titles && width === 2
      ? [titles[1], titles[2]]
      : width === 1
        ? ["Значение"]
        : ["Первое число", "Второе число"];
  const update = (values: string[]) => {
    const text = writeFields(values, width);
    if (text.length > 500) {
      setWarning("Не более 500 символов вместе с разделителями.");
      return;
    }
    setWarning("");
    onChange?.(text);
  };
  return (
    <div className="w-full min-w-0 max-w-lg self-start text-sm">
      <div className="max-h-80 overflow-auto rounded-xl border border-line bg-surface">
        <table className="w-full table-fixed border-collapse text-center tabular-nums">
          <thead className="sticky top-0 z-[1] bg-muted text-xs text-fg-soft">
            <tr>
              {rows > 1 && (
                <th className="w-10 py-2" scope="col">
                  {mode === "files" ? "Файл" : "№"}
                </th>
              )}
              {headings.map((label, j) => (
                <th key={j} className="px-2 py-2 font-medium first-letter:uppercase" scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => {
              const name = mode === "files" ? ["A", "B"][r] : String(r + 1);
              return (
                <tr key={r} className="border-t border-line focus-within:bg-brand/5">
                  {rows > 1 && (
                    <th scope="row" className="text-xs font-medium text-fg-soft">
                      {name}
                    </th>
                  )}
                  {headings.map((label, c) => {
                    const i = r * width + c;
                    return (
                      <td key={c} className="border-l border-line p-1 first:border-l-0">
                        {readonly ? (
                          <span className="break-all font-mono">{cells[i] || "—"}</span>
                        ) : (
                          <input
                            ref={(node) => {
                              refs.current[i] = node;
                            }}
                            value={cells[i]}
                            type="text"
                            inputMode="text"
                            autoComplete="off"
                            aria-label={`${mode === "files" ? "Файл" : "Строка"} ${name}, ${label}`}
                            className="h-8 w-full min-w-0 rounded-md border border-line bg-surface px-2 text-center font-mono text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                            onChange={(e) => {
                              const next = e.target.value.replace(/^−/, "-");
                              if (!/^[+-]?\d*$/.test(next)) {
                                setWarning("Введите целое число в каждую ячейку.");
                                return;
                              }
                              const values = cells.slice();
                              values[i] = next;
                              update(values);
                            }}
                            onBlur={onBlur}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              const step =
                                e.key === "Enter"
                                  ? 1
                                  : e.key === "ArrowDown"
                                    ? width
                                    : e.key === "ArrowUp"
                                      ? -width
                                      : 0;
                              if (!step) return;
                              e.preventDefault();
                              if (refs.current[i + step]) refs.current[i + step]?.focus();
                              else if (e.key === "Enter" && !incomplete) onEnter?.();
                            }}
                            onPaste={(e) => {
                              const raw = e.clipboardData.getData("text");
                              if (/^[+−-]?\d+$/.test(raw)) return;
                              e.preventDefault();
                              const values = pasteFields(raw, cells, i, width);
                              if (!values) {
                                setWarning("Проверьте числа и размер таблицы. Ответ оставлен без изменений.");
                                return;
                              }
                              update(values);
                            }}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!readonly && flexible && (
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-fg-soft">
          <span>
            {five ? "Пять пар чисел" : "Лишние строки оставьте пустыми"} · можно вставить из таблицы
          </span>
          {!five && rows < 100 && (
            <button type="button" className="shrink-0 text-brand" onClick={() => setExtra(rows - 12 + 4)}>
              + 4 строки
            </button>
          )}
        </div>
      )}
      {!readonly && (warning || incomplete) && (
        <p role="status" className="mt-1 text-xs text-fg-soft">
          {warning || "Не все поля заполнены"}
        </p>
      )}
    </div>
  );
}
