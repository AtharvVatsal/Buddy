import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { desc, eq } from "drizzle-orm";
import { projects, type BuddyDb, type ProjectRow } from "@buddy/database";
import type { CreateProjectInput, Project } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { resolveProjectRoot } from "./resolve-root";

async function pathStatus(rootPath: string): Promise<Project["pathStatus"]> {
  try {
    return (await stat(rootPath)).isDirectory() ? "ok" : "missing";
  } catch {
    return "missing";
  }
}

async function toProject(row: ProjectRow): Promise<Project> {
  return {
    id: row.id,
    name: row.name,
    rootPath: row.rootPath,
    pathStatus: await pathStatus(row.rootPath),
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export class ProjectService {
  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {}

  async list(): Promise<Project[]> {
    const rows = this.db.select().from(projects).orderBy(desc(projects.createdAt)).all();
    return Promise.all(rows.map(toProject));
  }

  async get(id: string): Promise<Project> {
    return toProject(this.getRow(id));
  }

  /** Registers a folder. Never writes anything inside the folder itself. */
  async create(input: CreateProjectInput): Promise<Project> {
    const rootPath = await resolveProjectRoot(input.path);

    const existing = this.db.select().from(projects).where(eq(projects.rootPath, rootPath)).get();
    if (existing) throw AppError.conflict(`This folder is already registered as "${existing.name}"`);

    const now = this.clock();
    const row: ProjectRow = {
      id: this.newId(),
      name: input.name ?? (basename(rootPath) || rootPath),
      rootPath,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(projects).values(row).run();
    return toProject(row);
  }

  /** Forgets the project in Buddy. The folder on disk is never touched. */
  remove(id: string): void {
    this.getRow(id);
    this.db.delete(projects).where(eq(projects.id, id)).run();
  }

  /** Canonical root for a registered project (used by other modules). */
  getRootPath(id: string): string {
    return this.getRow(id).rootPath;
  }

  private getRow(id: string): ProjectRow {
    const row = this.db.select().from(projects).where(eq(projects.id, id)).get();
    if (!row) throw AppError.notFound("Project not found");
    return row;
  }
}
