import type { ArchitectureComparison, ArchitectureDiagram } from "@buddy/shared";

export type NodeMark = "added" | "removed" | "renamed";
export type EdgeMark = "gained" | "lost";

export interface CompareMarks {
  nodes: Map<string, NodeMark>;
  /** By "<from>><to>". */
  edges: Map<string, EdgeMark>;
}

/**
 * The diagram shown while comparing: the current one, with the components it no longer has drawn back as ghosts and the
 * dependencies it lost drawn back as arrows, so both can be marked where they were.
 */
export function compareMarks(diagram: ArchitectureDiagram, diff: ArchitectureComparison): { diagram: ArchitectureDiagram; marks: CompareMarks } {
  const groups = new Set(diagram.groups.map((g) => g.id));
  const ghosts = diff.removed.map((n) => ({ ...n, group: n.group !== null && groups.has(n.group) ? n.group : null, inside: null }));
  const has = new Set(diagram.edges.map((e) => `${e.from}>${e.to}`));
  const lostEdges = diff.lost
    .filter((e) => !has.has(`${e.from}>${e.to}`))
    .map((e) => ({ from: e.from, to: e.to, label: null, origin: "inferred" as const, addedByBuddy: false, imports: 0, evidence: [] }));
  const nodes = new Map<string, NodeMark>([...diff.added.map((id) => [id, "added"] as const), ...diff.renamed.map((r) => [r.id, "renamed"] as const), ...ghosts.map((n) => [n.id, "removed"] as const)]);
  const edges = new Map<string, EdgeMark>([...diff.gained.map((e) => [`${e.from}>${e.to}`, "gained"] as const), ...diff.lost.map((e) => [`${e.from}>${e.to}`, "lost"] as const)]);
  return { diagram: { ...diagram, nodes: [...diagram.nodes, ...ghosts], edges: [...diagram.edges, ...lostEdges] }, marks: { nodes, edges } };
}

function Changes({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  const id = `changes-${title.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <div>
      <h4 id={id} className="text-micro font-medium text-muted">
        {title}
      </h4>
      <ul aria-labelledby={id} className="mt-1 space-y-0.5 text-meta">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** What changed from the older diagram to the one shown, in words. */
export function WhatChanged({ diagram, diff }: { diagram: ArchitectureDiagram; diff: ArchitectureComparison }) {
  const label = new Map([...diagram.nodes, ...diff.removed].map((n) => [n.id, n.label]));
  const name = (id: string) => label.get(id) ?? id;
  const arrow = (e: { from: string; to: string }) => `${name(e.from)} → ${name(e.to)}`;
  const none = diff.added.length + diff.removed.length + diff.renamed.length + diff.gained.length + diff.lost.length === 0;
  return (
    <section aria-labelledby="what-changed" className="space-y-3 rounded-r-panel border-l-2 border-accent bg-accent-soft py-3 pl-4 pr-3">
      <h3 id="what-changed" className="text-ui font-semibold">
        What changed
      </h3>
      {none ? (
        <p className="text-meta text-muted">No changes in components or in dependencies found in the code.</p>
      ) : (
        <>
          <Changes title="Added" items={diff.added.map(name)} />
          <Changes title="Removed" items={diff.removed.map((n) => n.label)} />
          <Changes title="Renamed" items={diff.renamed.map((r) => `${r.before} → ${name(r.id)}`)} />
          <Changes title="Dependencies gained" items={diff.gained.map(arrow)} />
          <Changes title="Dependencies lost" items={diff.lost.map(arrow)} />
        </>
      )}
      <p className="text-micro text-faint">Components are matched by folder or file, the rest by name. Only dependencies the imports showed are compared.</p>
    </section>
  );
}
