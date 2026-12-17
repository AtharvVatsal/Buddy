import { moduleOf } from "../codeintel/graph";

/**
 * The folders a model may choose architecture components from, built from the file index and the code analysis
 * (never by a model). It starts from the code-analysis modules and splits the biggest ones into their subfolders
 * until there are enough units to describe the system, so a large project isn't one box per top-level folder.
 */

export interface OutlineInput {
  /** Indexed files; `language` is null for files that aren't code. */
  files: { path: string; language: string | null; isTest: boolean }[];
  /** Detected file-to-file imports (resolved inside the project). */
  imports: { from: string; to: string }[];
  /** Detected imports of outside packages. */
  packages: { from: string; name: string }[];
  /** Exported names, per file. */
  exported: { path: string; name: string }[];
}

export interface OutlineUnit {
  path: string;
  codeFiles: number;
  languages: string[];
  /** The exported names of its most-imported files. */
  names: string[];
  /** Other units its files import from, with how many file-to-file imports. */
  importsTo: { path: string; imports: number }[];
  packages: { name: string; files: number }[];
}

export interface Outline {
  units: OutlineUnit[];
  /** Code files at the project root: not units, but valid component paths. */
  rootFiles: string[];
  /** Outside packages across the project, most used first. */
  packages: { name: string; files: number }[];
  totalCodeFiles: number;
}

export interface OutlineOptions {
  /** Stop splitting before the outline has more units than this. */
  maxUnits?: number;
  /** Only folders with at least this many code files are split. */
  splitMin?: number;
  /** Describe only the inside of this folder: it is the one unit to start from, and files outside it are left out. */
  root?: string;
}

const MAX_UNITS = 40;
const SPLIT_MIN = 8;
const MAX_NAMES = 5;
const MAX_IMPORTS_TO = 8;
const MAX_PACKAGES_PER_UNIT = 5;
const MAX_PACKAGES = 20;
const MAX_ROOT_FILES = 12;

/** Folders whose code isn't part of how the system works: tests, examples, docs, build output, vendored code. */
const LEFT_OUT = new Set([
  "test", "tests", "__tests__", "spec", "specs", "e2e", "fixtures", "__fixtures__", "__mocks__", "mocks",
  "example", "examples", "sample", "samples", "demo", "demos", "doc", "docs", "bench", "benches", "benchmarks",
  "vendor", "third_party", "node_modules", "dist", "build", "out", "target", "coverage", "generated", "migrations",
]);

export function isArchitectureFile(f: OutlineInput["files"][number]): boolean {
  if (f.language === null || f.isTest) return false;
  const folders = f.path.split("/").slice(0, -1);
  return !folders.some((s) => s.startsWith(".") || LEFT_OUT.has(s.toLowerCase()));
}

/** The most specific unit path that is the file itself or a folder holding it; null when none does. */
export function ownerOf(path: string, unitPaths: Iterable<string>): string | null {
  let best: string | null = null;
  for (const u of unitPaths) {
    if ((path === u || path.startsWith(`${u}/`)) && (best === null || u.length > best.length)) best = u;
  }
  return best;
}

/**
 * How a unit would be split: into its own direct files (kept under its path) and one unit per subfolder, descending
 * through folders that only hold one subfolder. Null when it can't be split into at least two.
 */
function proposeSplit(path: string, files: string[]): Map<string, string[]> | null {
  let base = path;
  for (;;) {
    const direct: string[] = [];
    const children = new Map<string, string[]>();
    for (const f of files) {
      const rest = f.slice(base.length + 1);
      const slash = rest.indexOf("/");
      if (slash === -1) direct.push(f);
      else {
        const child = `${base}/${rest.slice(0, slash)}`;
        (children.get(child) ?? children.set(child, []).get(child)!).push(f);
      }
    }
    if (direct.length === 0 && children.size === 1) {
      base = [...children.keys()][0]!;
      continue;
    }
    const out = new Map<string, string[]>(children);
    if (direct.length > 0) out.set(base, direct);
    return out.size >= 2 ? out : null;
  }
}

export function buildOutline(input: OutlineInput, opts: OutlineOptions = {}): Outline {
  const maxUnits = opts.maxUnits ?? MAX_UNITS;
  const splitMin = opts.splitMin ?? SPLIT_MIN;
  const root = opts.root;
  const eligible = input.files.filter((f) => isArchitectureFile(f) && (root === undefined || f.path.startsWith(`${root}/`)));
  const language = new Map(eligible.map((f) => [f.path, f.language!]));
  const rootFiles = root === undefined ? eligible.filter((f) => !f.path.includes("/")).map((f) => f.path).sort() : [];

  // units, each with the files it owns: the code-analysis modules, or the one folder being described
  const units = new Map<string, string[]>();
  for (const f of eligible) {
    if (root === undefined && !f.path.includes("/")) continue;
    const m = root ?? moduleOf(f.path);
    (units.get(m) ?? units.set(m, []).get(m)!).push(f.path);
  }
  for (let changed = true; changed; ) {
    changed = false;
    const bySize = [...units].filter(([, fs]) => fs.length >= splitMin).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    for (const [path, fs] of bySize) {
      const split = proposeSplit(path, fs);
      if (!split || units.size - 1 + split.size > maxUnits) continue;
      units.delete(path);
      for (const [p, owned] of split) units.set(p, owned);
      changed = true;
      break;
    }
  }

  const unitPaths = [...units.keys()];
  const owner = new Map<string, string | null>();
  for (const f of eligible) owner.set(f.path, root !== undefined || f.path.includes("/") ? ownerOf(f.path, unitPaths) : null);

  const importedBy = new Map<string, number>();
  const between = new Map<string, Map<string, number>>();
  for (const i of input.imports) {
    if (!language.has(i.from) || i.from === i.to) continue;
    importedBy.set(i.to, (importedBy.get(i.to) ?? 0) + 1);
    const a = owner.get(i.from);
    const b = owner.get(i.to);
    if (!a || !b || a === b) continue;
    const m = between.get(a) ?? between.set(a, new Map()).get(a)!;
    m.set(b, (m.get(b) ?? 0) + 1);
  }

  const pkgFiles = new Map<string, Map<string, Set<string>>>();
  const allPkg = new Map<string, Set<string>>();
  for (const p of input.packages) {
    if (!language.has(p.from)) continue;
    (allPkg.get(p.name) ?? allPkg.set(p.name, new Set()).get(p.name)!).add(p.from);
    const u = owner.get(p.from);
    if (!u) continue;
    const m = pkgFiles.get(u) ?? pkgFiles.set(u, new Map()).get(u)!;
    (m.get(p.name) ?? m.set(p.name, new Set()).get(p.name)!).add(p.from);
  }
  const ranked = (m: Map<string, Set<string>> | undefined, cap: number) =>
    [...(m ?? [])].map(([name, fs]) => ({ name, files: fs.size })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)).slice(0, cap);

  const namesByFile = new Map<string, string[]>();
  for (const e of input.exported) (namesByFile.get(e.path) ?? namesByFile.set(e.path, []).get(e.path)!).push(e.name);

  const out: OutlineUnit[] = [...units].map(([path, owned]) => {
    const langs = new Map<string, number>();
    for (const f of owned) langs.set(language.get(f)!, (langs.get(language.get(f)!) ?? 0) + 1);
    const names: string[] = [];
    const byUse = [...owned].sort((a, b) => (importedBy.get(b) ?? 0) - (importedBy.get(a) ?? 0) || a.localeCompare(b));
    for (const f of byUse) {
      for (const n of [...(namesByFile.get(f) ?? [])].sort()) if (names.length < MAX_NAMES && !names.includes(n)) names.push(n);
      if (names.length >= MAX_NAMES) break;
    }
    return {
      path,
      codeFiles: owned.length,
      languages: [...langs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([l]) => l),
      names,
      importsTo: [...(between.get(path) ?? [])].map(([p, n]) => ({ path: p, imports: n })).sort((a, b) => b.imports - a.imports || a.path.localeCompare(b.path)).slice(0, MAX_IMPORTS_TO),
      packages: ranked(pkgFiles.get(path), MAX_PACKAGES_PER_UNIT),
    };
  });
  out.sort((a, b) => b.codeFiles - a.codeFiles || a.path.localeCompare(b.path));
  return { units: out, rootFiles: rootFiles.slice(0, MAX_ROOT_FILES), packages: ranked(allPkg, MAX_PACKAGES), totalCodeFiles: eligible.length };
}
