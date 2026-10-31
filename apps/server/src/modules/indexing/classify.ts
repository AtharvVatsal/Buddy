import type { FileKind } from "@buddy/database";

export interface Classification {
  language: string | null;
  kind: FileKind;
  isTest: boolean;
}

interface LanguageInfo {
  name: string;
  kind: Exclude<FileKind, "binary" | "other">;
}

const L = (name: string, kind: LanguageInfo["kind"]): LanguageInfo => ({ name, kind });

/** Extension (lower-case, with dot) → language. Deliberately small; extend when a real project needs it. */
const BY_EXTENSION: Record<string, LanguageInfo> = {
  ".ts": L("TypeScript", "code"),
  ".tsx": L("TypeScript", "code"),
  ".mts": L("TypeScript", "code"),
  ".cts": L("TypeScript", "code"),
  ".js": L("JavaScript", "code"),
  ".jsx": L("JavaScript", "code"),
  ".mjs": L("JavaScript", "code"),
  ".cjs": L("JavaScript", "code"),
  ".py": L("Python", "code"),
  ".pyi": L("Python", "code"),
  ".go": L("Go", "code"),
  ".rs": L("Rust", "code"),
  ".java": L("Java", "code"),
  ".kt": L("Kotlin", "code"),
  ".kts": L("Kotlin", "code"),
  ".cs": L("C#", "code"),
  ".c": L("C", "code"),
  ".h": L("C", "code"),
  ".cc": L("C++", "code"),
  ".cpp": L("C++", "code"),
  ".cxx": L("C++", "code"),
  ".hpp": L("C++", "code"),
  ".rb": L("Ruby", "code"),
  ".php": L("PHP", "code"),
  ".swift": L("Swift", "code"),
  ".scala": L("Scala", "code"),
  ".dart": L("Dart", "code"),
  ".lua": L("Lua", "code"),
  ".r": L("R", "code"),
  ".sh": L("Shell", "code"),
  ".bash": L("Shell", "code"),
  ".zsh": L("Shell", "code"),
  ".ps1": L("PowerShell", "code"),
  ".bat": L("Batch", "code"),
  ".cmd": L("Batch", "code"),
  ".sql": L("SQL", "code"),
  ".vue": L("Vue", "code"),
  ".svelte": L("Svelte", "code"),
  ".html": L("HTML", "markup"),
  ".htm": L("HTML", "markup"),
  ".css": L("CSS", "markup"),
  ".scss": L("SCSS", "markup"),
  ".sass": L("SCSS", "markup"),
  ".less": L("Less", "markup"),
  ".xml": L("XML", "markup"),
  ".svg": L("SVG", "markup"),
  ".json": L("JSON", "data"),
  ".jsonc": L("JSON", "data"),
  ".csv": L("CSV", "data"),
  ".yaml": L("YAML", "config"),
  ".yml": L("YAML", "config"),
  ".toml": L("TOML", "config"),
  ".ini": L("INI", "config"),
  ".md": L("Markdown", "docs"),
  ".mdx": L("Markdown", "docs"),
  ".rst": L("reStructuredText", "docs"),
  ".txt": L("Text", "docs"),
};

/** Whole-filename matches (lower-case). */
const BY_FILENAME: Record<string, LanguageInfo> = {
  dockerfile: L("Dockerfile", "config"),
  makefile: L("Makefile", "config"),
  "go.mod": L("Go module", "config"),
  "go.sum": L("Go module", "config"),
  gemfile: L("Ruby", "code"),
  rakefile: L("Ruby", "code"),
};

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".icns", ".tiff", ".avif",
  ".pdf", ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".tar",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".mp4", ".mov", ".avi", ".mkv", ".wav", ".flac", ".ogg", ".webm",
  ".exe", ".dll", ".so", ".dylib", ".a", ".lib", ".o", ".obj", ".class", ".jar", ".war", ".pyc", ".wasm",
  ".db", ".sqlite", ".sqlite3", ".bin", ".dat", ".iso", ".dmg", ".psd", ".ai", ".sketch", ".fig",
]);

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs|e2e)\//i;
const TEST_FILE = /(\.(test|spec)\.[a-z0-9]+$)|(_test\.(go|py|rb|rs)$)|((^|\/)test_[^/]+\.py$)|(Tests?\.(cs|java|kt)$)/i;

export function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export function isBinaryExtension(path: string): boolean {
  return BINARY_EXTENSIONS.has(extensionOf(path));
}

/** Classifies by path only (no file contents). */
export function classify(path: string): Classification {
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const isTest = TEST_PATH.test(path) || TEST_FILE.test(path);

  if (isBinaryExtension(path)) return { language: null, kind: "binary", isTest: false };

  const info = BY_FILENAME[base] ?? BY_EXTENSION[extensionOf(path)];
  if (info) return { language: info.name, kind: info.kind, isTest };
  return { language: null, kind: "other", isTest };
}

/** Files at the repository root (plus CI workflows) that tell a human what kind of project this is. */
export function notableLabel(path: string): string | null {
  const lower = path.toLowerCase();
  if (lower.startsWith(".github/workflows/") && /\.ya?ml$/.test(lower)) return "CI workflow";
  if (path.includes("/")) return null;
  if (/^readme(\.|$)/.test(lower)) return "Readme";
  if (/^(license|licence|copying)(\.|$)/.test(lower)) return "License";
  if (/^(contributing|changelog|security)(\.|$)/.test(lower)) return "Project docs";
  if (/^claude\.md$|^agents\.md$/.test(lower)) return "Agent instructions";
  if (lower === "package.json") return "Node.js manifest";
  if (lower === "pnpm-workspace.yaml") return "pnpm workspace";
  if (lower === "tsconfig.json" || /^tsconfig\..+\.json$/.test(lower)) return "TypeScript config";
  if (lower === "pyproject.toml" || lower === "requirements.txt" || lower === "setup.py" || lower === "pipfile") return "Python manifest";
  if (lower === "go.mod") return "Go manifest";
  if (lower === "cargo.toml") return "Rust manifest";
  if (lower === "pom.xml" || /^build\.gradle(\.kts)?$/.test(lower)) return "JVM build file";
  if (lower === "gemfile") return "Ruby manifest";
  if (lower === "composer.json") return "PHP manifest";
  if (lower === "dockerfile" || /^docker-compose(\..+)?\.ya?ml$/.test(lower) || lower === "compose.yaml") return "Docker";
  if (lower === "makefile") return "Makefile";
  if (lower === ".env.example" || lower === ".env.sample" || lower === ".env.template") return "Environment template";
  return null;
}
