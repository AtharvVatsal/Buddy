import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ModelCheckSchema, ModelSettingsSchema } from "@buddy/shared";
import { keyFileAccess, keyFilePath, readKeyFile, removeKeyFile, writeKeyFile } from "../src/modules/intelligence/model-key";
import { appSettings } from "@buddy/database";
import { createTestApp, TEST_PORT, type TestApp } from "./helpers";

const SECRET = "sk-test-0123456789abcdefSECRET";
let t: TestApp;
afterEach(async () => {
  await t.close();
});

const get = async () => ModelSettingsSchema.parse((await t.call("/api/model-provider")).json());
const put = (payload: unknown) => t.call({ method: "PUT", url: "/api/model-provider", payload: payload as object });

describe("the model provider settings", () => {
  it("start switched off, with nothing chosen", async () => {
    t = await createTestApp();
    expect(await get()).toEqual({ enabled: false, endpoint: null, model: null, timeoutSeconds: 300, contextTokens: 4096, keySet: false, outputMode: null, checkedAt: null });
  });

  it("keep the endpoint and model, and only switch on once both are chosen", async () => {
    t = await createTestApp();
    const early = await put({ enabled: true });
    expect(early.statusCode).toBe(409);
    expect(early.json().error.message).toBe("Choose an endpoint and a model before switching AI reasoning on.");

    expect((await put({ endpoint: "http://127.0.0.1:11434/v1", model: "qwen2.5:1.5b" })).statusCode).toBe(200);
    const on = await put({ enabled: true, timeoutSeconds: 30 });
    expect(on.json()).toEqual({ enabled: true, endpoint: "http://127.0.0.1:11434/v1", model: "qwen2.5:1.5b", timeoutSeconds: 30, contextTokens: 4096, keySet: false, outputMode: null, checkedAt: null });
    // clearing the endpoint while on switches it off rather than leaving it on with nowhere to send
    expect((await put({ endpoint: null })).json()).toMatchObject({ enabled: false, endpoint: null });
  });

  it("refuse endpoints that aren't plain http(s) URLs, or that carry credentials", async () => {
    t = await createTestApp();
    for (const endpoint of ["ftp://example.com/v1", "not a url", "http://user:pass@example.com/v1", "file:///etc/passwd", `https://example.com/${"x".repeat(2100)}`]) {
      expect((await put({ endpoint })).statusCode, endpoint).toBe(400);
    }
    expect((await put({ timeoutSeconds: 1 })).statusCode).toBe(400);
    expect((await put({ unknown: true })).statusCode).toBe(400);
    expect((await put({})).statusCode).toBe(400);
  });
});

describe("an endpoint that is Buddy itself", () => {
  const SELF = `That address is Buddy itself, not a model server. Use the address of the server that runs your model, such as Ollama's http://127.0.0.1:11434/v1.`;

  it("is refused when it is saved, under any name for this computer", async () => {
    t = await createTestApp();
    for (const endpoint of [`http://127.0.0.1:${TEST_PORT}/v1`, `http://localhost:${TEST_PORT}/v1`, `http://[::1]:${TEST_PORT}`, "http://127.0.0.1:5173/v1"]) {
      const res = await put({ endpoint, model: "mistral:latest" });
      expect(res.statusCode, endpoint).toBe(400);
      expect(res.json().error.message).toBe(SELF);
    }
    // the same port on another machine is someone else's server
    expect((await put({ endpoint: `https://models.example.com:${TEST_PORT}/v1`, model: "m" })).statusCode).toBe(200);
  });

  it("is named by the check when it was saved before Buddy refused it, without sending anything", async () => {
    t = await createTestApp();
    const value = JSON.stringify({ enabled: true, endpoint: `http://127.0.0.1:${TEST_PORT}/v1`, model: "mistral:latest" });
    t.database.db.insert(appSettings).values({ key: "model_provider", value, updatedAt: 1 }).run();
    const check = ModelCheckSchema.parse((await t.call({ method: "POST", url: "/api/model-provider/check" })).json());
    expect(check).toMatchObject({ outputMode: null, models: null, problems: [SELF] });
  });
});

describe("the API key", () => {
  it("is written to its own file, reported only as set, and removed on request", async () => {
    t = await createTestApp();
    const res = await put({ apiKey: SECRET });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SECRET);
    expect(res.json().keySet).toBe(true);
    expect((await t.call("/api/model-provider")).body).not.toContain(SECRET);

    const dataDir = join(t.workDir, "data");
    expect(readFileSync(keyFilePath(dataDir), "utf8")).toBe(SECRET);
    expect(await readKeyFile(dataDir)).toBe(SECRET);

    expect((await put({ apiKey: null })).json().keySet).toBe(false);
    expect(existsSync(keyFilePath(dataDir))).toBe(false);
  });

  it("is never in the database file or in a backup", async () => {
    const holder = await createTestApp();
    const dbFile = join(holder.workDir, "buddy.db");
    t = await createTestApp({ dbFile });
    try {
      await put({ endpoint: "https://api.example.com/v1", model: "m", apiKey: SECRET });
      // the database and its write-ahead log
      for (const name of readdirSync(holder.workDir).filter((n) => n.startsWith("buddy.db"))) {
        expect(readFileSync(join(holder.workDir, name)).includes(Buffer.from(SECRET)), name).toBe(false);
      }

      const backup = await t.call({ method: "POST", url: "/api/storage/backups" });
      expect(backup.statusCode).toBe(201);
      // everything under the backups folder: only database copies, none holding the key
      const backups = join(t.workDir, "data", "backups");
      const files = readdirSync(backups, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        expect(f.name).toMatch(/^buddy-.*\.db(-wal|-shm)?$/); // SQLite side files may sit next to a copy
        expect(readFileSync(join(f.parentPath, f.name)).includes(Buffer.from(SECRET)), f.name).toBe(false);
      }
    } finally {
      await t.close();
      t = holder;
    }
  });

  it("can be read by its owner only", async () => {
    t = await createTestApp();
    const dataDir = join(t.workDir, "data");
    await writeKeyFile(dataDir, SECRET);
    const access = await keyFileAccess(dataDir);
    expect(access).toEqual({ ok: true, detail: expect.any(String) });
    if (process.platform === "win32") {
      // one entry, for the current user, and nothing inherited from the folder
      const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
      const acl = execFileSync(join(system32, "icacls.exe"), [keyFilePath(dataDir)], { encoding: "utf8" });
      const entries = acl.split(/\r?\n/).filter((l) => l.includes(":("));
      expect(entries).toHaveLength(1);
      const me = execFileSync(join(system32, "whoami.exe"), { encoding: "utf8" }).trim().toLowerCase();
      expect(entries[0]!.toLowerCase()).toContain(me);
      expect(entries[0]).not.toContain("(I)");
    } else {
      expect(statSync(keyFilePath(dataDir)).mode & 0o777).toBe(0o600);
    }
  });

  it.runIf(process.platform === "win32")("is private even when Windows gives a new file explicit entries of its own", async () => {
    t = await createTestApp();
    const dataDir = join(t.workDir, "data");
    const secrets = join(dataDir, "secrets");
    mkdirSync(secrets, { recursive: true });
    // a folder that passes nothing down: new files then get explicit entries from the process (user, SYSTEM…),
    // as on GitHub's Windows runners
    const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    const sid = /"(S-1-[0-9-]+)"/.exec(execFileSync(join(system32, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" }))![1]!;
    execFileSync(join(system32, "icacls.exe"), [secrets, "/inheritance:r", "/grant:r", `*${sid}:(F)`, "*S-1-5-18:(F)"]);
    await writeKeyFile(dataDir, SECRET);
    expect(await keyFileAccess(dataDir)).toMatchObject({ ok: true });
    expect(await readKeyFile(dataDir)).toBe(SECRET);
  });

  it.skipIf(process.platform === "win32")("is refused when someone else could read it", async () => {
    t = await createTestApp();
    const dataDir = join(t.workDir, "data");
    await writeKeyFile(dataDir, SECRET);
    execFileSync("chmod", ["644", keyFilePath(dataDir)]);
    await expect(readKeyFile(dataDir)).rejects.toThrow("The API key file can be read by other users");
    expect(await keyFileAccess(dataDir)).toMatchObject({ ok: false });
  });

  it("replaces an earlier key whole, and reads as absent when there is none", async () => {
    t = await createTestApp();
    const dataDir = join(t.workDir, "data");
    expect(await readKeyFile(dataDir)).toBeNull();
    await writeKeyFile(dataDir, "first-key-which-is-longer");
    await writeKeyFile(dataDir, "second");
    expect(await readKeyFile(dataDir)).toBe("second");
    await removeKeyFile(dataDir);
    await removeKeyFile(dataDir); // removing twice is fine
    expect(await readKeyFile(dataDir)).toBeNull();
    // no temporary files are left next to it
    expect(readdirSync(join(dataDir, "secrets"))).toEqual([]);
  });

  it("refuses an empty key or one with line breaks", async () => {
    t = await createTestApp();
    for (const apiKey of ["", "   ", "two\nlines"]) expect((await put({ apiKey })).statusCode, JSON.stringify(apiKey)).toBe(400);
    // a refused key isn't repeated back in the error
    const refused = await put({ apiKey: `${SECRET}\nsecond-line`, enabled: "yes" });
    expect(refused.statusCode).toBe(400);
    expect(refused.body).not.toContain(SECRET);
  });
});

describe("checking the endpoint", () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });
  async function fakeEndpoint(): Promise<{ base: string; auth: (string | undefined)[] }> {
    const auth: (string | undefined)[] = [];
    server = createServer((req, res) => {
      auth.push(req.headers.authorization);
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(req.url === "/v1/models" ? { data: [{ id: "tiny" }] } : { choices: [{ message: { content: '{"answer": 4}' } }] }));
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return { base: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1`, auth };
  }

  it("reports what works, remembers the output mode, and forgets it when the model changes", async () => {
    t = await createTestApp();
    expect((await t.call({ method: "POST", url: "/api/model-provider/check" })).statusCode).toBe(409);
    const { base, auth } = await fakeEndpoint();
    await put({ endpoint: base, model: "tiny", apiKey: "local-key" });

    const check = await t.call({ method: "POST", url: "/api/model-provider/check" });
    expect(ModelCheckSchema.parse(check.json())).toEqual({ reachable: true, local: true, models: ["tiny"], modelAvailable: true, outputMode: "json_schema", problems: [] });
    expect(auth.every((a) => a === "Bearer local-key")).toBe(true);
    expect(await get()).toMatchObject({ outputMode: "json_schema", checkedAt: expect.any(String) });

    expect((await put({ model: "other" })).json()).toMatchObject({ outputMode: null, checkedAt: null, keySet: true });
  });

  it("says so when the address answers with a web page instead of as a model server", async () => {
    t = await createTestApp();
    let asked = 0;
    server = createServer((req, res) => {
      asked++;
      req.resume();
      req.on("end", () => {
        // a web app answers every path with its page, as Buddy's own does
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body>app</body></html>");
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    await put({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: "tiny" });
    const check = ModelCheckSchema.parse((await t.call({ method: "POST", url: "/api/model-provider/check" })).json());
    expect(check).toMatchObject({ reachable: true, outputMode: null, models: null });
    expect(check.problems).toEqual([
      "This address answered with a web page, not as a model server. Check the endpoint: a model server's address usually ends in /v1, such as Ollama's http://127.0.0.1:11434/v1.",
    ]);
    expect(asked).toBe(1); // no chat requests to a web page
  });

  it("removes the key when the endpoint moves to another host, unless a new key comes with it", async () => {
    t = await createTestApp();
    await put({ endpoint: "https://one.example.com/v1", model: "m", apiKey: "key-for-one" });
    expect((await put({ endpoint: "https://one.example.com/v2" })).json().keySet).toBe(true); // same host
    expect((await put({ endpoint: "https://two.example.com/v1" })).json().keySet).toBe(false);
    expect((await put({ endpoint: "https://three.example.com/v1", apiKey: "key-for-three" })).json().keySet).toBe(true);
    expect(await readKeyFile(join(t.workDir, "data"))).toBe("key-for-three");
  });
});

