import { useState } from "react";
import { button, field } from "./types";

// Рисуем только текущую страницу. Расчёт показателей всегда использует полную выборку.
export function usePage<T>(items: T[], label: string, size: number, anchor = 0) {
  const [saved, save] = useState<{ page: number; anchor: number; total: number } | null>(null);
  const total = items.length;
  const count = Math.ceil(total / size);
  const page =
    saved?.anchor === anchor && saved.total === total ? saved.page : Math.max(0, Math.floor(anchor / size));
  const move = (next: number) => save({ page: next, anchor, total });
  const start = page * size;
  const controls = count > 1 && (
    <div className="flex items-center gap-1 text-[11px] font-normal text-fg-soft">
      <button
        className={button}
        aria-label={label + " · назад"}
        disabled={!page}
        onClick={() => move(page - 1)}
      >
        ‹
      </button>
      <select
        aria-label={label + " · страница"}
        className={field}
        value={page}
        onChange={(e) => move(Number(e.target.value))}
      >
        {Array.from({ length: count }, (_, i) => (
          <option key={i} value={i}>
            {i * size + 1}–{Math.min(total, (i + 1) * size)} из {total}
          </option>
        ))}
      </select>
      <button
        className={button}
        aria-label={label + " · вперёд"}
        disabled={page + 1 >= count}
        onClick={() => move(page + 1)}
      >
        ›
      </button>
    </div>
  );
  return { controls, visible: items.slice(start, start + size), page };
}
