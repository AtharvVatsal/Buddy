import { describe, expect, it } from "vitest";
import { buildOutline, ownerOf, type OutlineInput } from "../src/modules/architecture/outline";

const code = (path: string, extra: Partial<OutlineInput["files"][number]> = {}) => ({ path, language: path.endsWith(".py") ? "Python" : "TypeScript", isTest: false, ...extra });

function input(paths: string[], more: Partial<OutlineInput> = {}): OutlineInput {
  return { files: paths.map((p) => code(p)), imports: [], packages: [], exported: [], ...more };
}

describe("the folder outline a model chooses components from", () => {
  it("starts from the modules and keeps small ones whole", () => {
    const o = buildOutline(input(["apps/api/src/a.ts", "apps/api/src/b.ts", "apps/web/src/main.tsx", "packages/store/src/db.ts"]));
    expect(o.units.map((u) => [u.path, u.codeFiles])).toEqual([
      ["apps/api", 2],
      ["apps/web", 1],
      ["packages/store", 1],
    ]);
  });

  it("splits the biggest folders into their subfolders, skipping folders with a single child, until it has enough units", () => {
    const files = [
      ...Array.from({ length: 6 }, (_, i) => `server/src/modules/auth/f${i}.ts`),
      ...Array.from({ length: 6 }, (_, i) => `server/src/modules/billing/f${i}.ts`),
      "server/src/main.ts",
      "server/src/lib/log.ts",
      "web/app.ts",
    ];
    const o = buildOutline(input(files), { maxUnits: 6, splitMin: 4 });
    expect(o.units.map((u) => [u.path, u.codeFiles])).toEqual([
      ["server/src/modules/auth", 6],
      ["server/src/modules/billing", 6],
      ["server/src", 1], // its own files, directly in it
      ["server/src/lib", 1],
      ["web", 1],
    ]);
  });

  it("describes the inside of a folder, split into its own subfolders", () => {
    const files = [
      ...Array.from({ length: 5 }, (_, i) => `apps/server/src/modules/auth/f${i}.ts`),
      ...Array.from({ length: 5 }, (_, i) => `apps/server/src/modules/orders/f${i}.ts`),
      "apps/server/src/app.ts",
      "apps/web/src/main.tsx",
      "server.ts",
    ];
    const o = buildOutline(input(files, { imports: [{ from: "apps/server/src/app.ts", to: "apps/server/src/modules/auth/f0.ts" }, { from: "apps/web/src/main.tsx", to: "apps/server/src/app.ts" }] }), { root: "apps/server" });
    expect(o.units.map((u) => [u.path, u.codeFiles])).toEqual([
      ["apps/server/src/modules/auth", 5],
      ["apps/server/src/modules/orders", 5],
      ["apps/server/src", 1],
    ]);
    expect(o.totalCodeFiles).toBe(11);
    expect(o.rootFiles).toEqual([]);
    expect(o.units.find((u) => u.path === "apps/server/src")!.importsTo).toEqual([{ path: "apps/server/src/modules/auth", imports: 1 }]);
  });

  it("never splits past the unit limit", () => {
    const files = Array.from({ length: 30 }, (_, i) => `big/part${i}/x.ts`);
    const o = buildOutline(input([...files, "small/a.ts"]), { maxUnits: 5, splitMin: 4 });
    expect(o.units.map((u) => u.path)).toEqual(["big", "small"]);
  });

  it("leaves out tests, examples, docs, generated and vendored code, and files that aren't code", () => {
    const o = buildOutline({
      files: [code("src/app.ts"), code("src/app.test.ts", { isTest: true }), code("tests/helpers.ts"), code("examples/demo.ts"), code("docs/conf.py"), code("vendor/lib.js"), code("dist/app.js"), code("src/migrations/0001.py"), { path: "src/logo.svg", language: null, isTest: false }],
      imports: [],
      packages: [],
      exported: [],
    });
    expect(o.units.map((u) => u.path)).toEqual(["src"]);
    expect(o.totalCodeFiles).toBe(1);
  });

  it("lists the project's root files separately; a root file is a component path a model may use", () => {
    const o = buildOutline(input(["manage.py", "setup.py", "app/views.py"]));
    expect(o.units.map((u) => u.path)).toEqual(["app"]);
    expect(o.rootFiles).toEqual(["manage.py", "setup.py"]);
  });

  it("counts imports between units, the packages each one uses, and its most-used exported names", () => {
    const o = buildOutline(
      input(["api/server.ts", "api/routes.ts", "store/db.ts", "store/orders.ts", "web/main.ts"], {
        imports: [
          { from: "api/server.ts", to: "store/db.ts" },
          { from: "api/routes.ts", to: "store/orders.ts" },
          { from: "api/routes.ts", to: "api/server.ts" }, // inside one unit: not counted
          { from: "store/orders.ts", to: "store/db.ts" },
        ],
        packages: [
          { from: "api/server.ts", name: "fastify" },
          { from: "api/routes.ts", name: "fastify" },
          { from: "store/db.ts", name: "better-sqlite3" },
        ],
        exported: [
          { path: "store/db.ts", name: "db" },
          { path: "store/orders.ts", name: "saveOrder" },
          { path: "store/orders.ts", name: "listOrders" },
        ],
      }),
    );
    const store = o.units.find((u) => u.path === "store")!;
    expect(o.units.find((u) => u.path === "api")).toMatchObject({ importsTo: [{ path: "store", imports: 2 }], packages: [{ name: "fastify", files: 2 }] });
    // db.ts is imported by two files, orders.ts by one: its name comes first
    expect(store).toMatchObject({ importsTo: [], packages: [{ name: "better-sqlite3", files: 1 }], names: ["db", "listOrders", "saveOrder"] });
    expect(o.packages).toEqual([
      { name: "fastify", files: 2 },
      { name: "better-sqlite3", files: 1 },
    ]);
  });

  it("assigns a file to the most specific unit that holds it", () => {
    expect(ownerOf("server/src/modules/auth/a.ts", ["server/src", "server/src/modules/auth", "web"])).toBe("server/src/modules/auth");
    expect(ownerOf("server/src/main.ts", ["server/src", "server/src/modules/auth"])).toBe("server/src");
    expect(ownerOf("server/srcx/a.ts", ["server/src"])).toBeNull(); // a prefix of the name is not a folder
    expect(ownerOf("manage.py", ["manage.py", "app"])).toBe("manage.py");
  });
});
