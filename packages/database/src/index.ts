export { openDatabase, type BuddyDb, type DatabaseHandle } from "./connection";
export * as schema from "./schema";
export {
  FILE_KINDS,
  MEMORY_CATEGORY_VALUES,
  MEMORY_STATUS_VALUES,
  files,
  indexRuns,
  memories,
  memoryFiles,
  projects,
  type FileKind,
  type FileRow,
  type IndexRunRow,
  type MemoryFileRow,
  type MemoryRow,
  type NewMemoryRow,
  type NewFileRow,
  type NewIndexRunRow,
  type NewProjectRow,
  type ProjectRow,
} from "./schema";
