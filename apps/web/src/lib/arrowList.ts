import type { KeyboardEvent } from "react";

/**
 * Up and Down in a master list: move focus to the neighbouring row and open it, so a reader can go entry by entry
 * from the keyboard. Rows are the buttons carrying `data-row` (its value is the id handed to `onSelect`); the
 * selection itself stays wherever the page keeps it (the address, for Memory and Sessions).
 */
export function arrowList(onSelect: (id: string) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-row]"));
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    e.preventDefault();
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]!;
    next.focus();
    onSelect(next.dataset.row!);
  };
}
