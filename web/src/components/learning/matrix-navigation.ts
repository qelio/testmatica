import type { KeyboardEvent } from "react";

// Перемещаемся по реально доступным кнопкам. В одной ячейке может быть несколько решений.
export function navigateMatrix(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const button = event.currentTarget;
  const row = button.closest("tr");
  const column = button.closest("td, th") as HTMLTableCellElement | null;
  if (!row || !column) return;
  const buttons = Array.from(row.querySelectorAll("button"));
  const i = buttons.indexOf(button);
  let target: HTMLButtonElement | undefined;
  switch (event.key) {
    case "Home":
      target = buttons[0];
      break;
    case "End":
      target = buttons.at(-1);
      break;
    case "ArrowLeft":
      target = buttons[i - 1];
      break;
    case "ArrowRight":
      target = buttons[i + 1];
      break;
    case "ArrowUp":
    case "ArrowDown": {
      const step = event.key === "ArrowUp" ? -1 : 1;
      const rows = row.closest("table")!.rows;
      for (let j = row.rowIndex + step; rows[j]; j += step) {
        const next = rows[j].cells[column.cellIndex]?.querySelectorAll("button");
        if (next?.length) {
          target = step > 0 ? next[0] : next[next.length - 1];
          break;
        }
      }
      break;
    }
    default:
      return;
  }
  event.preventDefault();
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
  // После прокрутки закреплённый заголовок может оказаться за верхней границей окна.
  if (target.closest("thead") && target.getBoundingClientRect().top < 0) {
    target.closest("table")?.parentElement?.scrollIntoView({ block: "center" });
  }
}

export function focusPanel(id: string) {
  requestAnimationFrame(() => {
    const node = document.getElementById(id);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: "start" });
  });
}
