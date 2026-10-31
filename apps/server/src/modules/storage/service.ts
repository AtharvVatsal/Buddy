import { existsSync, statSync } from "node:fs";
import { sql } from "drizzle-orm";
import { backupsDir, createBackup, listBackups, type DatabaseHandle } from "@buddy/database";
import type { BackupFile, StorageSummary } from "@buddy/shared";
import { AppError } from "../../lib/errors";

const toFile = (b: { name: string; path: string; createdAt: Date; sizeBytes: number }): BackupFile => ({ name: b.name, path: b.path, createdAt: b.createdAt.toISOString(), sizeBytes: b.sizeBytes });

/** What Buddy keeps on disk, and a safe way to copy it. Restoring is deliberately not done here: it needs Buddy stopped. */
export class StorageService {
  readonly backupsDir: string;

  constructor(
    private readonly database: DatabaseHandle,
    private readonly dataDir: string,
    private readonly dbFile: string,
    private readonly clock: () => number = Date.now,
  ) {
    this.backupsDir = backupsDir(dataDir);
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
    return listBackups(this.dataDir).map(toFile);
  }

  async create(): Promise<BackupFile> {
    try {
      return toFile(await createBackup(this.database, this.dataDir, new Date(this.clock())));
    } catch (err) {
      throw AppError.internal(`The backup could not be made: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }
}
