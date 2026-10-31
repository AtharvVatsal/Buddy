import { describe, expect, it } from "vitest";
import { externalName, parseJsonc, ProjectResolver } from "../src/modules/codeintel/resolve";

/** A project made of files (path → content, "" for files whose content doesn't matter). */
async function project(spec: Record<string, string>) {
  const resolver = await ProjectResolver.create(new Set(Object.keys(spec)), async (p) => spec[p] ?? null);
  const ts = async (from: string, specifier: string) => {
    const r = await resolver.resolve(from, specifier, "typescript");
    return r.toPath ?? (r.packageName ? `pkg:${r.packageName}` : null);
  };
  const py = async (from: string, specifier: string) => {
    const r = await resolver.resolve(from, specifier, "python");
    return r.toPath ?? (r.packageName ? `pkg:${r.packageName}` : null);
  };
  return { ts, py };
}

describe("parseJsonc", () => {
  it("accepts comments and trailing commas but keeps strings intact", () => {
    expect(parseJsonc('{\n // c\n "a": "http://x//y", /* b */ "b": [1, 2,],\n}')).toEqual({ a: "http://x//y", b: [1, 2] });
  });
});

describe("relative TypeScript/JavaScript imports", () => {
  it("finds the file with any usual extension, or an index file, and prefers source over the .js spelling", async () => {
    const { ts } = await project({
      "src/main.ts": "",
      "src/util.ts": "",
      "src/view.tsx": "",
      "src/lib/index.ts": "",
      "src/plain.js": "",
      "src/data.json": "",
      "src/both.ts": "",
      "src/both.js": "",
      "index.js": "",
    });
    expect(await ts("src/main.ts", "./util")).toBe("src/util.ts");
    expect(await ts("src/main.ts", "./util.js")).toBe("src/util.ts"); // ESM-style TypeScript
    expect(await ts("src/main.ts", "./view")).toBe("src/view.tsx");
    expect(await ts("src/main.ts", "./lib")).toBe("src/lib/index.ts");
    expect(await ts("src/main.ts", "./plain")).toBe("src/plain.js");
    expect(await ts("src/main.ts", "./data.json")).toBe("src/data.json");
    expect(await ts("src/main.ts", "./both.js")).toBe("src/both.ts");
    expect(await ts("src/lib/index.ts", "../..")).toBe("index.js");
    expect(await ts("src/lib/index.ts", "..")).toBeNull(); // src has no index file
    expect(await ts("src/main.ts", "../index")).toBe("index.js");
  });

  it("leaves an import of a missing file unresolved — neither a file nor a package", async () => {
    const { ts } = await project({ "src/main.ts": "" });
    expect(await ts("src/main.ts", "./gone")).toBeNull();
    expect(await ts("src/main.ts", "../../outside")).toBeNull();
    expect(await ts("src/main.ts", "/etc/passwd")).toBeNull();
    expect(await ts("src/main.ts", "C:\\x\\y")).toBeNull();
  });

  it("does not treat a folder as a file", async () => {
    const { ts } = await project({ "a/main.ts": "", "a/util/x.ts": "" });
    expect(await ts("a/main.ts", "./util")).toBeNull();
  });
});

describe("packages", () => {
  it("names external packages, including scoped ones, subpaths and Node built-ins", async () => {
    const { ts } = await project({ "a.ts": "" });
    expect(await ts("a.ts", "react")).toBe("pkg:react");
    expect(await ts("a.ts", "react-dom/client")).toBe("pkg:react-dom");
    expect(await ts("a.ts", "@scope/pkg/deep/file")).toBe("pkg:@scope/pkg");
    expect(await ts("a.ts", "node:fs")).toBe("pkg:node:fs");
    expect(await ts("a.ts", "fs")).toBe("pkg:node:fs");
    expect(await ts("a.ts", "path/posix")).toBe("pkg:node:path");
    expect(externalName("lodash/fp")).toBe("lodash");
  });
});

describe("tsconfig paths and baseUrl", () => {
  it("maps aliases, picking the most specific pattern, and reads comments in the config", async () => {
    const { ts } = await project({
      "tsconfig.json": '{ // aliases\n "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], "@/ui/*": ["src/components/*"], "config": ["src/config/index.ts"], }, }, }',
      "src/app.ts": "",
      "src/lib/x.ts": "",
      "src/components/Button.tsx": "",
      "src/config/index.ts": "",
      "shared/helper.ts": "",
    });
    expect(await ts("src/app.ts", "@/lib/x")).toBe("src/lib/x.ts");
    expect(await ts("src/app.ts", "@/ui/Button")).toBe("src/components/Button.tsx");
    expect(await ts("src/app.ts", "config")).toBe("src/config/index.ts");
    expect(await ts("src/app.ts", "shared/helper")).toBe("shared/helper.ts"); // baseUrl import
    expect(await ts("src/app.ts", "@/missing")).toBe("pkg:@/missing"); // an alias that matches nothing is not guessed at
  });

  it("uses the nearest tsconfig and follows extends, resolving relative to where paths were declared", async () => {
    const { ts } = await project({
      "tsconfig.base.json": '{ "compilerOptions": { "paths": { "@lib/*": ["libs/*"] } } }',
      "apps/web/tsconfig.json": '{ "extends": "../../tsconfig.base", "compilerOptions": { "strict": true } }',
      "apps/web/src/a.ts": "",
      "libs/core.ts": "",
      "apps/api/src/b.ts": "",
    });
    expect(await ts("apps/web/src/a.ts", "@lib/core")).toBe("libs/core.ts");
    expect(await ts("apps/api/src/b.ts", "@lib/core")).toBe("pkg:@lib/core"); // no tsconfig above it
  });

  it("survives a broken or cyclic config", async () => {
    const { ts } = await project({ "tsconfig.json": '{ "extends": "./tsconfig.json" ', "a.ts": "", "b.ts": "" });
    expect(await ts("a.ts", "./b")).toBe("b.ts");
    const cyclic = await project({ "tsconfig.json": '{ "extends": "./other.json" }', "other.json": '{ "extends": "./tsconfig.json" }', "a.ts": "", "b.ts": "" });
    expect(await cyclic.ts("a.ts", "./b")).toBe("b.ts");
  });
});

describe("workspace packages", () => {
  const files = {
    "package.json": '{ "name": "root" }',
    "packages/shared/package.json": '{ "name": "@acme/shared", "exports": { ".": "./src/index.ts", "./events": { "types": "./src/events.d.ts", "default": "./src/events.ts" } } }',
    "packages/shared/src/index.ts": "",
    "packages/shared/src/events.ts": "",
    "packages/shared/src/internal/deep.ts": "",
    "packages/old/package.json": '{ "name": "old-lib", "main": "lib/main.js" }',
    "packages/old/lib/main.js": "",
    "packages/bare/package.json": '{ "name": "bare" }',
    "packages/bare/src/index.ts": "",
    "packages/bare/src/thing.ts": "",
    "apps/web/src/a.ts": "",
  };

  it("resolves a package's own name to its source through exports, main, or src/index", async () => {
    const { ts } = await project(files);
    expect(await ts("apps/web/src/a.ts", "@acme/shared")).toBe("packages/shared/src/index.ts");
    expect(await ts("apps/web/src/a.ts", "@acme/shared/events")).toBe("packages/shared/src/events.ts");
    expect(await ts("apps/web/src/a.ts", "old-lib")).toBe("packages/old/lib/main.js");
    expect(await ts("apps/web/src/a.ts", "bare")).toBe("packages/bare/src/index.ts");
    expect(await ts("apps/web/src/a.ts", "bare/thing")).toBe("packages/bare/src/thing.ts");
  });

  it("falls back to a path inside the package when exports does not list a subpath", async () => {
    const { ts } = await project(files);
    expect(await ts("apps/web/src/a.ts", "@acme/shared/src/internal/deep")).toBe("packages/shared/src/internal/deep.ts");
  });

  it("treats an unknown package as external", async () => {
    const { ts } = await project(files);
    expect(await ts("apps/web/src/a.ts", "@acme/other")).toBe("pkg:@acme/other");
  });

  it("ignores package.json files it cannot read, and ones inside node_modules", async () => {
    const { ts } = await project({ "package.json": "{ nope", "node_modules/x/package.json": '{ "name": "x" }', "node_modules/x/index.js": "", "a.ts": "" });
    expect(await ts("a.ts", "x")).toBe("pkg:x");
  });
});

describe("Python", () => {
  const files = {
    "app/__init__.py": "",
    "app/main.py": "",
    "app/models.py": "",
    "app/util/__init__.py": "",
    "app/util/text.py": "",
    "app/sub/deep.py": "",
    "top.py": "",
    "src/pkg/__init__.py": "",
    "src/pkg/core.py": "",
    "scripts/run.py": "",
    "scripts/helper.py": "",
  };

  it("resolves relative imports by counting dots", async () => {
    const { py } = await project(files);
    expect(await py("app/main.py", ".")).toBe("app/__init__.py");
    expect(await py("app/main.py", ".models")).toBe("app/models.py");
    expect(await py("app/main.py", ".util")).toBe("app/util/__init__.py");
    expect(await py("app/main.py", ".util.text")).toBe("app/util/text.py");
    expect(await py("app/util/text.py", "..models")).toBe("app/models.py");
    expect(await py("app/util/text.py", "..")).toBe("app/__init__.py");
    expect(await py("app/main.py", ".missing")).toBeNull();
    expect(await py("app/main.py", "...way.too.high")).toBeNull();
  });

  it("resolves absolute imports from the project root, a top-level src, or the importing file's own folders", async () => {
    const { py } = await project(files);
    expect(await py("scripts/run.py", "app.models")).toBe("app/models.py");
    expect(await py("scripts/run.py", "app.util")).toBe("app/util/__init__.py");
    expect(await py("scripts/run.py", "pkg.core")).toBe("src/pkg/core.py");
    expect(await py("scripts/run.py", "helper")).toBe("scripts/helper.py");
    expect(await py("app/main.py", "top")).toBe("top.py");
  });

  it("resolves an absolute import from the top, never to a same-named sibling (Python 3 semantics)", async () => {
    const { py } = await project({
      "subprocess.py": "",
      "pkg/__init__.py": "",
      "pkg/subprocess.py": "",
      "pkg/events.py": "",
      "tools/run.py": "",
      "tools/parse.py": "",
      "parse.py": "",
    });
    expect(await py("pkg/events.py", "subprocess")).toBe("subprocess.py"); // not pkg/subprocess.py
    expect(await py("pkg/events.py", ".subprocess")).toBe("pkg/subprocess.py"); // a relative import does mean the sibling
    expect(await py("pkg/events.py", "pkg.subprocess")).toBe("pkg/subprocess.py");
    expect(await py("tools/run.py", "parse")).toBe("parse.py"); // the root wins over a script's own folder
  });

  it("calls anything else an external package by its top-level name", async () => {
    const { py } = await project(files);
    expect(await py("app/main.py", "numpy.linalg")).toBe("pkg:numpy");
    expect(await py("app/main.py", "os")).toBe("pkg:os");
  });
});
