import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TestApp } from "./helpers";
import { git, writeFiles } from "./helpers";
import { collected, commit, type FakeModel } from "./model-fixture";

/**
 * A small made-up project whose whole history is known, for the answer-quality benchmark: a decision written in an
 * ADR, a rename, a change and its revert, a branch merged with a merge commit, a deleted file and a fix. Every fact a
 * benchmark case checks is written here, so the expected answers come from this file, not from a model.
 */
export const LEDGER = {
  purpose: "Ledger keeps household accounts on one computer.",
  adr: "We chose SQLite over Postgres because Ledger runs on one machine and needs no server.",
  author: { name: "Grace Hopper", email: "grace@example.com" },
  reviewer: { name: "Alan Turing", email: "alan@example.com" },
} as const;

function as(dir: string, who: { name: string; email: string }): void {
  git(dir, "config", "user.name", who.name);
  git(dir, "config", "user.email", who.email);
}

/** Builds the repository, registers it, collects its history and points Buddy at the fake model (reasoning on). */
export async function ledgerProject(t: TestApp, fake: FakeModel): Promise<{ id: string; dir: string; sha: (subject: string) => string }> {
  const dir = join(t.workDir, "ledger");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "commit.gpgsign", "false");
  as(dir, LEDGER.author);
  commit(dir, "feat: start the ledger service", {
    "README.md": `# Ledger\n\n${LEDGER.purpose}\n`,
    "docs/adr/0001-storage.md": `# 1. Storage\n\nStatus: accepted\n\n${LEDGER.adr}\n`,
    "src/server.ts": 'import { openStore } from "./store";\nimport { money } from "./utils";\nexport const start = () => money(openStore().total());\n',
    "src/store.ts": "export const openStore = () => ({ total: () => 0 });\n",
    "src/utils.ts": "export const money = (n: number) => n.toFixed(2);\n",
    "src/legacy-export.ts": "export const exportAll = () => [];\n",
  });
  commit(dir, "feat: import bank statements from CSV files", {
    "src/import/csv.ts": 'import { openStore } from "../store";\nexport const importCsv = (text: string) => { openStore(); return text.split("\\n").length; };\n',
  });
  git(dir, "mv", "src/utils.ts", "src/format.ts");
  writeServer(dir, "./format");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "refactor: rename utils to format");
  commit(dir, "feat: convert amounts between currencies", { "src/currency.ts": "export const convert = (n: number, rate: number) => n * rate;\n" });
  git(dir, "revert", "--no-edit", "HEAD");
  git(dir, "checkout", "-q", "-b", "feature/reports");
  as(dir, LEDGER.reviewer);
  commit(dir, "feat: monthly spending report", { "src/report.ts": 'import { openStore } from "./store";\nexport const monthly = () => openStore().total();\n' });
  git(dir, "checkout", "-q", "main");
  as(dir, LEDGER.author);
  git(dir, "merge", "-q", "--no-ff", "-m", "Merge branch 'feature/reports'", "feature/reports");
  git(dir, "rm", "-q", "src/legacy-export.ts");
  git(dir, "commit", "-q", "-m", "chore: remove the legacy exporter, nobody used it");
  commit(dir, "fix: round totals to whole cents", { "src/format.ts": "export const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);\n" });

  const id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id as string;
  await t.call({ method: "PUT", url: `/api/projects/${id}/intelligence`, payload: { enabled: true } });
  await collected(t, id);
  await t.call({ method: "PUT", url: "/api/model-provider", payload: { endpoint: fake.base, model: "tiny", timeoutSeconds: 5, enabled: true } });
  // by the start of the subject: a revert's subject repeats the reverted one inside quotes
  const sha = (start: string) => {
    const line = git(dir, "log", "--all", "--format=%H %s").trim().split("\n").find((l) => l.slice(41).startsWith(start));
    if (!line) throw new Error(`No commit's subject starts with ${start}`);
    return line.slice(0, 40);
  };
  return { id, dir, sha };
}

function writeServer(dir: string, from: string): void {
  // the rename's only other change: the import that follows the file
  writeFiles(dir, { "src/server.ts": `import { openStore } from "./store";\nimport { money } from "${from}";\nexport const start = () => money(openStore().total());\n` });
}
