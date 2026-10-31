import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

describe("local request guard", () => {
  it("allows loopback hosts on the server port and trusted dev port", async () => {
    for (const host of ["127.0.0.1:47321", "localhost:47321", "[::1]:47321", "127.0.0.1:5173"]) {
      expect((await t.app.inject({ url: "/api/health", headers: { host } })).statusCode, host).toBe(200);
    }
  });

  it("rejects non-loopback Host headers (DNS rebinding)", async () => {
    for (const host of ["evil.example.com", "evil.example.com:47321", "127.0.0.1.evil.com:47321", "127.0.0.1:9999", "127.0.0.1"]) {
      const res = await t.app.inject({ url: "/api/health", headers: { host } });
      expect(res.statusCode, host).toBe(403);
      expect(res.json().error.code).toBe("forbidden");
    }
  });

  it("rejects foreign browser origins but allows Buddy's own and origin-less clients", async () => {
    const withOrigin = (origin: string) => t.call({ url: "/api/health", headers: { origin } });
    expect((await withOrigin("https://evil.example.com")).statusCode).toBe(403);
    expect((await withOrigin("http://localhost:8080")).statusCode).toBe(403);
    expect((await withOrigin("null")).statusCode).toBe(403);
    expect((await withOrigin("http://localhost:5173")).statusCode).toBe(200);
    expect((await withOrigin("http://127.0.0.1:47321")).statusCode).toBe(200);
    expect((await t.call("/api/health")).statusCode).toBe(200);
  });

  it("blocks cross-origin writes before they reach a handler", async () => {
    const res = await t.call({
      method: "POST",
      url: "/api/projects",
      headers: { origin: "https://evil.example.com", "content-type": "application/json" },
      payload: { path: t.workDir },
    });
    expect(res.statusCode).toBe(403);
    expect((await t.call("/api/projects")).json()).toEqual([]);
  });
});
