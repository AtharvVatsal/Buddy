import { DATA_CATEGORIES, type DataCategory, type DataControls } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { isSecretPath } from "../indexing/exclusions";
import { redact } from "./redaction";

/** What a piece of evidence points at, so a claim citing it can be checked and opened. */
export type EvidenceRef =
  | { type: "commit"; sha: string }
  | { type: "file"; path: string; sha?: string }
  | { type: "doc"; path: string; blobSha: string }
  | { type: "note"; memoryId: string }
  | { type: "milestone"; nodeId: string }
  | { type: "branch_line"; nodeId: string }
  | { type: "fact"; name: "history" | "contributors" };

export interface EvidenceField {
  /**
   * The kind of project text it carries, which the data controls switch on and off; "structure" for counts, dates and
   * ref names worked out from the history, which go wherever evidence may go, like the headings that already carry them.
   */
  category: DataCategory | "structure";
  label: string;
  text?: string;
  paths?: string[];
}

/**
 * One piece of evidence as it may be put in front of a model: a short id to cite, a heading with structure only
 * (ids, dates, counts — never project text), and fields of project text, each in a data category.
 */
export interface EvidenceItem {
  id: string;
  ref: EvidenceRef;
  heading: string;
  /** For evidence about one file or doc: its path; when that path may not be sent, the whole item stays behind. */
  subjectPath?: string;
  fields: EvidenceField[];
}

export interface OutboundPolicy {
  local: boolean;
  allows(category: DataCategory): boolean;
  pathAllowed(path: string): boolean;
}

/**
 * The rules for one request: which categories may go, given whether the endpoint is on this machine. Throws, in words,
 * when nothing may go: a cloud endpoint the project hasn't allowed, or every category switched off.
 */
export function outboundPolicy(controls: DataControls, local: boolean): OutboundPolicy {
  if (!local && !controls.cloudAllowed) {
    throw AppError.conflict("This project doesn't allow sending anything to a cloud endpoint. Allow it in the project's data controls, or use a local endpoint.");
  }
  const switches = local ? controls.local : controls.cloud;
  if (!DATA_CATEGORIES.some((c) => switches[c])) {
    throw AppError.conflict(`Every kind of project text is switched off for ${local ? "local" : "cloud"} endpoints, so there is nothing to reason about. Switch on at least one in the project's data controls.`);
  }
  return {
    local,
    allows: (category) => switches[category],
    pathAllowed: (path) => !isSecretPath(path) && !matchesExclusion(path, controls.excludedPaths),
  };
}

export interface GateResult {
  items: EvidenceItem[];
  /** Fields left out because their category is switched off, per category. */
  withheld: { category: DataCategory; fields: number }[];
  /** Paths (and items about a path) left out as secret-looking or excluded. */
  excludedPaths: number;
  redactions: number;
}

/** Applies the policy to evidence: the only way evidence reaches a prompt. */
export function gateEvidence(items: readonly EvidenceItem[], policy: OutboundPolicy): GateResult {
  const withheld = new Map<DataCategory, number>();
  let excludedPaths = 0;
  let redactions = 0;
  const out: EvidenceItem[] = [];
  for (const item of items) {
    if (item.subjectPath !== undefined && !policy.pathAllowed(item.subjectPath)) {
      excludedPaths++;
      continue;
    }
    const fields: EvidenceField[] = [];
    for (const field of item.fields) {
      if (field.category !== "structure" && !policy.allows(field.category)) {
        withheld.set(field.category, (withheld.get(field.category) ?? 0) + 1);
        continue;
      }
      const next: EvidenceField = { category: field.category, label: field.label };
      if (field.paths) {
        next.paths = field.paths.filter((p) => policy.pathAllowed(p));
        excludedPaths += field.paths.length - next.paths.length;
        if (next.paths.length === 0 && field.text === undefined) continue;
      }
      if (field.text !== undefined) {
        const r = redact(field.text);
        redactions += r.count;
        next.text = r.text;
      }
      fields.push(next);
    }
    if (fields.length > 0) out.push({ ...item, fields });
  }
  return {
    items: out,
    withheld: DATA_CATEGORIES.filter((c) => withheld.has(c)).map((category) => ({ category, fields: withheld.get(category)! })),
    excludedPaths,
    redactions,
  };
}

/**
 * Whether a project-relative path matches one of the developer's exclusions: `dir/` matches everything under that
 * folder, a pattern with a slash matches the whole path, and a bare name or glob matches any one segment.
 * `*` stays within a segment, `**` crosses them, `?` is one character.
 */
export function matchesExclusion(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    if (pattern.endsWith("/")) return path.startsWith(pattern);
    if (pattern.includes("/")) return globToRegExp(pattern).test(path);
    const re = globToRegExp(pattern);
    return path.split("/").some((segment) => re.test(segment));
  });
}

function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
