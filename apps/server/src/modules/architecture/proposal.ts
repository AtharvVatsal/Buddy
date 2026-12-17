import { ARCHITECTURE_KINDS, ARCHITECTURE_LIMITS, type ArchitectureKind } from "@buddy/shared";
import type { JsonSchemaSpec } from "../intelligence/openai-compatible";

/**
 * What the model is asked for: components in groups and the arrows between them, named in the model's own words.
 * Whether an arrow is shown by the code is never the model's to say; Buddy decides that from the import graph.
 */
export interface Proposal {
  explanation: string;
  groups: { id: string; label: string; description: string | null }[];
  nodes: { id: string; label: string; kind: ArchitectureKind; description: string | null; group: string | null; path: string | null; packages: string[] }[];
  edges: { from: string; to: string; label: string | null }[];
}

const nullableString = { type: ["string", "null"] };

export const PROPOSAL_JSON_SCHEMA: JsonSchemaSpec = {
  name: "architecture",
  jsonSchema: {
    type: "object",
    properties: {
      explanation: { type: "string" },
      groups: {
        type: "array",
        maxItems: ARCHITECTURE_LIMITS.groups,
        items: {
          type: "object",
          properties: { id: { type: "string" }, label: { type: "string" }, description: nullableString },
          required: ["id", "label", "description"],
          additionalProperties: false,
        },
      },
      nodes: {
        type: "array",
        maxItems: ARCHITECTURE_LIMITS.nodes,
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            label: { type: "string" },
            kind: { type: "string", enum: [...ARCHITECTURE_KINDS] },
            description: nullableString,
            group: nullableString,
            path: nullableString,
            packages: { type: "array", maxItems: 5, items: { type: "string" } },
          },
          required: ["id", "label", "kind", "description", "group", "path", "packages"],
          additionalProperties: false,
        },
      },
      edges: {
        type: "array",
        maxItems: ARCHITECTURE_LIMITS.edges,
        items: {
          type: "object",
          properties: { from: { type: "string" }, to: { type: "string" }, label: nullableString },
          required: ["from", "to", "label"],
          additionalProperties: false,
        },
      },
    },
    required: ["explanation", "groups", "nodes", "edges"],
    additionalProperties: false,
  },
};

/** A model's id (or a label standing in for one) as a safe id: lowercase letters, digits and underscores. */
export function toId(raw: string): string {
  let id = raw.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (id && !/^[a-z]/.test(id)) id = `c_${id}`;
  return id.slice(0, 40).replace(/_+$/, "");
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const optional = (v: unknown, max: number): string | null => cut(str(v), max) || null;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * The model's reply as a proposal, read leniently: what a model may leave out is filled in, and ids are made safe.
 * Problems are returned only when there is nothing usable, worded for the model to fix on its next attempt.
 */
export function readProposal(value: unknown): { proposal: Proposal } | { problems: string[] } {
  if (!isObject(value)) return { problems: ["The answer must be a JSON object with explanation, groups, nodes and edges."] };
  const rawNodes = list(value.nodes);
  if (rawNodes.length === 0) return { problems: ["nodes: list at least one component."] };

  const problems: string[] = [];
  const nodes: Proposal["nodes"] = [];
  const seen = new Set<string>();
  rawNodes.forEach((raw, i) => {
    const n = isObject(raw) ? raw : {};
    const label = cut(str(n.label), ARCHITECTURE_LIMITS.label);
    const id = toId(str(n.id) || label);
    if (!id) return void problems.push(`nodes[${i}]: every component needs an "id".`);
    if (seen.has(id)) return void problems.push(`nodes: two components have the id "${id}"; give each its own.`);
    seen.add(id);
    const kind = (ARCHITECTURE_KINDS as readonly string[]).includes(str(n.kind)) ? (str(n.kind) as ArchitectureKind) : "component";
    const group = str(n.group) ? toId(str(n.group)) || null : null;
    const packages = [...new Set(list(n.packages).map(str).filter(Boolean))].slice(0, 5);
    nodes.push({ id, label: label || id, kind, description: optional(n.description, ARCHITECTURE_LIMITS.description), group, path: str(n.path) || null, packages });
  });
  if (problems.length > 0) return { problems };

  const groups: Proposal["groups"] = [];
  for (const raw of list(value.groups)) {
    if (!isObject(raw)) continue;
    const label = cut(str(raw.label), ARCHITECTURE_LIMITS.label);
    const id = toId(str(raw.id) || label);
    if (!id || groups.some((g) => g.id === id)) continue;
    groups.push({ id, label: label || id, description: optional(raw.description, ARCHITECTURE_LIMITS.description) });
  }

  const edges: Proposal["edges"] = [];
  for (const raw of list(value.edges)) {
    if (!isObject(raw)) continue;
    const from = toId(str(raw.from));
    const to = toId(str(raw.to));
    if (!from || !to) continue;
    edges.push({ from, to, label: optional(raw.label, ARCHITECTURE_LIMITS.label) });
  }

  return { proposal: { explanation: cut(str(value.explanation), ARCHITECTURE_LIMITS.explanation), groups, nodes, edges } };
}
