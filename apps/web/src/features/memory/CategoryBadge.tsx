import type { MemoryCategory } from "@buddy/shared";
import { CATEGORY_META } from "./meta";

/** Colour dot plus the category name. The colour is never the only signal. */
export function CategoryBadge({ category }: { category: MemoryCategory }) {
  const meta = CATEGORY_META[category];
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted">
      <span aria-hidden className="size-2 rounded-full" style={{ background: meta.color }} />
      {meta.label}
    </span>
  );
}
