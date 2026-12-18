import type { ReactNode } from "react";

/**
 * A visible line saying what is loading, set beside a skeleton. No role="status": the page's own status regions
 * are already announced, and a second live region would read every load aloud.
 */
export function LoadingNote({ children }: { children: ReactNode }) {
  return <p className="text-meta text-muted">{children}</p>;
}
