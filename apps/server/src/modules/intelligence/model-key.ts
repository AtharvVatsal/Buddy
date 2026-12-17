import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { AppError } from "../../lib/errors";

const run = promisify(execFile);
const isWindows = process.platform === "win32";
const ACL_TIMEOUT_MS = 10_000;
// Windows' own tools by full path: a shell such as Git Bash puts other programs called `whoami` first on PATH
const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const ICACLS = join(system32, "icacls.exe");
const WHOAMI = join(system32, "whoami.exe");

/**
 * The model provider's API key lives in a file of its own in Buddy's data folder: never in the database (so never in
 * a backup), never sent to the browser. The folder is separate from everything else so nothing that copies or lists
 * the data folder's other files picks it up.
 */
export function keyFilePath(dataDir: string): string {
  return join(dataDir, "secrets", "model-api-key");
}

/**
 * Writes the key so that only the current user can read it: mode 0600 on Linux and macOS; on Windows an access list
 * with a single entry for the current user and nothing inherited from the folder. The file is protected *before*
 * the key goes in, then moved into place, so the key is never readable by others, not even for a moment.
 */
export async function writeKeyFile(dataDir: string, key: string): Promise<void> {
  const target = keyFilePath(dataDir);
  await mkdir(join(dataDir, "secrets"), { recursive: true });
  const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const handle = await open(temp, "wx", 0o600);
    await handle.close();
    await restrictToOwner(temp);
    const verified = await accessOf(temp);
    if (!verified.ok) throw AppError.internal(`The API key file couldn't be made private: ${verified.detail}`);
    const writer = await open(temp, "r+");
    try {
      await writer.writeFile(key, "utf8");
      await writer.sync();
    } finally {
      await writer.close();
    }
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

/** The stored key; null when there is none. Refuses a key file that others can read (Linux, macOS). */
export async function readKeyFile(dataDir: string): Promise<string | null> {
  const path = keyFilePath(dataDir);
  let info;
  try {
    info = await stat(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  // On Windows the access list is set and checked when the key is written; reading it back on every request would
  // mean starting icacls each time.
  if (!isWindows && (info.mode & 0o077) !== 0) {
    throw AppError.forbidden(`The API key file can be read by other users (${path}). Run \`chmod 600\` on it, or set the key again.`);
  }
  return (await readFile(path, "utf8")).trim() || null;
}

export async function removeKeyFile(dataDir: string): Promise<void> {
  await rm(keyFilePath(dataDir), { force: true });
}

export function keyFileExists(dataDir: string): Promise<boolean> {
  return stat(keyFilePath(dataDir)).then(
    () => true,
    () => false,
  );
}

/** Whether the key file is readable by its owner only, with what was found (never the key). */
export async function keyFileAccess(dataDir: string): Promise<{ ok: boolean; detail: string }> {
  return accessOf(keyFilePath(dataDir));
}

async function restrictToOwner(path: string): Promise<void> {
  if (!isWindows) {
    await chmod(path, 0o600);
    return;
  }
  // by SID, so it works whatever language Windows is in
  await run(ICACLS, [path, "/inheritance:r", "/grant:r", `*${await currentUserSid()}:(F)`], { windowsHide: true, timeout: ACL_TIMEOUT_MS });
  // Dropping inheritance only removes inherited entries. When the folder passes nothing down, Windows gives a new
  // file explicit entries of its own (the user, SYSTEM, Administrators…): remove every one that isn't the user's.
  const me = await currentUserName();
  for (const principal of (await aclEntries(path)).map((e) => e.slice(0, e.indexOf(":("))).filter((p) => p.toLowerCase() !== me)) {
    await run(ICACLS, [path, "/remove", principal.startsWith("S-1-") ? `*${principal}` : principal], { windowsHide: true, timeout: ACL_TIMEOUT_MS });
  }
}

/** The file's access entries as icacls prints them, e.g. "DOMAIN\\user:(F)"; "(I)" marks an inherited one. */
async function aclEntries(path: string): Promise<string[]> {
  const { stdout } = await run(ICACLS, [path], { windowsHide: true, timeout: ACL_TIMEOUT_MS });
  // the first line also carries the file's path
  return stdout
    .split(/\r?\n/)
    .map((l) => (l.startsWith(path) ? l.slice(path.length) : l).trim())
    .filter((l) => /:\(/.test(l));
}

async function currentUserName(): Promise<string> {
  return (await run(WHOAMI, [], { windowsHide: true, timeout: ACL_TIMEOUT_MS })).stdout.trim().toLowerCase();
}

async function accessOf(path: string): Promise<{ ok: boolean; detail: string }> {
  if (!isWindows) {
    const mode = (await stat(path)).mode & 0o777;
    return { ok: (mode & 0o077) === 0, detail: `mode ${mode.toString(8).padStart(4, "0")}` };
  }
  const entries = await aclEntries(path);
  const me = await currentUserName();
  const ok = entries.length === 1 && entries[0]!.toLowerCase().startsWith(`${me}:`) && !entries[0]!.includes("(I)");
  return { ok, detail: entries.length === 0 ? "no access entries" : `${entries.length} access ${entries.length === 1 ? "entry" : "entries"}${ok ? ", the current user's only" : ""}` };
}

let sid: Promise<string> | null = null;
function currentUserSid(): Promise<string> {
  sid ??= run(WHOAMI, ["/user", "/fo", "csv", "/nh"], { windowsHide: true, timeout: ACL_TIMEOUT_MS }).then(({ stdout }) => {
    const found = /"(S-1-[0-9-]+)"/.exec(stdout)?.[1];
    if (!found) throw AppError.internal("Couldn't find the current Windows user's SID.");
    return found;
  });
  sid.catch(() => {
    sid = null; // try again next time rather than remembering a failure
  });
  return sid;
}
