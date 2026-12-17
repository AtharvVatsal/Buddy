import { ARCHITECTURE_LIMITS, type ArchitectureEdge, type ArchitectureEvidence, type ArchitectureGroup, type ArchitectureNode } from "@buddy/shared";
import { ownerOf } from "./outline";
import { toId, type Proposal } from "./proposal";

/** What the code shows, from the file index and the code analysis. */
export interface CodeFacts {
  /** Every indexed file the diagram may name (any kind). */
  indexed: string[];
  /** The code files that make up the system: not tests, examples or build output. Arrows are counted between these. */
  files: string[];
  /** Detected file-to-file imports. */
  imports: { from: string; to: string }[];
  /** Detected imports of outside packages. */
  packages: { from: string; name: string }[];
  /** Whether a path may be shown at all (secret-looking or excluded paths may not). Defaults to every path. */
  pathAllowed?: (path: string) => boolean;
  /** The folder being opened, when the proposal is for its inside: every path must be it or inside it. */
  scope?: string;
}

/** Kept with a diagram to tell later what changed: dependencies the code showed that weren't drawn (over the limit). */
export interface Basis {
  undrawn: string[];
}

export interface Checked {
  groups: ArchitectureGroup[];
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  adjustments: string[];
  coverage: { codeFiles: number; inComponents: number };
  basis: Basis;
}

const MAX_EVIDENCE = 5;
const key = (from: string, to: string) => `${from}>${to}`;

/**
 * How many imports stand behind one arrow, and a few to show: an import of an outside system counts once per file,
 * and one import from each file comes first, so the evidence shows how widely the dependency reaches.
 */
export function arrowEvidence(all: ArchitectureEvidence[]): { imports: number; evidence: ArchitectureEvidence[] } {
  const unique = new Map(all.map((e) => [`${e.from}\0${e.to}`, e]));
  const sorted = [...unique.values()].sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
  const packageOnly = sorted.every((e) => e.package);
  const imports = packageOnly ? new Set(sorted.map((e) => e.from)).size : sorted.length;
  const firsts: ArchitectureEvidence[] = [];
  const rest: ArchitectureEvidence[] = [];
  const files = new Set<string>();
  for (const e of sorted) {
    if (files.has(e.from)) rest.push(e);
    else {
      files.add(e.from);
      firsts.push(e);
    }
  }
  return { imports, evidence: [...firsts, ...rest].slice(0, MAX_EVIDENCE) };
}

/** How the code connects the components: imports counted per ordered pair of component ids. */
class Connections {
  private readonly pairs = new Map<string, ArchitectureEvidence[]>();

  constructor(nodes: Pick<ArchitectureNode, "id" | "path" | "kind" | "packages">[], facts: CodeFacts) {
    const code = new Set(facts.files);
    // a file belongs to the most specific component path holding it; components with the same path share it
    const byPath = new Map<string, string[]>();
    for (const n of nodes) if (n.path !== null) (byPath.get(n.path) ?? byPath.set(n.path, []).get(n.path)!).push(n.id);
    const owners = new Map<string, string[]>();
    for (const f of facts.files) {
      const p = ownerOf(f, byPath.keys());
      if (p !== null) owners.set(f, byPath.get(p)!);
    }
    for (const i of facts.imports) {
      if (!code.has(i.from) || !code.has(i.to)) continue;
      for (const a of owners.get(i.from) ?? []) for (const b of owners.get(i.to) ?? []) if (a !== b) this.add(a, b, { from: i.from, to: i.to, package: false });
    }
    const viaPackage = new Map<string, string[]>();
    for (const n of nodes) for (const p of n.packages) (viaPackage.get(p) ?? viaPackage.set(p, []).get(p)!).push(n.id);
    for (const p of facts.packages) {
      if (!code.has(p.from)) continue;
      for (const a of owners.get(p.from) ?? []) for (const b of viaPackage.get(p.name) ?? []) if (a !== b) this.add(a, b, { from: p.from, to: p.name, package: true });
    }
  }

  private add(a: string, b: string, e: ArchitectureEvidence) {
    const k = key(a, b);
    (this.pairs.get(k) ?? this.pairs.set(k, []).get(k)!).push(e);
  }

  /** Imports behind an arrow from `a` to `b`: a component importing an outside system counts once per file. */
  between(a: string, b: string): { imports: number; evidence: ArchitectureEvidence[] } {
    return arrowEvidence(this.pairs.get(key(a, b)) ?? []);
  }

  /** Every ordered pair the code connects. */
  keys(): string[] {
    return [...this.pairs.keys()];
  }
}

/** Where a path proposed by the model points in the project, or null when it doesn't. Matches case only when unique. */
function locate(raw: string, facts: CodeFacts): { path: string; kind: "file" | "folder" } | null {
  const path = raw.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").replace(/\/+$/, "");
  if (!path || path.split("/").some((s) => s === ".." || s === "." || s === "")) return null;
  const find = (exact: boolean) => {
    const same = (a: string, b: string) => (exact ? a === b : a.toLowerCase() === b.toLowerCase());
    const hits = new Map<string, "file" | "folder">();
    for (const f of facts.indexed) {
      if (same(f, path)) hits.set(f, "file");
      else if (f.length > path.length && f[path.length] === "/" && same(f.slice(0, path.length), path)) hits.set(f.slice(0, path.length), "folder");
    }
    return hits.size === 1 ? [...hits].map(([p, kind]) => ({ path: p, kind }))[0]! : null;
  };
  return find(true) ?? find(false);
}

const listed = (names: string[]) => (names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * Checks a proposal against the code: paths must be in the project, outside systems must be imported, and each arrow
 * is solid only when the imports show it. Detected dependencies the model left out are added. Every change is said.
 */
export function checkProposal(p: Proposal, facts: CodeFacts): Checked {
  const adjustments: string[] = [];
  const allowed = facts.pathAllowed ?? (() => true);
  const L = ARCHITECTURE_LIMITS;

  const groups = p.groups.slice(0, L.groups);
  if (p.groups.length > L.groups) adjustments.push(`The model proposed ${p.groups.length} groups; the first ${L.groups} are shown.`);
  const groupIds = new Set(groups.map((g) => g.id));

  const proposed = p.nodes.slice(0, L.nodes);
  if (p.nodes.length > L.nodes) adjustments.push(`The model proposed ${p.nodes.length} components; the first ${L.nodes} are shown.`);
  const cut = new Set(p.nodes.slice(L.nodes).map((n) => n.id));

  const imported = new Map<string, string>();
  for (const x of facts.packages) imported.set(x.name.toLowerCase(), x.name);
  const inScope = (path: string) => facts.scope === undefined || path === facts.scope || path.startsWith(`${facts.scope}/`);

  const nodes: ArchitectureNode[] = proposed.map((n) => {
    let path: string | null = null;
    let pathKind: "file" | "folder" | null = null;
    if (n.path !== null) {
      const at = locate(n.path, facts);
      if (at && !allowed(at.path)) adjustments.push(`${n.label}: its path can't be shown under the project's data controls, so it was removed.`);
      else if (at && !inScope(at.path)) adjustments.push(`${n.label}: "${at.path}" isn't inside ${facts.scope}, so it was removed.`);
      else if (at) ({ path, kind: pathKind } = at);
      else adjustments.push(`${n.label}: "${n.path}" isn't in the project, so it was removed.`);
    }
    const packages: string[] = [];
    const missing: string[] = [];
    // packages confirm only a component outside the project's files; a folder's own imports already speak for it
    for (const name of path === null ? n.packages : []) {
      const real = imported.get(name.toLowerCase());
      if (real && !packages.includes(real)) packages.push(real);
      else if (!real) missing.push(name);
    }
    if (missing.length > 0) {
      adjustments.push(packages.length > 0 || n.packages.length === 0 ? `${n.label}: no file imports ${listed(missing)}, so it was removed.` : `${n.label}: no file imports ${listed(missing)}, so nothing in the code confirms it.`);
    }
    return { id: n.id, label: n.label, kind: n.kind, description: n.description, group: n.group !== null && groupIds.has(n.group) ? n.group : null, path, pathKind, files: 0, packages, role: "part", inside: null };
  });

  // A path belongs to one component. When the model gives several the same folder, the code can't say which of its
  // files is whose, and imports inside the folder would show as arrows between them; the first keeps it.
  const firstAt = new Map<string, ArchitectureNode>();
  const sharing = new Map<ArchitectureNode, ArchitectureNode[]>();
  for (const n of nodes) {
    if (n.path === null) continue;
    const first = firstAt.get(n.path);
    if (!first) {
      firstAt.set(n.path, n);
      continue;
    }
    sharing.set(first, [...(sharing.get(first) ?? []), n]);
    n.path = null;
    n.pathKind = null;
  }
  for (const [first, others] of sharing) {
    const names = listed(others.map((n) => n.label));
    adjustments.push(`${names} ${others.length === 1 ? "was" : "were"} given "${first.path}", which is already the path of ${first.label}. The code can't tell their files apart, so only ${first.label} keeps it.`);
  }

  // files per component, and how much of the code the components cover
  const pathOf = new Map(nodes.filter((n) => n.path !== null).map((n) => [n.path!, n] as const));
  let inComponents = 0;
  for (const f of facts.files) {
    const owner = ownerOf(f, pathOf.keys());
    if (owner === null) continue;
    inComponents++;
    for (const n of nodes) if (n.path === owner) n.files++;
  }

  const conn = new Connections(nodes, facts);
  const ids = new Map(nodes.map((n) => [n.id, n]));
  const edges: ArchitectureEdge[] = [];
  const drawn = new Set<string>();
  if (p.edges.length > L.edges) adjustments.push(`The model proposed ${p.edges.length} arrows; the first ${L.edges} were checked.`);
  // the model sometimes names a component by its path or its label instead of its id: follow a name that fits one only
  const aliases = new Map<string, string | null>();
  for (const n of nodes) {
    for (const name of [n.path === null ? "" : toId(n.path), toId(n.label)]) {
      if (!name || ids.has(name)) continue;
      aliases.set(name, aliases.has(name) && aliases.get(name) !== n.id ? null : n.id);
    }
  }
  const resolve = (end: string) => (ids.has(end) ? end : (aliases.get(end) ?? end));
  const claimed = p.edges
    .slice(0, L.edges)
    .filter((e) => !cut.has(e.from) && !cut.has(e.to))
    .map((e) => ({ ...e, from: resolve(e.from), to: resolve(e.to) }));
  const claimedKeys = new Set(claimed.map((e) => key(e.from, e.to)));
  const unknownEnds = new Map<string, number>();
  for (const e of claimed) {
    const unknown = [e.from, e.to].find((id) => !ids.has(id));
    if (unknown) {
      unknownEnds.set(unknown, (unknownEnds.get(unknown) ?? 0) + 1);
      continue;
    }
    if (e.from === e.to) {
      adjustments.push(`An arrow from ${ids.get(e.from)!.label} to itself was left out.`);
      continue;
    }
    let { from, to } = e;
    let found = conn.between(from, to);
    if (found.imports === 0 && !claimedKeys.has(key(to, from)) && conn.between(to, from).imports > 0) {
      adjustments.push(`The arrow between ${ids.get(from)!.label} and ${ids.get(to)!.label} was turned around: the code shows ${ids.get(to)!.label} importing ${ids.get(from)!.label}.`);
      [from, to] = [to, from];
      found = conn.between(from, to);
    }
    if (drawn.has(key(from, to))) continue;
    drawn.add(key(from, to));
    edges.push({ from, to, label: e.label, origin: found.imports > 0 ? "detected" : "inferred", addedByBuddy: false, imports: found.imports, evidence: found.evidence });
  }

  for (const [end, count] of unknownEnds) {
    adjustments.push(count === 1 ? `An arrow to "${end}", which isn't a component, was left out.` : `${count} arrows to "${end}", which isn't a component, were left out.`);
  }

  // what the code shows and the model didn't draw, in either direction
  const missed = conn
    .keys()
    .map((k) => k.split(">") as [string, string])
    .filter(([a, b]) => !drawn.has(key(a, b)) && !drawn.has(key(b, a)))
    .map(([a, b]) => ({ a, b, ...conn.between(a, b) }))
    .sort((x, y) => y.imports - x.imports || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
    // two components importing each other get one arrow, the way most imports go
    .filter((m, i, all) => !all.slice(0, i).some((o) => o.a === m.b && o.b === m.a));
  const room = Math.max(0, L.edges - edges.length);
  const added = missed.slice(0, room);
  for (const m of added) edges.push({ from: m.a, to: m.b, label: null, origin: "detected", addedByBuddy: true, imports: m.imports, evidence: m.evidence });
  if (added.length > 0) adjustments.push(`Buddy added ${added.length} ${added.length === 1 ? "arrow" : "arrows"} the code shows and the model left out.`);
  const undrawn = missed.slice(room).map((m) => key(m.a, m.b));
  if (undrawn.length > 0) adjustments.push(`${undrawn.length} more ${undrawn.length === 1 ? "dependency" : "dependencies"} the code shows didn't fit (at most ${L.edges} arrows).`);

  return { groups, nodes, edges, adjustments, coverage: { codeFiles: facts.files.length, inComponents }, basis: { undrawn } };
}

/**
 * Why a diagram no longer matches the code, or null while it does: a component's path is gone, an arrow the code
 * showed no longer is, or the code now connects two components the diagram doesn't. A view that draws every code file
 * of a folder (`everyFileUnder`) is also out of date when a code file is added there.
 */
export function staleness(d: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[]; basis: Basis }, facts: CodeFacts, opts: { everyFileUnder?: string } = {}): string | null {
  const reasons: string[] = [];
  const label = new Map(d.nodes.map((n) => [n.id, n.label]));
  for (const n of d.nodes) if (n.path !== null && !locate(n.path, facts)) reasons.push(`"${n.path}" is no longer in the project`);
  if (opts.everyFileUnder !== undefined) {
    const drawn = new Set(d.nodes.map((n) => n.path));
    const added = facts.files.filter((f) => f.startsWith(`${opts.everyFileUnder}/`) && !drawn.has(f)).sort();
    for (const f of added) reasons.push(`"${f}" was added`);
  }
  const conn = new Connections(d.nodes, facts);
  for (const e of d.edges) {
    if (e.origin === "detected" && conn.between(e.from, e.to).imports === 0) reasons.push(`${label.get(e.from)} no longer imports ${label.get(e.to)}`);
  }
  const drawn = new Set(d.edges.flatMap((e) => [key(e.from, e.to), key(e.to, e.from)]));
  const known = new Set(d.basis.undrawn);
  for (const k of conn.keys().sort()) {
    if (drawn.has(k) || known.has(k)) continue;
    const [a, b] = k.split(">") as [string, string];
    reasons.push(`${label.get(a)} now imports ${label.get(b)}`);
  }
  if (reasons.length === 0) return null;
  return reasons.length === 1 ? `${reasons[0]}.` : `${reasons[0]} (and ${reasons.length - 1} more ${reasons.length === 2 ? "change" : "changes"}).`;
}
