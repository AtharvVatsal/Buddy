import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, api } from "./api";

function mockFetch(impl: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => impl(url, init));
  vi.stubGlobal("fetch", fn);
  return fn;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("api client", () => {
  it("parses a valid response with the shared schema", async () => {
    mockFetch(() => json({ status: "ok", version: "1.2.3", uptimeSeconds: 5, database: "ok" }));
    await expect(api.health()).resolves.toMatchObject({ version: "1.2.3" });
  });

  it("turns a server error body into an ApiClientError with its code and message", async () => {
    mockFetch(() => json({ error: { code: "conflict", message: "Already registered" } }, 409));
    const err = await api.createProject({ path: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ code: "conflict", message: "Already registered", status: 409 });
  });

  it("reports an unreachable service as a network error", async () => {
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(api.health()).rejects.toMatchObject({ code: "network" });
  });

  it("rejects responses that don't match the contract", async () => {
    mockFetch(() => json({ nonsense: true }));
    await expect(api.health()).rejects.toMatchObject({ code: "bad_response" });
  });

  it("handles non-JSON error responses", async () => {
    mockFetch(() => new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(api.listProjects()).rejects.toMatchObject({ code: "bad_response", status: 502 });
  });

  it("accepts 204 No Content for deletes and sends JSON bodies for creates", async () => {
    const fetchMock = mockFetch((_url, init) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : json({ id: "1", name: "n", rootPath: "/p", description: null, pathStatus: "ok", createdAt: "2026-10-31T00:00:00.000Z", updatedAt: "2026-10-31T00:00:00.000Z" }, 201),
    );
    await expect(api.deleteProject("abc/def")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/abc%2Fdef", expect.objectContaining({ method: "DELETE" }));

    await api.createProject({ path: "/p" });
    const [, init] = fetchMock.mock.calls[1]!;
    expect(init?.body).toBe(JSON.stringify({ path: "/p" }));
    expect((init?.headers as Record<string, string>)["content-type"]).toBe("application/json");
  });
});
