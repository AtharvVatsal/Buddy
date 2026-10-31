import { open } from "node:fs/promises";
import type { FileKind } from "@buddy/database";
import { classify } from "./classify";

/** Files larger than this are indexed by metadata only (no line count). */
export const MAX_ANALYZE_BYTES = 1024 * 1024;
const SNIFF_BYTES = 8000;

export interface FileAnalysis {
  language: string | null;
  kind: FileKind;
  lines: number | null;
  isTest: boolean;
}

/** Counts lines the way editors do: a trailing partial line counts, a trailing newline doesn't add one. */
export function countLines(buf: Buffer): number {
  if (buf.length === 0) return 0;
  let lines = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) lines++;
  return buf[buf.length - 1] === 0x0a ? lines : lines + 1;
}

function looksBinary(buf: Buffer): boolean {
  const end = Math.min(buf.length, SNIFF_BYTES);
  for (let i = 0; i < end; i++) if (buf[i] === 0) return true;
  return false;
}

/**
 * Derives language, kind and line count for one file. Contents are read only to count lines
 * and detect binary data; nothing from them is kept.
 */
export async function analyzeFile(absPath: string, relPath: string, size: number): Promise<FileAnalysis> {
  const base = classify(relPath);
  if (base.kind === "binary") return { ...base, lines: null };
  if (size === 0) return { ...base, lines: 0 };
  if (size > MAX_ANALYZE_BYTES) return { ...base, lines: null };

  const handle = await open(absPath, "r");
  try {
    const buf = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buf, 0, size, 0);
    const data = bytesRead === size ? buf : buf.subarray(0, bytesRead);
    if (looksBinary(data)) return { language: null, kind: "binary", lines: null, isTest: false };
    return { ...base, lines: countLines(data) };
  } finally {
    await handle.close();
  }
}
