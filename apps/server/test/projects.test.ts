import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, parse } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitSummarySchema, HealthSchema, ProjectSchema } from "@buddy/shared";
import { createGitRepo, createTestApp, git, type TestApp } from "./helpers";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

const post = (path: unknown, name?: string) =>
  t.call({ method: "POST", url: "/api/projects", payload: { path, ...(name ? { name } : {}) } });

describe("GET /api/health", () => {
  it("reports status and database health", async () => {
    const res = await t.call("/api/health");
    expect(res.statusCode).toBe(200);
    expect(HealthSchema.parse(res.json()).database).toBe("ok");
  });
});

describe("project registry", () => {
  it("starts empty", async () => {
    expect((await t.call("/api/projects")).json()).toEqual([]);
  });

  it("registers a folder, defaulting the name to the folder name", async () => {
    const repo = createGitRepo(t.workDir, "my-app");
    const res = await post(repo);
    expect(res.statusCode).toBe(201);
    const project = ProjectSchema.parse(res.json());
    expect(project).toMatchObject({ name: "my-app", rootPath: repo, pathStatus: "ok" });

    expect((await t.call("/api/projects")).json()).toHaveLength(1);
    expect((await t.call(`/api/projects/${project.id}`)).json().id).toBe(project.id);
  });

  it("accepts a custom name, surrounding quotes and whitespace", async () => {
    const repo = createGitRepo(t.workDir, "quoted");
    const res = await post(`  "${repo}"  `, "  Custom  ");
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: "Custom", rootPath: repo });
  });

  it("registers non-git folders too", async () => {
    const dir = join(t.workDir, "plain");
    mkdirSync(dir);
    expect((await post(dir)).statusCode).toBe(201);
  });

  it("rejects duplicates, including via a different spelling of the same path", async () => {
    const repo = createGitRepo(t.workDir, "dup");
    expect((await post(repo)).statusCode).toBe(201);

    const trailing = await post(repo + (process.platform === "win32" ? "\\" : "/"));
    expect(trailing.statusCode).toBe(409);
    expect(trailing.json().error.code).toBe("conflict");

    expect((await post(join(repo, "..", basename(repo)))).statusCode).toBe(409);
  });

  it("rejects relative, missing and empty paths", async () => {
    for (const path of ["some/relative/path", join(t.workDir, "does-not-exist"), "   "]) {
      const res = await post(path);
      expect(res.statusCode, path).toBe(400);
      expect(["invalid_path", "validation_error"]).toContain(res.json().error.code);
    }
  });

  it("rejects a file path and a filesystem root", async () => {
    const file = join(t.workDir, "a-file.txt");
    writeFileSync(file, "x");
    const asFile = await post(file);
    expect(asFile.statusCode).toBe(400);
    expect(asFile.json().error.message).toMatch(/file/i);

    const asRoot = await post(parse(t.workDir).root);
    expect(asRoot.statusCode).toBe(400);
    expect(asRoot.json().error.message).toMatch(/root/i);
  });

  it("rejects bad payloads with validation errors, not 500s", async () => {
    expect((await t.call({ method: "POST", url: "/api/projects", payload: {} })).statusCode).toBe(400);
    expect((await t.call({ method: "POST", url: "/api/projects", payload: { path: 42 } })).statusCode).toBe(400);
    const badJson = await t.call({
      method: "POST",
      url: "/api/projects",
      headers: { "content-type": "application/json" },
      payload: "{nope",
    });
    expect(badJson.statusCode).toBe(400);
    expect(badJson.json().error.code).toBe("validation_error");
    expect((await post(t.workDir, "x".repeat(101))).statusCode).toBe(400);
  });

  it("returns 404 for unknown ids and unknown routes", async () => {
    expect((await t.call("/api/projects/nope")).statusCode).toBe(404);
    expect((await t.call("/api/projects/nope/git")).statusCode).toBe(404);
    expect((await t.call({ method: "DELETE", url: "/api/projects/nope" })).statusCode).toBe(404);
    const unknown = await t.call("/api/nothing-here");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe("not_found");
  });

  it("unregisters a project without touching the folder", async () => {
    const repo = createGitRepo(t.workDir, "keep-me");
    const { id } = (await post(repo)).json();
    expect((await t.call({ method: "DELETE", url: `/api/projects/${id}` })).statusCode).toBe(204);
    expect((await t.call("/api/projects")).json()).toEqual([]);
    expect(git(repo, "rev-list", "--count", "HEAD").trim()).toBe("2");
  });

  it("flags a project whose folder has disappeared", async () => {
    const dir = join(t.workDir, "vanishing");
    mkdirSync(dir);
    const { id } = (await post(dir)).json();
    rmSync(dir, { recursive: true });
    expect((await t.call(`/api/projects/${id}`)).json().pathStatus).toBe("missing");
    expect((await t.call(`/api/projects/${id}/git`)).json()).toEqual({ state: "path_missing" });
  });
});

describe("GET /api/projects/:id/git", () => {
  it("summarises branch, head, recent commits and a clean tree", async () => {
    const repo = createGitRepo(t.workDir, "clean", 3);
    const { id } = (await post(repo)).json();
    const summary = GitSummarySchema.parse((await t.call(`/api/projects/${id}/git`)).json());
    expect(summary.state).toBe("ok");
    if (summary.state !== "ok") return;
    expect(summary.branch).toBe("main");
    expect(summary.detached).toBe(false);
    expect(summary.head?.subject).toBe("commit number 3");
    expect(summary.recentCommits.map((c) => c.subject)).toEqual(["commit number 3", "commit number 2", "commit number 1"]);
    expect(summary.changes).toEqual({ staged: 0, unstaged: 0, untracked: 0, conflicted: 0 });
  });

  it("counts staged, unstaged and untracked changes", async () => {
    const repo = createGitRepo(t.workDir, "dirty", 1);
    writeFileSync(join(repo, "file1.txt"), "changed\n");
    writeFileSync(join(repo, "staged.txt"), "new\n");
    git(repo, "add", "staged.txt");
    writeFileSync(join(repo, "untracked.txt"), "u\n");
    const { id } = (await post(repo)).json();
    const summary = (await t.call(`/api/projects/${id}/git`)).json();
    expect(summary.changes).toEqual({ staged: 1, unstaged: 1, untracked: 1, conflicted: 0 });
  });

  it("handles a repository with no commits", async () => {
    const dir = join(t.workDir, "fresh");
    mkdirSync(dir);
    git(dir, "init", "-b", "trunk");
    const { id } = (await post(dir)).json();
    const summary = (await t.call(`/api/projects/${id}/git`)).json();
    expect(summary).toMatchObject({ state: "ok", branch: "trunk", head: null, recentCommits: [] });
  });

  it("handles detached HEAD", async () => {
    const repo = createGitRepo(t.workDir, "detached", 2);
    git(repo, "checkout", "--detach", "HEAD~1");
    const { id } = (await post(repo)).json();
    const summary = (await t.call(`/api/projects/${id}/git`)).json();
    expect(summary).toMatchObject({ state: "ok", branch: null, detached: true });
    expect(summary.head.subject).toBe("commit number 1");
  });

  it("reports not_a_repo for a plain folder", async () => {
    const dir = join(t.workDir, "not-git");
    mkdirSync(dir);
    const { id } = (await post(dir)).json();
    expect((await t.call(`/api/projects/${id}/git`)).json()).toEqual({ state: "not_a_repo" });
  });

  it("never modifies the repository it reads", async () => {
    const repo = createGitRepo(t.workDir, "readonly", 1);
    writeFileSync(join(repo, "untracked.txt"), "u\n");
    const snapshot = () => git(repo, "status", "--porcelain=v2", "-z") + git(repo, "rev-parse", "HEAD");
    const before = snapshot();
    const { id } = (await post(repo)).json();
    await t.call(`/api/projects/${id}/git`);
    await t.call(`/api/projects/${id}/git`);
    expect(snapshot()).toBe(before);
  });
});
