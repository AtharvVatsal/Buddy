export { openDatabase, type BuddyDb, type DatabaseHandle } from "./connection";
export * as schema from "./schema";
export {
  FILE_KINDS,
  files,
  indexRuns,
  projects,
  type FileKind,
  type FileRow,
  type IndexRunRow,
  type NewFileRow,
  type NewIndexRunRow,
  type NewProjectRow,
  type ProjectRow,
} from "./schema";
