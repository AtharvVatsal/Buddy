import type { ArchitectureComparison, ArchitectureEdge, ArchitectureNode } from "@buddy/shared";

interface Compared {
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
}

/** Prefix for removed components' ids; ids never contain ":", so a removed one can't clash with a current one. */
export const GONE = "gone:";

/** A component's identity across two diagrams: its path, or for a pathless one its label ignoring case. */
const keyOf = (n: ArchitectureNode): string => (n.path !== null ? `path:${n.path}` : `label:${n.label.toLowerCase()}`);

/**
 * What changed from `older` to `newer`, both the parts of one level as they were stored. Only dependencies the import
 * graph showed count; the model's own arrows can come and go between two answers without the code changing.
 */
export function compareViews(older: Compared, newer: Compared): Pick<ArchitectureComparison, "added" | "removed" | "renamed" | "gained" | "lost"> {
  const newerByKey = new Map(newer.nodes.map((n) => [keyOf(n), n]));
  const olderByKey = new Map(older.nodes.map((n) => [keyOf(n), n]));
  // an older component's id as the comparison names it: the matched newer id, or its own id marked as gone
  const olderId = new Map(older.nodes.map((n) => [n.id, newerByKey.get(keyOf(n))?.id ?? `${GONE}${n.id}`]));

  const added = newer.nodes.filter((n) => !olderByKey.has(keyOf(n))).map((n) => n.id);
  const removed = older.nodes.filter((n) => !newerByKey.has(keyOf(n))).map((n) => ({ ...n, id: `${GONE}${n.id}`, role: "part" as const, inside: null }));
  // only a component matched by its path can be renamed; a pathless one is matched by its label
  const renamed = newer.nodes.flatMap((n) => {
    const before = n.path === null ? undefined : olderByKey.get(keyOf(n));
    return before && before.label !== n.label ? [{ id: n.id, before: before.label }] : [];
  });

  const found = (edges: ArchitectureEdge[], rename: (id: string) => string | undefined) =>
    new Map(
      edges
        .filter((e) => e.origin === "detected")
        .flatMap((e) => {
          const from = rename(e.from);
          const to = rename(e.to);
          return from === undefined || to === undefined ? [] : [[`${from}>${to}`, { from, to }] as const];
        }),
    );
  const before = found(older.edges, (id) => olderId.get(id));
  const after = found(newer.edges, (id) => id);
  return {
    added,
    removed,
    renamed,
    gained: [...after].filter(([k]) => !before.has(k)).map(([, e]) => e),
    lost: [...before].filter(([k]) => !after.has(k)).map(([, e]) => e),
  };
}
