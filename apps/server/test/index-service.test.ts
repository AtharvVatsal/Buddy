import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { indexRuns, openDatabase, projects, type DatabaseHandle } from "@buddy/database";
import { IndexService } from "../src/modules/indexing/service";
import { createGitRepo, writeFiles } from "./helpers";

let db: DatabaseHandle;
let workDir: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  workDir = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-index-")));
});
afterEach(() => {
  db.close();
  rmSync(workDir, { recursive: true, force: true });
});

function addProject(id: string, root: string) {
  db.db.insert(projects).values({ id, name: id, rootPath: root, createdAt: 1, updatedAt: 1 }).run();
}

describe("IndexService", () => {
  it("marks runs that were in progress when Buddy stopped as failed", () => {
    addProject("p", workDir);
    db.db.insert(indexRuns).values({ id: "r1", projectId: "p", status: "running", trigger: "auto", phase: "scanning", startedAt: 5 }).run();

    const service = new IndexService(db.db, () => workDir);
    service.recoverInterrupted();

    const run = service.latest("p")!;
    expect(run.status).toBe("failed");
    expect(run.phase).toBeNull();
    expect(run.finishedAt).not.toBeNull();
    expect(run.error).toMatch(/interrupted/i);
  });

  it("stops at the file limit and says so", async () => {
    const repo = createGitRepo(workDir, "many", 5); // 5 tracked files
    addProject("p", repo);
    const service = new IndexService(db.db, () => repo, { maxFiles: 3 });
    service.start("p", "manual");
    await service.idle();

    expect(service.latest("p")).toMatchObject({ status: "completed", filesTotal: 3, truncated: true });
    expect(service.summary("p").fileCount).toBe(3);
  });

  it("applies the same limit when walking a plain folder", async () => {
    const dir = join(workDir, "walked");
    writeFiles(dir, Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}.txt`, "x"])));
    addProject("p", dir);
    const service = new IndexService(db.db, () => dir, { maxFiles: 4 });
    service.start("p", "manual");
    await service.idle();
    expect(service.latest("p")).toMatchObject({ filesTotal: 4, truncated: true });
  });

  it("keeps only the most recent runs per project", async () => {
    const dir = join(workDir, "history");
    writeFiles(dir, { "a.txt": "x" });
    addProject("p", dir);
    let n = 0;
    const service = new IndexService(db.db, () => dir, { newId: () => `run-${String(++n).padStart(3, "0")}`, clock: () => 1000 + n });
    for (let i = 0; i < 14; i++) {
      service.start("p", "manual");
      await service.idle();
    }
    const kept = db.db.select().from(indexRuns).all();
    expect(kept.length).toBeLessThanOrEqual(10);
    expect(service.latest("p")?.id).toBe("run-014");
  });

  it("shutdown aborts a run without throwing or leaving partial failure records", async () => {
    const repo = createGitRepo(workDir, "shutdown", 1);
    writeFiles(repo, Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`f${i}.ts`, "x\n"])));
    addProject("p", repo);
    const service = new IndexService(db.db, () => repo);
    service.start("p", "manual");
    await service.shutdown();
    expect(["running", "completed"]).toContain(service.latest("p")!.status);
    // A restart cleans up whatever shutdown interrupted.
    service.recoverInterrupted();
    expect(["failed", "completed"]).toContain(service.latest("p")!.status);
  });

  it("reports an empty summary before any run", () => {
    addProject("p", workDir);
    const service = new IndexService(db.db, () => workDir);
    expect(service.summary("p")).toEqual({
      indexedAt: null, fileCount: 0, totalBytes: 0, totalLines: 0, testFileCount: 0, languages: [], topFolders: [], notableFiles: [],
    });
    expect(service.latest("p")).toBeNull();
  });
});
