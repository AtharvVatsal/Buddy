import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataControlsSchema, type DataControls } from "@buddy/shared";
import { gateEvidence, matchesExclusion, outboundPolicy, type EvidenceItem } from "../src/modules/intelligence/outbound";
import { redact } from "../src/modules/intelligence/redaction";
import { createTestApp, git, type TestApp } from "./helpers";

describe("redaction", () => {
  it("replaces tokens and keys, and counts them", () => {
    const samples = [
      "AKIAIOSFODNN7EXAMPLE",
      "ghp_" + "a".repeat(36),
      "github_pat_" + "B".repeat(30),
      "sk-proj-" + "c".repeat(40),
      "sk-ant-api03-" + "d".repeat(40),
      "xoxb-1234567890-abcdefghij",
      "AIza" + "e".repeat(35),
      "sk_live_" + "f".repeat(24),
      "npm_" + "g".repeat(36),
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    ];
    for (const secret of samples) {
      const out = redact(`before ${secret} after`);
      expect(out.text, secret).toBe("before [redacted] after");
      expect(out.count, secret).toBe(1);
    }
    expect(redact("-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----").text).toBe("[redacted]");
    expect(redact('password = "hunter2hunter2" and API_KEY: abcdef123456').text).toBe('password = "[redacted]" and API_KEY: [redacted]');
    expect(redact("clone https://ada:s3cret@git.example.com/repo.git").text).toBe("clone https://[redacted]@git.example.com/repo.git");
  });

  it("leaves ordinary text, commit ids and short look-alikes alone", () => {
    for (const text of [
      "fix: rotate the token cache every hour",
      "Merge 0123456789abcdef0123456789abcdef01234567 into main",
      "the sk- prefix marks keys; see docs",
      "password reset flow",
      "eyJ is how a JWT starts",
      "visit https://git.example.com/repo.git",
    ]) {
      expect(redact(text), text).toEqual({ text, count: 0 });
    }
  });
});

describe("path exclusions", () => {
  it("match folders, file names anywhere and globs", () => {
    expect(matchesExclusion("internal/payroll/rates.ts", ["internal/"])).toBe(true);
    expect(matchesExclusion("internalize.ts", ["internal/"])).toBe(false);
    expect(matchesExclusion("src/deep/customers.csv", ["*.csv"])).toBe(true);
    expect(matchesExclusion("src/a/b/schema.sql", ["src/**/*.sql"])).toBe(true);
    expect(matchesExclusion("src/schema.sql", ["src/*/x.sql"])).toBe(false);
    expect(matchesExclusion("docs/contracts/acme.md", ["contracts"])).toBe(true); // a bare name matches a segment
    expect(matchesExclusion("docs/readme.md", [])).toBe(false);
  });
});

const ALL_OFF = { commitMessages: false, filePaths: false, docText: false, noteText: false, codeExcerpts: false };
const ALL_ON = { commitMessages: true, filePaths: true, docText: true, noteText: true, codeExcerpts: true };
const controls = (over: Partial<DataControls> = {}): DataControls => ({ cloudAllowed: false, local: ALL_ON, cloud: ALL_OFF, excludedPaths: [], ...over });

const ITEMS: EvidenceItem[] = [
  {
    id: "E1",
    ref: { type: "commit", sha: "a".repeat(40) },
    heading: "commit aaaaaaa · 2026-11-01",
    fields: [
      { category: "commitMessages", label: "message", text: "feat: add billing\n\ntoken: ghp_" + "x".repeat(36) },
      { category: "filePaths", label: "files", paths: ["src/billing.ts", ".env", "internal/rates.ts"] },
    ],
  },
  { id: "E2", ref: { type: "doc", path: "docs/adr/0001.md", blobSha: "b".repeat(40) }, heading: "doc", subjectPath: "docs/adr/0001.md", fields: [{ category: "filePaths", label: "path", paths: ["docs/adr/0001.md"] }, { category: "docText", label: "text", text: "# Use Postgres" }] },
  { id: "E3", ref: { type: "note", memoryId: "n1" }, heading: "note", fields: [{ category: "noteText", label: "note", text: "Billing owns rates." }] },
  { id: "E4", ref: { type: "file", path: "config/secrets.yml" }, heading: "file", subjectPath: "config/secrets.yml", fields: [{ category: "codeExcerpts", label: "excerpt", text: "x: 1" }] },
];

describe("what leaves the machine", () => {
  it("to a local endpoint: everything allowed, minus secret files, excluded paths and redacted tokens", () => {
    const out = gateEvidence(ITEMS, outboundPolicy(controls({ excludedPaths: ["internal/"] }), true));
    expect(out.items.map((i) => i.id)).toEqual(["E1", "E2", "E3"]);
    expect(out.items[0]!.fields).toEqual([
      { category: "commitMessages", label: "message", text: "feat: add billing\n\ntoken: [redacted]" },
      { category: "filePaths", label: "files", paths: ["src/billing.ts"] },
    ]);
    expect(out).toMatchObject({ redactions: 1, excludedPaths: 3, withheld: [] }); // .env, internal/rates.ts, the secrets file
  });

  it("to a cloud endpoint: nothing until the project allows it, then only the categories switched on", () => {
    expect(() => outboundPolicy(controls(), false)).toThrow("This project doesn't allow sending anything to a cloud endpoint.");
    expect(() => outboundPolicy(controls({ cloudAllowed: true }), false)).toThrow("Every kind of project text is switched off for cloud endpoints");

    const out = gateEvidence(ITEMS, outboundPolicy(controls({ cloudAllowed: true, cloud: { ...ALL_OFF, commitMessages: true } }), false));
    expect(out.items.map((i) => [i.id, i.fields.map((f) => f.category)])).toEqual([["E1", ["commitMessages"]]]);
    expect(out.withheld).toEqual([
      { category: "filePaths", fields: 2 },
      { category: "docText", fields: 1 },
      { category: "noteText", fields: 1 },
    ]);
    // the secret file's item goes first, before its category is even looked at
    expect(out.excludedPaths).toBe(1);
  });

  it("never lets a secret file through, even when everything is switched on locally", () => {
    const out = gateEvidence([{ id: "E9", ref: { type: "file", path: ".env.production" }, heading: "file", subjectPath: ".env.production", fields: [{ category: "codeExcerpts", label: "excerpt", text: "DB=1" }] }], outboundPolicy(controls(), true));
    expect(out.items).toEqual([]);
  });
});

describe("the data controls API", () => {
  let t: TestApp;
  afterEach(async () => {
    await t.close();
  });
  async function project(): Promise<string> {
    t = await createTestApp();
    const dir = join(t.workDir, "repo");
    mkdirSync(dir);
    git(dir, "init", "-q");
    return (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  }

  it("starts with local on, cloud off and not allowed, and keeps changes", async () => {
    const id = await project();
    const url = `/api/projects/${id}/intelligence/data-controls`;
    expect(DataControlsSchema.parse((await t.call(url)).json())).toEqual(controls());
    const changed = await t.call({ method: "PUT", url, payload: { cloudAllowed: true, cloud: { commitMessages: true }, excludedPaths: ["internal/", "*.csv"] } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toEqual(controls({ cloudAllowed: true, cloud: { ...ALL_OFF, commitMessages: true }, excludedPaths: ["internal/", "*.csv"] }));
    expect((await t.call(url)).json()).toEqual(changed.json());
    // switching collection on and off keeps them
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: true } });
    await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: false } });
    expect((await t.call(url)).json()).toEqual(changed.json());
  });

  it("refuses unknown fields, bad patterns and unknown projects", async () => {
    const id = await project();
    const url = `/api/projects/${id}/intelligence/data-controls`;
    for (const payload of [{}, { cloud: { emails: true } }, { excludedPaths: ["../x"] }, { excludedPaths: ["/abs"] }, { excludedPaths: [""] }, { other: 1 }]) {
      expect((await t.call({ method: "PUT", url, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await t.call(`/api/projects/nope/intelligence/data-controls`)).statusCode).toBe(404);
  });
});
