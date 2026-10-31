import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { inspectDatabaseFile, type DatabaseHandle } from "@buddy/database";
import type { BackupFile, StorageSummary } from "@buddy/shared";
import { AppError } from "../../lib/errors";

const BACKUPS_KEPT = 10;
const NAME = /^buddy-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}(?:-\d+)?\.db$/;

/** What Buddy keeps on disk, and a safe way to copy it. Restoring is deliberately not done here: it needs Buddy stopped. */
export class StorageService {
  readonly backupsDir: string;

  constructor(
    private readonly database: DatabaseHandle,
    private readonly dataDir: string,
    private readonly dbFile: string,
    private readonly clock: () => number = Date.now,
  ) {
    this.backupsDir = join(dataDir, "backups", "data");
  }

  summary(): StorageSummary {
    const db = this.database.db;
    const n = (table: string) => db.get<{ n: number }>(sql.raw(`select count(*) as n from ${table}`))?.n ?? 0;
    const size = (f: string) => (existsSync(f) ? statSync(f).size : 0);
    return {
      dataDir: this.dataDir,
      databaseFile: this.dbFile,
      databaseBytes: size(this.dbFile) + size(`${this.dbFile}-wal`),
      counts: { projects: n("projects"), memories: n("memories"), sessions: n("sessions"), sessionEvents: n("session_events"), indexedFiles: n("files"), symbols: n("file_symbols") },
      backups: this.list(),
      backupsDir: this.backupsDir,
    };
  }

  list(): BackupFile[] {
    if (!existsSync(this.backupsDir)) return [];
    return readdirSync(this.backupsDir)
      .filter((f) => NAME.test(f))
      .map((name) => {
        const st = statSync(join(this.backupsDir, name));
        return { name, path: join(this.backupsDir, name), createdAt: new Date(st.mtimeMs).toISOString(), sizeBytes: st.size };
      })
      .sort((a, b) => (a.name < b.name ? 1 : -1)); // names sort by time, newest first
  }

  /** Writes a consistent copy of the database, checks it, and keeps only the newest few. */
  async create(): Promise<BackupFile> {
    mkdirSync(this.backupsDir, { recursive: true });
    // milliseconds in the name keep file names sortable by time even for backups made in the same second
    const stamp = new Date(this.clock()).toISOString().slice(0, 23).replace(/[:.]/g, "-");
    let name = `buddy-${stamp}.db`;
    for (let i = 2; existsSync(join(this.backupsDir, name)); i++) name = `buddy-${stamp}-${i}.db`;
    const path = join(this.backupsDir, name);

    try {
      await this.database.backupTo(path);
      const check = inspectDatabaseFile(path);
      if (!check.ok) throw new Error(check.problem ?? "The copy failed its check.");
    } catch (err) {
      rmSync(path, { force: true });
      throw AppError.internal(`The backup could not be made: ${err instanceof Error ? err.message : "unknown error"}`);
    }
    for (const old of this.list().slice(BACKUPS_KEPT)) rmSync(old.path, { force: true });
    const st = statSync(path);
    return { name, path, createdAt: new Date(st.mtimeMs).toISOString(), sizeBytes: st.size };
  }
}
