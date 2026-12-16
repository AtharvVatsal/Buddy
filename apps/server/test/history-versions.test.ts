import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { changelogVersions, manifestVersion, versionSignals } from "../src/modules/intelligence/versions";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

describe("reading versions", () => {
  it("reads a manifest's own version", () => {
    expect(manifestVersion("package.json", JSON.stringify({ name: "shop", version: "1.2.3", dependencies: { x: "^2.0.0" } }))).toBe("1.2.3");
    expect(manifestVersion("package.json", "{ not json")).toBeNull();
    expect(manifestVersion("package.json", JSON.stringify({ name: "shop" }))).toBeNull();
    expect(manifestVersion("pyproject.toml", '[build-system]\nrequires = ["x>=1.0"]\n\n[project]\nname = "shop"\nversion = "0.4.0"\n')).toBe("0.4.0");
    expect(manifestVersion("pyproject.toml", '[tool.poetry]\nname = "shop"\nversion = "2.0.0b1"\n')).toBe("2.0.0b1");
    expect(manifestVersion("pyproject.toml", '[project]\nname = "shop"\ndynamic = ["version"]\n\n[tool.other]\nversion = "9.9"\n')).toBeNull();
    expect(manifestVersion("Cargo.toml", '[package]\nname = "shop"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1.0" }\n')).toBe("0.1.0");
    expect(manifestVersion("Cargo.toml", '[workspace.package]\nversion = "3.1.0"\n')).toBe("3.1.0");
  });

  it("reads the version headings of a changelog, newest first, without Unreleased", () => {
    const md = ["# Changelog", "", "## [Unreleased]", "- wip", "", "## [1.2.0] - 2026-01-02", "- a", "", "## v1.1.0 (2025-12-01)", "", "### 1.0.0", "", "## Notes 2.0 plans"].join("\n");
    expect(changelogVersions(md)).toEqual(["1.2.0", "1.1.0", "1.0.0"]);
  });
});

describe("version signals in a repository", () => {
  let t: TestApp;
  let dir: string;
  let id: string;
  let service: HistoryIngestService;
  beforeEach(async () => {
    t = await createTestApp();
    dir = join(t.workDir, "repo");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    git(dir, "config", "user.name", "Ada Lovelace");
    git(dir, "config", "user.email", "ada@example.com");
    git(dir, "config", "commit.gpgsign", "false");
    id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
    service = new HistoryIngestService(t.database.db, () => dir);
  });
  afterEach(async () => {
    await service.shutdown();
    await t.close();
  });

  function commit(message: string, files: Record<string, string>, remove: string[] = []): string {
    writeFiles(dir, files);
    for (const f of remove) git(dir, "rm", "-q", "--", f);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", message);
    return git(dir, "rev-parse", "HEAD").trim();
  }
  const pkg = (version: string, extra: object = {}) => JSON.stringify({ name: "shop", version, ...extra }, null, 2);
  async function signals() {
    service.start(id);
    await service.idle();
    const r = await versionSignals(t.database.db, id, dir);
    if (!r.ok) throw new Error(r.detail);
    return r.value;
  }

  it("finds version changes in root manifests, not dependency edits or nested packages", async () => {
    const first = commit("start", { "package.json": pkg("1.0.0") });
    commit("deps", { "package.json": pkg("1.0.0", { dependencies: { x: "^2.0.0" } }) });
    commit("nested", { "packages/ui/package.json": pkg("5.0.0") });
    const bump = commit("release 1.1.0", { "package.json": pkg("1.1.0", { dependencies: { x: "^2.0.0" } }) });
    const py = commit("python too", { "pyproject.toml": '[project]\nname = "shop"\nversion = "0.2.0"\n' });
    commit("broken json", { "package.json": "{ oops" });
    commit("gone", {}, ["package.json"]);

    expect(await signals()).toEqual([
      { sha: first, kind: "manifest", path: "package.json", version: "1.0.0", previous: null },
      { sha: bump, kind: "manifest", path: "package.json", version: "1.1.0", previous: "1.0.0" },
      { sha: py, kind: "manifest", path: "pyproject.toml", version: "0.2.0", previous: null },
    ]);
  });

  it("finds a new version heading in the changelog, and only the newest when a changelog arrives with many", async () => {
    const imported = commit("import changelog", { "CHANGELOG.md": "# Changelog\n\n## 0.3.0\n\n## 0.2.0\n\n## 0.1.0\n" });
    commit("wip notes", { "CHANGELOG.md": "# Changelog\n\n## [Unreleased]\n- wip\n\n## 0.3.0\n\n## 0.2.0\n\n## 0.1.0\n" });
    const release = commit("release", { "CHANGELOG.md": "# Changelog\n\n## [0.4.0] - 2026-02-01\n- wip\n\n## 0.3.0\n\n## 0.2.0\n\n## 0.1.0\n" });
    expect(await signals()).toEqual([
      { sha: imported, kind: "changelog", path: "CHANGELOG.md", version: "0.3.0", previous: null },
      { sha: release, kind: "changelog", path: "CHANGELOG.md", version: "0.4.0", previous: "0.3.0" },
    ]);
  });

  it("finds nothing in a project without manifests or a changelog", async () => {
    commit("one", { "a.ts": "a\n" });
    expect(await signals()).toEqual([]);
  });
});
