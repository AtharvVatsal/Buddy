import { ARCHITECTURE_LIMITS, FILE_VIEW_MAX, type ArchitectureEdge, type ArchitectureEvidence, type ArchitectureNode } from "@buddy/shared";
import { arrowEvidence, type Checked, type CodeFacts } from "./check";
import { ownerOf } from "./outline";
import { toId } from "./proposal";

/** Components of the level above shown around an opened folder; the rest share one box. */
export const MAX_NEIGHBOURS = 6;
export const ELSEWHERE_LABEL = "Elsewhere in the project";

const isUnder = (path: string, folder: string) => path.startsWith(`${folder}/`);

/** The code files under a folder, in path order. */
export const codeUnder = (folder: string, facts: Pick<CodeFacts, "files">): string[] => facts.files.filter((f) => isUnder(f, folder)).sort();

/** Whether a component can be opened, and how its inside would be made: folders holding code only. */
export function insideOf(n: Pick<ArchitectureNode, "path" | "pathKind" | "role">, facts: Pick<CodeFacts, "files">): "model" | "buddy" | null {
  if (n.role !== "part" || n.pathKind !== "folder" || n.path === null) return null;
  const count = codeUnder(n.path, facts).length;
  if (count === 0) return null;
  return count <= FILE_VIEW_MAX ? "buddy" : "model";
}

/** An id not yet taken, kept within the id rules. */
function uniqueId(base: string, taken: Set<string>): string {
  let id = base.slice(0, 40).replace(/_+$/, "") || "c";
  for (let n = 2; taken.has(id); n++) id = `${base.slice(0, 40 - `_${n}`.length).replace(/_+$/, "")}_${n}`;
  taken.add(id);
  return id;
}

const fitLabel = (text: string) => (text.length <= ARCHITECTURE_LIMITS.label ? text : `…${text.slice(-(ARCHITECTURE_LIMITS.label - 1))}`);

function exportsText(names: string[]): string | null {
  if (names.length === 0) return null;
  const shown = names.slice(0, 3);
  const text =
    names.length > 3
      ? `Exports ${shown.join(", ")} and ${names.length - 3} more.`
      : `Exports ${shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`}.`;
  return text.length <= ARCHITECTURE_LIMITS.description ? text : `${text.slice(0, ARCHITECTURE_LIMITS.description - 1)}…`;
}

/**
 * The inside of a small folder, drawn by Buddy alone: one box per code file with a few of its exported names, and an
 * arrow for each pair of files the imports connect. Nothing is asked of a model, so nothing is inferred.
 */
export function fileView(scope: string, facts: CodeFacts, exported: { path: string; name: string }[]): Checked & { explanation: string } {
  const files = codeUnder(scope, facts);
  const names = new Map<string, string[]>();
  for (const e of exported) {
    const list = names.get(e.path) ?? names.set(e.path, []).get(e.path)!;
    if (!list.includes(e.name)) list.push(e.name);
  }
  const taken = new Set<string>();
  const idOf = new Map<string, string>();
  const nodes: ArchitectureNode[] = files.map((path) => {
    const rel = path.slice(scope.length + 1);
    const id = uniqueId(toId(rel) || "file", taken);
    idOf.set(path, id);
    return { id, label: fitLabel(rel), kind: "component", description: exportsText(names.get(path) ?? []), group: null, path, pathKind: "file", files: 1, packages: [], role: "part", inside: null };
  });

  const pairs = new Map<string, ArchitectureEvidence[]>();
  for (const i of facts.imports) {
    const a = idOf.get(i.from);
    const b = idOf.get(i.to);
    if (!a || !b || a === b) continue;
    const k = `${a}>${b}`;
    (pairs.get(k) ?? pairs.set(k, []).get(k)!).push({ from: i.from, to: i.to, package: false });
  }
  const all: ArchitectureEdge[] = [...pairs].map(([k, list]) => {
    const [from, to] = k.split(">") as [string, string];
    return { from, to, label: null, origin: "detected", addedByBuddy: false, ...arrowEvidence(list) };
  });
  all.sort((x, y) => y.imports - x.imports || x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
  const edges = all.slice(0, ARCHITECTURE_LIMITS.edges);
  const undrawn = all.slice(ARCHITECTURE_LIMITS.edges).map((e) => `${e.from}>${e.to}`);
  edges.sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to));

  return {
    explanation: `Made by Buddy from the files in ${scope} and the imports between them; no model was used.`,
    groups: [],
    nodes,
    edges,
    adjustments: undrawn.length > 0 ? [`${undrawn.length} more ${undrawn.length === 1 ? "arrow the code shows wasn't" : "arrows the code shows weren't"} drawn, to keep the view readable.`] : [],
    coverage: { codeFiles: files.length, inComponents: files.length },
    basis: { undrawn },
  };
}

/**
 * Boxes around an opened folder for what it imports and what imports it: each stands for the component of the level
 * above that holds the files on the other side. The busiest few are shown, and every other import outside the folder
 * goes to one "Elsewhere in the project" box. Every arrow is an import found in the code.
 */
export function neighbours(scope: string, inner: ArchitectureNode[], parent: ArchitectureNode[] | null, facts: Pick<CodeFacts, "files" | "imports">): { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] } {
  const innerByPath = new Map<string, string>();
  for (const n of inner) if (n.path !== null && !innerByPath.has(n.path)) innerByPath.set(n.path, n.id);
  const candidates = new Map<string, ArchitectureNode>();
  for (const n of parent ?? []) {
    if (n.role !== "part" || n.path === null || n.path === scope || isUnder(n.path, scope) || candidates.has(n.path)) continue;
    candidates.set(n.path, n);
  }

  const code = new Set(facts.files);
  const ELSEWHERE = "\0elsewhere";
  // per outside place: per arrow (inner id and direction), the imports behind it
  const byPlace = new Map<string, Map<string, ArchitectureEvidence[]>>();
  for (const i of facts.imports) {
    if (!code.has(i.from) || !code.has(i.to)) continue;
    const fromInside = isUnder(i.from, scope);
    if (fromInside === isUnder(i.to, scope)) continue;
    const insideFile = fromInside ? i.from : i.to;
    const innerPath = ownerOf(insideFile, innerByPath.keys());
    if (innerPath === null) continue;
    const place = ownerOf(fromInside ? i.to : i.from, candidates.keys()) ?? ELSEWHERE;
    const arrows = byPlace.get(place) ?? byPlace.set(place, new Map()).get(place)!;
    const k = `${fromInside ? "out" : "in"}\0${innerByPath.get(innerPath)!}`;
    (arrows.get(k) ?? arrows.set(k, []).get(k)!).push({ from: i.from, to: i.to, package: false });
  }

  const total = (arrows: Map<string, ArchitectureEvidence[]>) => [...arrows.values()].reduce((n, list) => n + arrowEvidence(list).imports, 0);
  const ranked = [...byPlace.keys()]
    .filter((p) => p !== ELSEWHERE)
    .sort((a, b) => total(byPlace.get(b)!) - total(byPlace.get(a)!) || candidates.get(a)!.label.localeCompare(candidates.get(b)!.label));
  const shown = ranked.slice(0, MAX_NEIGHBOURS);
  const elsewhere = byPlace.get(ELSEWHERE) ?? new Map<string, ArchitectureEvidence[]>();
  for (const p of ranked.slice(MAX_NEIGHBOURS)) {
    for (const [k, list] of byPlace.get(p)!) (elsewhere.get(k) ?? elsewhere.set(k, []).get(k)!).push(...list);
  }

  const taken = new Set(inner.map((n) => n.id));
  const nodes: ArchitectureNode[] = [];
  const edges: ArchitectureEdge[] = [];
  const place = (node: Omit<ArchitectureNode, "id">, base: string, arrows: Map<string, ArchitectureEvidence[]>) => {
    const id = uniqueId(base, taken);
    nodes.push({ id, ...node });
    for (const [k, list] of [...arrows].sort(([a], [b]) => a.localeCompare(b))) {
      const [way, innerId] = k.split("\0") as ["out" | "in", string];
      edges.push({ from: way === "out" ? innerId : id, to: way === "out" ? id : innerId, label: null, origin: "detected", addedByBuddy: false, ...arrowEvidence(list) });
    }
  };
  for (const p of shown) {
    const c = candidates.get(p)!;
    place({ label: c.label, kind: c.kind, description: null, group: null, path: c.path, pathKind: c.pathKind, files: c.files, packages: [], role: "neighbour", inside: null }, `nb_${c.id}`, byPlace.get(p)!);
  }
  if (elsewhere.size > 0) {
    place({ label: ELSEWHERE_LABEL, kind: "component", description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "neighbour", inside: null }, "nb_elsewhere", elsewhere);
  }
  return { nodes, edges };
}
