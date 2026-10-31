/**
 * What Buddy refuses to index. Secret detection is by *name* only: contents of
 * such files are never opened. Being over-cautious costs a missing file in the
 * index; being under-cautious could leak a credential into the database.
 */

const SECRET_DIRS = new Set([".ssh", ".aws", ".gnupg", ".azure", ".kube"]);

/** Names that look like credential templates and are safe to index. */
const SAFE_ENV_SUFFIXES = [".example", ".sample", ".template", ".dist", ".defaults"];

const SECRET_EXACT = new Set([
  ".npmrc", ".pypirc", ".netrc", ".htpasswd", ".dockercfg", ".git-credentials", "kubeconfig",
  "credentials", "credentials.json", "credentials.yml", "credentials.yaml", "credentials.toml",
  "secrets.json", "secrets.yml", "secrets.yaml", "secrets.toml", "secret.json", "secret.yml", "secret.yaml",
  "terraform.tfvars", "token", "token.json",
]);

const SECRET_EXTENSIONS = new Set([".pem", ".key", ".p12", ".pfx", ".keystore", ".jks", ".ppk", ".tfstate", ".secret", ".secrets", ".kdbx"]);

const SSH_KEY_NAME = /^id_(rsa|dsa|ecdsa|ed25519)(\.|$)/;

/** True for paths whose *name* suggests they hold credentials. `relPath` uses forward slashes. */
export function isSecretPath(relPath: string): boolean {
  const segments = relPath.split("/");
  const base = (segments[segments.length - 1] ?? "").toLowerCase();

  for (const dir of segments.slice(0, -1)) {
    if (SECRET_DIRS.has(dir.toLowerCase())) return true;
  }

  if (base === ".env" || base.startsWith(".env.")) {
    return !SAFE_ENV_SUFFIXES.some((suffix) => base.endsWith(suffix));
  }
  if (SECRET_EXACT.has(base)) return true;
  if (/^service[-_]?account.*\.json$/.test(base)) return true;
  if (SSH_KEY_NAME.test(base)) return !base.endsWith(".pub");

  const dot = base.lastIndexOf(".");
  return dot > 0 && SECRET_EXTENSIONS.has(base.slice(dot));
}

/** Folders that are never worth indexing, even if a repository tracks them. */
const ALWAYS_SKIPPED_DIRS = new Set(["node_modules", ".git", ".hg", ".svn"]);

/** Extra build/cache folders skipped only when walking a non-git folder (git already ignores them via .gitignore). */
const WALK_SKIPPED_DIRS = new Set([
  "dist", "build", "out", "target", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", ".parcel-cache",
  "coverage", "__pycache__", ".pytest_cache", ".mypy_cache", ".venv", "venv", ".tox", ".gradle", ".idea", ".vscode",
  "obj", "vendor",
]);

export function isAlwaysSkippedDir(name: string): boolean {
  return ALWAYS_SKIPPED_DIRS.has(name);
}

export function isWalkSkippedDir(name: string): boolean {
  return ALWAYS_SKIPPED_DIRS.has(name) || WALK_SKIPPED_DIRS.has(name);
}

/** True if any directory segment of `relPath` is in the always-skipped set. */
export function isInSkippedDir(relPath: string): boolean {
  const segments = relPath.split("/");
  return segments.slice(0, -1).some((s) => ALWAYS_SKIPPED_DIRS.has(s));
}
