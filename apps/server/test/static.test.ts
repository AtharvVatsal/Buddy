import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers";

let t: TestApp;
let dist: string;

beforeEach(async () => {
  dist = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-dist-")));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "<!doctype html><title>Buddy</title><div id=root></div>");
  writeFileSync(join(dist, "assets", "app-1.js"), "console.log('one')");
  writeFileSync(join(dist, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  t = await createTestApp({ webDistDir: dist });
});
afterEach(async () => {
  await t.close();
  rmSync(dist, { recursive: true, force: true });
});

describe("serving the built UI", () => {
  it("serves files with their real content types", async () => {
    const js = await t.call("/assets/app-1.js");
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-type"]).toMatch(/javascript/);
    expect((await t.call("/favicon.svg")).headers["content-type"]).toMatch(/svg/);
  });

  it("falls back to index.html for client-side routes", async () => {
    for (const url of ["/", "/overview", "/sessions?s=abc", "/memory?m=1", "/some/deep/route"]) {
      const res = await t.call(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers["content-type"], url).toMatch(/text\/html/);
      expect(res.body, url).toContain('<div id=root>');
    }
  });

  it("serves files added after startup (a rebuilt UI needs no restart)", async () => {
    expect((await t.call("/assets/app-2.js")).statusCode).toBe(404);
    writeFileSync(join(dist, "assets", "app-2.js"), "console.log('two')");
    const res = await t.call("/assets/app-2.js");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/javascript/);
    expect(res.body).toContain("two");
  });

  it("answers a missing file with 404, never with HTML posing as a script or stylesheet", async () => {
    for (const url of ["/assets/missing.js", "/assets/missing.css", "/missing.png", "/assets/old-hash-abc123.js?v=1"]) {
      const res = await t.call(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.headers["content-type"], url).not.toMatch(/text\/html/);
    }
  });

  it("keeps API errors as JSON, and never serves HTML for an unknown API route", async () => {
    const res = await t.call("/api/nope");
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("not_found");
    const post = await t.call({ method: "POST", url: "/overview", payload: {} });
    expect(post.statusCode).toBe(404); // only GET navigations fall back to the app
  });

  it("will not serve files outside the built UI", async () => {
    writeFileSync(join(dist, "..", "buddy-secret-test.txt"), "secret");
    try {
      for (const url of ["/../buddy-secret-test.txt", "/%2e%2e/buddy-secret-test.txt", "/assets/../../buddy-secret-test.txt", "/..%2fbuddy-secret-test.txt"]) {
        const res = await t.call(url);
        expect(res.body, url).not.toContain("secret");
      }
    } finally {
      rmSync(join(dist, "..", "buddy-secret-test.txt"), { force: true });
    }
  });
});
