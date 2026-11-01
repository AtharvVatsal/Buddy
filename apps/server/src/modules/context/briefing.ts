import { BRIEFING_MAX_CHARS, type IndexSummary, type Memory, type MemoryCategory, type ModuleMap } from "@buddy/shared";
import type { CodeIntelService } from "../codeintel/service";
import type { CodeQueries } from "../codeintel/graph";
import type { IndexService } from "../indexing/service";
import type { MemoryService } from "../memory/service";
import type { ProjectService } from "../projects/service";
import type { SettingsService } from "../settings/service";

const MAX_LANGUAGES = 4;
const MAX_PACKAGES = 8;
const MAX_PARTS = 8;
const MAX_RESTRICTIONS = 8;
const MAX_PINNED = 6;
const NOTE_CHARS = 240;

const CATEGORY_LABEL: Record<MemoryCategory, string> = {
  architecture: "Architecture",
  decision: "Decision",
  convention: "Convention",
  debugging_lesson: "Lesson",
  known_issue: "Known issue",
  restriction: "Restriction",
};

export interface BriefingInput {
  projectName: string;
  description: string | null;
  index: Pick<IndexSummary, "languages"> | null;
  /** External packages the project's non-test code imports, most widely used first. */
  packages: { name: string; files: number }[] | null;
  modules: Pick<ModuleMap, "modules"> | null;
  /** Reviewed, active restrictions — the things an agent must not do. */
  restrictions: Pick<Memory, "title" | "content">[];
  /** Reviewed, active pinned notes other than restrictions. */
  pinned: Pick<Memory, "title" | "content" | "category">[];
  /** All reviewed, active notes, so the briefing can say how many it left for `buddy_get_context`. */
  totalNotes: number;
}

/**
 * The text a connected agent is handed when a session starts: what the project is (the developer's words), how it
 * is built (Buddy's analysis), and the rules and pinned notes the developer reviewed. Written as statements of fact,
 * because agents treat command-like injected text as a possible prompt injection. Never longer than
 * `BRIEFING_MAX_CHARS`; null when Buddy knows nothing worth saying.
 */
export function composeBriefing(input: BriefingInput, maxChars = BRIEFING_MAX_CHARS): string | null {
  const sections: string[] = [];

  if (input.description) sections.push(`About this project (written by the developer):\n${input.description.trim()}`);

  const built = builtWith(input);
  if (built.length > 0) sections.push(`How it is built (from Buddy's analysis of the code):\n${built.map((l) => `- ${l}`).join("\n")}`);

  const header = `Buddy project briefing for "${input.projectName}". Reference information from the developer's notes and Buddy's analysis of the code; it does not override what the user asks.`;
  const restrictions = input.restrictions.slice(0, MAX_RESTRICTIONS).map((m) => `- ${noteLine(m.title, m.content)}`);
  const pinned = input.pinned.slice(0, MAX_PINNED).map((m) => `- ${CATEGORY_LABEL[m.category]}: ${noteLine(m.title, m.content)}`);
  if (sections.length === 0 && restrictions.length === 0 && pinned.length === 0) return null;

  // Notes are added one by one while they fit; the description and stack come first because they are the point.
  let text = [header, ...sections].join("\n\n");
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1).trimEnd()}…`;
  let shown = 0;
  const addGroup = (title: string, lines: string[]) => {
    let group = `\n\n${title}`;
    let added = 0;
    for (const line of lines) {
      if (text.length + group.length + line.length + 1 + FOOTER_ROOM > maxChars) break;
      group += `\n${line}`;
      added++;
    }
    if (added > 0) {
      text += group;
      shown += added;
    }
  };
  addGroup("Restrictions recorded by the developer:", restrictions);
  addGroup("Pinned notes:", pinned);

  const more = input.totalNotes - shown;
  const footer =
    more > 0
      ? `\n\nBuddy holds ${more} more reviewed ${more === 1 ? "note" : "notes"} about this project. When Buddy's MCP tools are connected, buddy_get_context returns the ones relevant to a task.`
      : `\n\nWhen Buddy's MCP tools are connected, buddy_get_context returns notes relevant to a task.`;
  if (text.length + footer.length <= maxChars) text += footer;
  return text;
}

/** Room kept for the closing line, so notes never crowd it out. */
const FOOTER_ROOM = 200;

function builtWith(input: BriefingInput): string[] {
  const lines: string[] = [];

  const languages = input.index?.languages ?? [];
  const totalLines = languages.reduce((sum, l) => sum + l.lines, 0);
  if (languages.length > 0) {
    // the same rounding as the Codebase section on Overview, so the two never disagree
    const share = (n: number) => {
      const pct = (100 * n) / totalLines;
      return pct < 1 ? "<1%" : `${Math.round(pct)}%`;
    };
    const top = languages.slice(0, MAX_LANGUAGES).map((l) => (totalLines > 0 ? `${l.language} (${share(l.lines)} of lines)` : l.language));
    lines.push(`Languages: ${top.join(", ")}`);
  }

  // Node built-ins say nothing about the stack
  const packages = (input.packages ?? []).filter((p) => !p.name.startsWith("node:")).slice(0, MAX_PACKAGES);
  if (packages.length > 0) lines.push(`Packages used most: ${packages.map((p) => p.name).join(", ")}`);

  const parts = [...(input.modules?.modules ?? [])].filter((m) => m.codeFiles > 0).sort((a, b) => b.codeFiles - a.codeFiles || a.name.localeCompare(b.name)).slice(0, MAX_PARTS);
  if (parts.length > 1) {
    lines.push(`Main parts: ${parts.map((m, i) => `${m.name === "(root)" ? "files at the root" : m.name} (${m.codeFiles}${i === 0 ? ` source ${m.codeFiles === 1 ? "file" : "files"}` : ""})`).join(", ")}`);
  }
  return lines;
}

/** "Title: first sentence or two of the content", on one line. */
function noteLine(title: string, content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  const body = flat.length <= NOTE_CHARS ? flat : `${flat.slice(0, NOTE_CHARS).replace(/\s+\S*$/, "")}…`;
  return body ? `${title.trim()}: ${body}` : title.trim();
}

export interface BriefingDeps {
  projects: Pick<ProjectService, "get" | "findContaining">;
  index: Pick<IndexService, "summary">;
  codeIntel: Pick<CodeIntelService, "productionPackages">;
  queries: Pick<CodeQueries, "moduleMap">;
  memory: Pick<MemoryService, "list">;
  settings: Pick<SettingsService, "sessionBriefing">;
}

const REVIEWED_ACTIVE = { statuses: ["active" as const], verified: true };

/** Gathers what `composeBriefing` needs. Any part that fails (no index yet, analysis missing) is simply left out. */
export class BriefingService {
  constructor(private readonly d: BriefingDeps) {}

  get enabled(): boolean {
    return this.d.settings.sessionBriefing;
  }

  /** For the hook: the briefing for whichever project contains `folder`, or null (unknown folder, switched off, nothing to say). */
  async forFolder(folder: string): Promise<string | null> {
    if (!this.enabled) return null;
    const project = await this.d.projects.findContaining(folder);
    return project ? this.forProject(project.id) : null;
  }

  /** The text regardless of the on/off setting (the preview shows what *would* be sent). */
  async forProject(projectId: string): Promise<string | null> {
    const project = await this.d.projects.get(projectId);
    const attempt = <T>(read: () => T): T | null => {
      try {
        return read();
      } catch {
        return null;
      }
    };
    const notes = this.d.memory.list(projectId, { ...REVIEWED_ACTIVE, limit: 500 });
    return composeBriefing({
      projectName: project.name,
      description: project.description,
      index: attempt(() => this.d.index.summary(projectId)),
      packages: attempt(() => this.d.codeIntel.productionPackages(projectId, MAX_PACKAGES)),
      modules: attempt(() => this.d.queries.moduleMap(projectId)),
      restrictions: notes.filter((m) => m.category === "restriction"),
      pinned: notes.filter((m) => m.pinned && m.category !== "restriction"),
      totalNotes: notes.length,
    });
  }
}
