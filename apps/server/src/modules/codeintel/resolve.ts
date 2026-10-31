import { builtinModules } from "node:module";
import { posix } from "node:path";
import type { GrammarName } from "./parser";

/**
 * Turns an import specifier into the project file it refers to — or says it is an external package, or that it
 * could not be resolved. Only files that exist in the index are ever returned, so a result is always a real
 * project path. Supported: relative imports (with TypeScript's `.js`→`.ts` convention and index files), tsconfig
 * `paths`/`baseUrl` (with `extends`), workspace packages found in the project's own package.json files, and
 * Python's relative and project-rooted imports.
 */
export interface Resolution {
  /** The project file, when the import resolves to one. */
  toPath: string | null;
  /** The external package, when the specifier names one. */
  packageName: string | null;
}

export type ReadText = (path: string) => Promise<string | null>;

const TS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".d.ts", ".json"];
const JS_TO_TS: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };
const BUILTINS = new Set(builtinModules.map((m) => m.split("/")[0]!));
const MAX_EXTENDS = 5;

/** JSON with comments and trailing commas, as tsconfig allows. String-aware, so "//" inside a string survives. */
export function parseJsonc(text: string): unknown {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/^﻿/, "").replace(/,(\s*[}\]])/g, "$1"));
}

interface TsConfig {
  /** `compilerOptions.baseUrl`, project-relative ("" = the project root); null when not set. */
  baseUrl: string | null;
  paths: Record<string, string[]>;
  /** Where the effective `paths` were declared; their targets are relative to `baseUrl` if set, else to this folder. */
  pathsDir: string;
}

interface WorkspacePackage {
  dir: string;
  exports: unknown;
  entries: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export class ProjectResolver {
  private readonly dirs = new Set<string>();
  private readonly tsconfigs = new Map<string, TsConfig | null>();
  private packages = new Map<string, WorkspacePackage>();

  private constructor(
    private readonly files: ReadonlySet<string>,
    private readonly readText: ReadText,
  ) {
    for (const f of files) {
      let d = posix.dirname(f);
      while (d !== "." && !this.dirs.has(d)) {
        this.dirs.add(d);
        d = posix.dirname(d);
      }
    }
  }

  static async create(files: ReadonlySet<string>, readText: ReadText): Promise<ProjectResolver> {
    const r = new ProjectResolver(files, readText);
    await r.loadPackages();
    return r;
  }

  // ---- public ------------------------------------------------------------------------------------

  async resolve(from: string, specifier: string, grammar: GrammarName): Promise<Resolution> {
    return grammar === "python" ? this.resolvePython(from, specifier) : this.resolveEcmaScript(from, specifier);
  }

  // ---- TypeScript / JavaScript ---------------------------------------------------------------------

  private async resolveEcmaScript(from: string, spec: string): Promise<Resolution> {
    const none: Resolution = { toPath: null, packageName: null };
    const hit = (toPath: string | null): Resolution | null => (toPath ? { toPath, packageName: null } : null);

    if (spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")) {
      return hit(this.probe(posix.normalize(posix.join(posix.dirname(from), spec)))) ?? none;
    }
    if (spec.startsWith("/") || /^[A-Za-z]:[\\/]/.test(spec)) return none; // absolute paths are not portable imports

    const config = await this.tsconfigFor(from);
    if (config) {
      const viaPaths = this.matchPaths(config, spec);
      if (viaPaths) return { toPath: viaPaths, packageName: null };
      if (config.baseUrl !== null) {
        const viaBase = this.probe(posix.normalize(posix.join(config.baseUrl, spec)));
        if (viaBase) return { toPath: viaBase, packageName: null };
      }
    }

    const pkg = this.workspacePackage(spec);
    if (pkg) {
      const target = this.resolveWorkspace(pkg.pkg, pkg.subpath);
      if (target) return { toPath: target, packageName: null };
    }

    return { toPath: null, packageName: externalName(spec) };
  }

  /** The file at `base`, trying extensions, TypeScript's `.js`→`.ts` convention and `index` files. */
  private probe(base: string): string | null {
    const path = base === "." ? "" : base;
    const ext = posix.extname(path);
    if (path && this.files.has(path) && !this.dirs.has(path)) {
      if (JS_TO_TS[ext]) {
        const stem = path.slice(0, -ext.length);
        for (const alt of JS_TO_TS[ext]!) if (this.files.has(stem + alt)) return stem + alt;
      }
      return path;
    }
    if (path && JS_TO_TS[ext]) {
      const stem = path.slice(0, -ext.length);
      for (const alt of JS_TO_TS[ext]!) if (this.files.has(stem + alt)) return stem + alt;
    }
    if (path) for (const e of TS_EXTENSIONS) if (this.files.has(path + e)) return path + e;
    const index = path ? `${path}/index` : "index";
    for (const e of TS_EXTENSIONS) if (this.files.has(index + e)) return index + e;
    return null;
  }

  private matchPaths(config: TsConfig, spec: string): string | null {
    let best: { prefixLength: number; targets: string[]; star: string } | null = null;
    for (const [pattern, targets] of Object.entries(config.paths)) {
      const star = pattern.indexOf("*");
      if (star < 0) {
        if (pattern === spec && (!best || pattern.length > best.prefixLength)) best = { prefixLength: pattern.length, targets, star: "" };
      } else {
        const prefix = pattern.slice(0, star);
        const suffix = pattern.slice(star + 1);
        if (spec.startsWith(prefix) && spec.endsWith(suffix) && spec.length >= prefix.length + suffix.length && (!best || prefix.length > best.prefixLength)) {
          best = { prefixLength: prefix.length, targets, star: spec.slice(prefix.length, spec.length - suffix.length) };
        }
      }
    }
    if (!best) return null;
    for (const target of best.targets) {
      const replaced = target.replace("*", best.star);
      const found = this.probe(posix.normalize(posix.join(config.baseUrl ?? config.pathsDir, replaced)));
      if (found) return found;
    }
    return null;
  }

  /** The nearest tsconfig.json / jsconfig.json above `file`, with `extends` followed inside the project. */
  private async tsconfigFor(file: string): Promise<TsConfig | null> {
    let dir = posix.dirname(file);
    for (;;) {
      for (const name of ["tsconfig.json", "jsconfig.json"]) {
        const candidate = dir === "." ? name : `${dir}/${name}`;
        if (this.files.has(candidate)) return this.loadTsconfig(candidate);
      }
      if (dir === ".") return null;
      dir = posix.dirname(dir);
    }
  }

  private async loadTsconfig(path: string, depth = 0): Promise<TsConfig | null> {
    if (this.tsconfigs.has(path)) return this.tsconfigs.get(path)!;
    this.tsconfigs.set(path, null); // breaks extends cycles
    let json: unknown;
    try {
      const text = await this.readText(path);
      if (text === null) return null;
      json = parseJsonc(text);
    } catch {
      return null;
    }
    if (!isObject(json)) return null;

    const dir = posix.dirname(path);
    const here = (rel: string) => posix.normalize(posix.join(dir === "." ? "" : dir, rel));
    let inherited: TsConfig | null = null;
    const ext = json.extends;
    const first = typeof ext === "string" ? ext : Array.isArray(ext) && typeof ext[0] === "string" ? ext[0] : null;
    if (first && first.startsWith(".") && depth < MAX_EXTENDS) {
      const base = here(first);
      const target = [base, `${base}.json`].find((c) => this.files.has(c));
      if (target) inherited = await this.loadTsconfig(target, depth + 1);
    }

    const options = isObject(json.compilerOptions) ? json.compilerOptions : {};
    const folder = dir === "." ? "" : dir;
    let baseUrl = inherited?.baseUrl ?? null;
    let paths = inherited?.paths ?? {};
    let pathsDir = inherited?.pathsDir ?? folder;
    if (typeof options.baseUrl === "string") {
      const resolved = here(options.baseUrl);
      baseUrl = resolved === "." ? "" : resolved;
    }
    if (isObject(options.paths)) {
      paths = {};
      pathsDir = folder;
      for (const [k, v] of Object.entries(options.paths)) if (Array.isArray(v)) paths[k] = v.filter((t): t is string => typeof t === "string");
    }
    const config: TsConfig = { baseUrl, paths, pathsDir };
    this.tsconfigs.set(path, config);
    return config;
  }

  // ---- workspace packages ------------------------------------------------------------------------

  private async loadPackages(): Promise<void> {
    for (const f of this.files) {
      if (!f.endsWith("package.json") || (f !== "package.json" && !f.endsWith("/package.json"))) continue;
      if (f.includes("node_modules/")) continue;
      let json: unknown;
      try {
        const text = await this.readText(f);
        if (text === null) continue;
        json = JSON.parse(text);
      } catch {
        continue;
      }
      if (!isObject(json) || typeof json.name !== "string" || !json.name) continue;
      const dir = posix.dirname(f) === "." ? "" : posix.dirname(f);
      const entries = ["module", "main", "types"].map((k) => json[k]).filter((v): v is string => typeof v === "string");
      if (!this.packages.has(json.name)) this.packages.set(json.name, { dir, exports: json.exports, entries });
    }
  }

  private workspacePackage(spec: string): { pkg: WorkspacePackage; subpath: string } | null {
    const parts = spec.split("/");
    const nameLength = spec.startsWith("@") ? 2 : 1;
    const name = parts.slice(0, nameLength).join("/");
    const pkg = this.packages.get(name);
    return pkg ? { pkg, subpath: parts.slice(nameLength).join("/") } : null;
  }

  private resolveWorkspace(pkg: WorkspacePackage, subpath: string): string | null {
    const at = (rel: string) => this.probe(posix.normalize(posix.join(pkg.dir, rel)));
    const key = subpath ? `./${subpath}` : ".";

    if (isObject(pkg.exports)) {
      const keyed = Object.keys(pkg.exports).some((k) => k.startsWith("."));
      const entry = keyed ? pkg.exports[key] : key === "." ? pkg.exports : undefined;
      const target = pickCondition(entry);
      if (target) {
        const found = at(target);
        if (found) return found;
      }
    } else if (typeof pkg.exports === "string" && key === ".") {
      const found = at(pkg.exports);
      if (found) return found;
    }
    if (!subpath) {
      for (const e of pkg.entries) {
        const found = at(e);
        if (found) return found;
      }
      return at("src/index") ?? at("index");
    }
    return at(subpath) ?? at(`src/${subpath}`);
  }

  // ---- Python ---------------------------------------------------------------------------------------

  private resolvePython(from: string, spec: string): Resolution {
    const dots = /^\.*/.exec(spec)![0].length;
    const parts = spec.slice(dots).split(".").filter(Boolean);

    if (dots > 0) {
      let base = posix.dirname(from);
      for (let i = 1; i < dots; i++) base = base === "." ? "." : posix.dirname(base);
      return { toPath: this.pythonModule(base, parts), packageName: null };
    }

    // Absolute imports in Python 3 start from the top of the import path, not from the importing file's own folder:
    // `import subprocess` inside `asyncio/` means the top-level subprocess.py, never the sibling asyncio/subprocess.py.
    // So the project root (and a top-level src/) come first. Only when nothing there matches are the importing
    // file's folders tried — that is how a plain script (`python tools/run.py`, which puts its own folder on the
    // path) finds a helper module next to it.
    const roots: string[] = ["."];
    if (this.dirs.has("src")) roots.push("src");
    for (let d = posix.dirname(from); d !== "."; d = posix.dirname(d)) if (!roots.includes(d)) roots.push(d);
    for (const root of roots) {
      const found = this.pythonModule(root, parts);
      if (found) return { toPath: found, packageName: null };
    }
    return { toPath: null, packageName: parts[0] ?? spec };
  }

  private pythonModule(root: string, parts: string[]): string | null {
    const at = (rel: string) => (root === "." ? rel : `${root}/${rel}`);
    if (parts.length === 0) return [at("__init__.py"), at("__init__.pyi")].find((c) => this.files.has(c)) ?? null;
    const rel = parts.join("/");
    return [at(`${rel}.py`), at(`${rel}.pyi`), at(`${rel}/__init__.py`), at(`${rel}/__init__.pyi`)].find((c) => this.files.has(c)) ?? null;
  }
}

/** The first usable target of a package.json `exports` entry (a path, or conditions). Prefers source-like conditions. */
function pickCondition(entry: unknown): string | null {
  if (typeof entry === "string") return entry;
  if (Array.isArray(entry)) {
    for (const e of entry) {
      const r = pickCondition(e);
      if (r) return r;
    }
    return null;
  }
  if (isObject(entry)) {
    for (const cond of ["source", "import", "default", "module", "node", "require", "types"]) {
      if (cond in entry) {
        const r = pickCondition(entry[cond]);
        if (r) return r;
      }
    }
  }
  return null;
}

/** `react`, `@scope/pkg`, `node:fs` — the package a bare specifier belongs to. */
export function externalName(spec: string): string {
  if (spec.startsWith("node:")) return spec;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
  return BUILTINS.has(name) ? `node:${name}` : name;
}
