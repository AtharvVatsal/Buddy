import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { desc, eq } from "drizzle-orm";
import { projects, type BuddyDb, type ProjectRow } from "@buddy/database";
import { UpdateProjectInputSchema, type CreateProjectInput, type Project, type UpdateProjectInput } from "@buddy/shared";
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
    description: row.description,
    pathStatus: await pathStatus(row.rootPath),
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/**
 * `path` with its deepest existing folder canonicalised and the part that doesn't exist (yet) appended as written.
 * The appended names don't exist, so they can't be links; the existing part may be spelled differently from the
 * stored project path (a link, or a Windows 8.3 short name), and realpath settles that.
 */
async function canonicalExisting(path: string): Promise<string> {
  const missing: string[] = [];
  let current = path;
  for (;;) {
    try {
      return join(await realpath(current), ...missing.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return path; // nothing along the path exists
      missing.push(basename(current));
      current = parent;
    }
  }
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
      description: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(projects).values(row).run();
    return toProject(row);
  }

  /** Only Buddy's own record changes; the folder is never touched. */
  async update(id: string, input: UpdateProjectInput): Promise<Project> {
    this.getRow(id);
    const { description } = UpdateProjectInputSchema.parse(input);
    this.db.update(projects).set({ description, updatedAt: this.clock() }).where(eq(projects.id, id)).run();
    return this.get(id);
  }

  /** Forgets the project in Buddy. The folder on disk is never touched. */
  remove(id: string): void {
    this.getRow(id);
    this.db.delete(projects).where(eq(projects.id, id)).run();
  }

  /**
   * The registered project whose folder contains `path` (the deepest one if projects are nested), or null.
   * Used to map an agent's working directory to a project. Symlinks are resolved first, so a link cannot
   * be used to claim a folder outside the project.
   */
  async findContaining(path: string): Promise<{ id: string; name: string; rootPath: string } | null> {
    if (!isAbsolute(path) || path.includes("\0")) return null;
    const canonical = await canonicalExisting(resolve(path));
    let best: { id: string; name: string; rootPath: string } | null = null;
    for (const p of this.db.select().from(projects).all()) {
      const rel = relative(p.rootPath, canonical);
      const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
      if (inside && (best === null || p.rootPath.length > best.rootPath.length)) best = { id: p.id, name: p.name, rootPath: p.rootPath };
    }
    return best;
  }

  /** Canonical root for a registered project (used by other modules). */
  /** Every project's id and folder, without the live checks `list()` makes. */
  roots(): { id: string; rootPath: string }[] {
    return this.db.select({ id: projects.id, rootPath: projects.rootPath }).from(projects).all();
  }

  getRootPath(id: string): string {
    return this.getRow(id).rootPath;
  }

  private getRow(id: string): ProjectRow {
    const row = this.db.select().from(projects).where(eq(projects.id, id)).get();
    if (!row) throw AppError.notFound("Project not found");
    return row;
  }
}
