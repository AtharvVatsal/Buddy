import { describe, expect, it } from "vitest";
import { moduleOf } from "../src/modules/codeintel/graph";
import { inferTestLinks, sourceStem } from "../src/modules/codeintel/infer";

const links = (all: string[], tests: string[]) => inferTestLinks(new Set([...all, ...tests]), new Set(tests)).map((l) => `${l.from} -> ${l.to}`);

describe("sourceStem", () => {
  it("strips the usual test markers", () => {
    expect(sourceStem("foo.test.ts")).toBe("foo");
    expect(sourceStem("foo.spec.tsx")).toBe("foo");
    expect(sourceStem("foo_test.py")).toBe("foo");
    expect(sourceStem("test_foo.py")).toBe("foo");
    expect(sourceStem("foo-test.js")).toBe("foo");
    expect(sourceStem("foo.tests.js")).toBe("foo");
    expect(sourceStem("plain.ts")).toBe("plain");
  });
});

describe("inferTestLinks", () => {
  it("links a test to the source file beside it with the matching name", () => {
    expect(links(["src/a.ts", "src/b.ts"], ["src/a.test.ts"])).toEqual(["src/a.test.ts -> src/a.ts"]);
  });

  it("links a test in a __tests__ or tests folder to the source file in the folder above", () => {
    expect(links(["src/a.ts", "lib/a.ts"], ["src/__tests__/a.test.ts"])).toEqual(["src/__tests__/a.test.ts -> src/a.ts"]);
    expect(links(["pkg/util.py"], ["pkg/tests/test_util.py"])).toEqual(["pkg/tests/test_util.py -> pkg/util.py"]);
  });

  it("links a test elsewhere only when exactly one source file has that name", () => {
    expect(links(["src/parser.ts"], ["test/parser.test.ts"])).toEqual(["test/parser.test.ts -> src/parser.ts"]);
    expect(links(["src/a/index.ts", "src/b/index.ts"], ["test/index.test.ts"])).toEqual([]); // ambiguous: say nothing
  });

  it("prefers the same folder when several files share the name", () => {
    expect(links(["src/a/util.ts", "src/b/util.ts"], ["src/b/util.test.ts"])).toEqual(["src/b/util.test.ts -> src/b/util.ts"]);
  });

  it("does not cross languages, link a test to another test, or invent links for unsupported files", () => {
    expect(links(["a.py"], ["a.test.ts"])).toEqual([]);
    expect(links([], ["a.test.ts", "a.spec.ts"])).toEqual([]);
    expect(links(["a.md"], ["a.test.ts"])).toEqual([]);
  });

  it("explains each link", () => {
    const [l] = inferTestLinks(new Set(["src/a.ts", "src/a.test.ts"]), new Set(["src/a.test.ts"]));
    expect(l!.reason).toMatch(/same folder and matching name/);
  });
});

describe("moduleOf", () => {
  it("uses the first folder, or two when the first only groups modules", () => {
    expect(moduleOf("README.md")).toBe("(root)");
    expect(moduleOf("docs/a.md")).toBe("docs");
    expect(moduleOf("apps/web/src/x.ts")).toBe("apps/web");
    expect(moduleOf("packages/shared/index.ts")).toBe("packages/shared");
    expect(moduleOf("apps/readme.md")).toBe("apps"); // too shallow to have a second level
    expect(moduleOf("src/main.ts")).toBe("src");
    expect(moduleOf("src/lib/x.ts")).toBe("src/lib");
    expect(moduleOf("backend/services/auth.ts")).toBe("backend");
  });
});
