import { describe, expect, it } from "vitest";
import { extract } from "../src/modules/codeintel/extract";
import { grammarFor, parseSource, type GrammarName } from "../src/modules/codeintel/parser";

async function run(grammar: GrammarName, source: string) {
  const tree = await parseSource(grammar, source);
  expect(tree).not.toBeNull();
  try {
    return extract(grammar, tree!.rootNode);
  } finally {
    tree!.delete();
  }
}

const specs = (e: Awaited<ReturnType<typeof run>>) => e.imports.map((i) => `${i.kind}:${i.specifier}${i.optional ? "?" : ""}`);
const syms = (e: Awaited<ReturnType<typeof run>>) => e.symbols.map((s) => `${s.container ? s.container + "." : ""}${s.name}:${s.kind}${s.exported ? ":exported" : ""}`);

describe("grammarFor", () => {
  it("chooses a grammar by extension and ignores everything else", () => {
    expect(grammarFor("a/b.ts")).toBe("typescript");
    expect(grammarFor("a/b.mts")).toBe("typescript");
    expect(grammarFor("a/b.TSX")).toBe("tsx");
    expect(grammarFor("a/b.jsx")).toBe("javascript");
    expect(grammarFor("a/b.cjs")).toBe("javascript");
    expect(grammarFor("a/b.py")).toBe("python");
    expect(grammarFor("a/b.json")).toBeNull();
    expect(grammarFor("Makefile")).toBeNull();
  });
});

describe("TypeScript", () => {
  const source = [
    'import { a, type B } from "./a";',
    "import x from '../x.js';",
    'import * as ns from "pkg";',
    'import "./side-effect";',
    'export * from "./re";',
    'export { c } from "./c";',
    'import fs = require("node:fs");',
    'const dyn = await import("./dyn");',
    'const req = require("./req");',
    "const computed = require(name);",
    "const tpl = import(`./t/${x}`);",
    "export function foo(p: number): string { return ''; }",
    "export class Klass { m() {} static s() {} #p = 1; }",
    "class Hidden { run() {} }",
    "export interface Shape { w: number }",
    "type Alias = string;",
    "export enum Color { Red }",
    "export const arrow = () => 1;",
    "const localFn = function () {};",
    "export const LIMIT = 5;",
    "const internal = 1;",
    "let counter = 0;",
    "export { Hidden, localFn as renamed };",
    "export default function () {}",
  ].join("\n");

  it("finds every kind of import, with its kind, and skips computed specifiers", async () => {
    const e = await run("typescript", source);
    expect(specs(e)).toEqual(expect.arrayContaining(["import:./a", "import:../x.js", "import:pkg", "import:./side-effect", "reexport:./re", "reexport:./c", "require:node:fs", "dynamic:./dyn", "require:./req"]));
    expect(specs(e).some((s) => s.includes("t/") || s.includes("name"))).toBe(false);
    expect(new Set(specs(e)).size).toBe(specs(e).length);
    expect(e.imports.find((i) => i.specifier === "./a")!.line).toBe(1);
  });

  it("lists declarations with their kind, whether they are exported, and a class's methods", async () => {
    const e = await run("typescript", source);
    const got = syms(e);
    expect(got).toEqual(
      expect.arrayContaining([
        "foo:function:exported",
        "Klass:class:exported",
        "Klass.m:method",
        "Klass.s:method",
        "Hidden:class:exported", // exported later by `export { Hidden }`
        "Hidden.run:method",
        "Shape:interface:exported",
        "Alias:type",
        "Color:enum:exported",
        "arrow:function:exported",
        "localFn:function:exported",
        "LIMIT:constant:exported",
        "default:function:exported",
      ]),
    );
    expect(got.some((s) => s.startsWith("internal") || s.startsWith("counter"))).toBe(false); // private plain values are noise
    expect(e.symbols.find((s) => s.name === "Klass")).toMatchObject({ line: 13, endLine: 13 });
  });

  it("reports syntax errors but still extracts what it can", async () => {
    const e = await run("typescript", 'import a from "./ok";\nexport function broken( {\nexport const fine = 1;');
    expect(e.hasErrors).toBe(true);
    expect(specs(e)).toContain("import:./ok");
  });

  it("handles empty files and comments only", async () => {
    expect(await run("typescript", "")).toMatchObject({ symbols: [], imports: [], hasErrors: false });
    expect(await run("typescript", "// import x from './nope'\n/* require('./nope') */")).toMatchObject({ imports: [] });
  });

  it("reads TSX", async () => {
    const e = await run("tsx", 'import React from "react";\nimport { Card } from "./Card";\nexport const Page = () => <Card title="x" />;');
    expect(specs(e)).toEqual(["import:react", "import:./Card"]);
    expect(syms(e)).toEqual(["Page:function:exported"]);
  });

  it("never mistakes a string that merely looks like an import for one", async () => {
    const e = await run("typescript", 'const s = "import x from \'./nope\'";\nconst t = `require("./nope")`;\nlog("require(\'./nope\')");');
    expect(e.imports).toEqual([]);
  });
});

describe("JavaScript", () => {
  it("reads CommonJS and ES modules", async () => {
    const e = await run("javascript", ['const m = require("./m");', 'import z from "./z";', "function f() {}", "class A { go() {} }", "module.exports = { f };", "export const g = () => {};"].join("\n"));
    expect(specs(e)).toEqual(expect.arrayContaining(["require:./m", "import:./z"]));
    expect(syms(e)).toEqual(expect.arrayContaining(["f:function", "A:class", "A.go:method", "g:function:exported"]));
  });
});

describe("Python", () => {
  const source = [
    "import os, sys",
    "import pkg.sub.mod as alias",
    "from . import sibling, other as o",
    "from .pkg.mod import thing",
    "from ..up import y",
    "from lib import *",
    "from absolute.module import name",
    "",
    "MAX_SIZE = 10",
    "_private = 1",
    "def top(): pass",
    "def _hidden(): pass",
    "@decorator",
    "def decorated(): pass",
    "class Account:",
    "    def deposit(self): pass",
    "    def _audit(self): pass",
    "    @property",
    "    def balance(self): return 1",
  ].join("\n");

  it("finds plain, aliased, relative and from-imports; names after `from x import` are optional submodule guesses", async () => {
    const e = await run("python", source);
    expect(specs(e)).toEqual(
      expect.arrayContaining([
        "import:os",
        "import:sys",
        "import:pkg.sub.mod",
        "import:.?", // the package folder itself: only counts if it has an __init__.py
        "import:.sibling?",
        "import:.other?",
        "import:.pkg.mod",
        "import:.pkg.mod.thing?",
        "import:..up",
        "import:..up.y?",
        "import:lib",
        "import:absolute.module",
        "import:absolute.module.name?",
      ]),
    );
    expect(specs(e).filter((s) => s.endsWith("?")).every((s) => s.startsWith("import:"))).toBe(true);
  });

  it("finds definitions inside module-level if/try/with blocks, but not inside functions", async () => {
    const e = await run("python", ["import sys", "if sys.platform == 'win32':", "    def win_only(): pass", "elif sys.platform == 'darwin':", "    class Mac:", "        def go(self): pass", "else:", "    def other(): pass", "try:", "    import fast", "    def fast_path(): pass", "except ImportError:", "    def fast_path(): pass", "finally:", "    def cleanup(): pass", "with open('x') as f:", "    def in_with(): pass", "def outer():", "    def inner(): pass", ""].join("\n"));
    expect(syms(e)).toEqual(["win_only:function:exported", "Mac:class:exported", "Mac.go:method:exported", "other:function:exported", "fast_path:function:exported", "fast_path:function:exported", "cleanup:function:exported", "in_with:function:exported", "outer:function:exported"]);
  });

  it("sees `from __future__ import ...`, which tree-sitter gives its own node type", async () => {
    const e = await run("python", "from __future__ import annotations\nimport os\n");
    expect(specs(e)).toEqual(["import:__future__", "import:os"]);
  });

  it("lists functions, classes, methods and CONSTANTS; underscore names are not exported", async () => {
    const got = syms(await run("python", source));
    expect(got).toEqual(
      expect.arrayContaining(["MAX_SIZE:constant:exported", "top:function:exported", "_hidden:function", "decorated:function:exported", "Account:class:exported", "Account.deposit:method:exported", "Account._audit:method", "Account.balance:method:exported"]),
    );
    expect(got.some((s) => s.startsWith("_private"))).toBe(false);
  });
});
