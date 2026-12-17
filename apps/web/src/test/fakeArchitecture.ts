import type { ArchitectureDiagram, ArchitectureState } from "@buddy/shared";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function makeArchitectureDiagram(over: Partial<ArchitectureDiagram> = {}): ArchitectureDiagram {
  return {
    id: "d1",
    scope: null,
    madeBy: "model",
    createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    model: "mistral:latest",
    instructions: null,
    explanation: "An online tea shop: a web page talks to an HTTP API, which keeps orders in SQLite and charges cards through Stripe.",
    groups: [
      { id: "backend", label: "Backend", description: "Serves orders." },
      { id: "frontend", label: "Frontend", description: null },
    ],
    nodes: [
      { id: "customer", label: "Customer", kind: "actor", description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "part", inside: null },
      { id: "web", label: "Web page", kind: "interface", description: "What customers see.", group: "frontend", path: "web", pathKind: "folder", files: 1, packages: [], role: "part", inside: null },
      { id: "api", label: "HTTP API", kind: "interface", description: "Takes orders.", group: "backend", path: "api", pathKind: "folder", files: 3, packages: [], role: "part", inside: null },
      { id: "store", label: "Order store", kind: "store", description: "Keeps orders.", group: "backend", path: "store", pathKind: "folder", files: 2, packages: [], role: "part", inside: null },
      { id: "stripe", label: "Stripe", kind: "external", description: "Takes payments.", group: null, path: null, pathKind: null, files: 0, packages: ["stripe"], role: "part", inside: null },
    ],
    edges: [
      { from: "customer", to: "web", label: "browses", origin: "inferred", addedByBuddy: false, imports: 0, evidence: [] },
      { from: "web", to: "api", label: "calls over HTTP", origin: "inferred", addedByBuddy: false, imports: 0, evidence: [] },
      {
        from: "api",
        to: "store",
        label: "saves orders",
        origin: "detected",
        addedByBuddy: false,
        imports: 2,
        evidence: [
          { from: "api/routes.ts", to: "store/orders.ts", package: false },
          { from: "api/server.ts", to: "store/db.ts", package: false },
        ],
      },
      { from: "api", to: "stripe", label: null, origin: "detected", addedByBuddy: true, imports: 1, evidence: [{ from: "api/pay.ts", to: "stripe", package: true }] },
    ],
    adjustments: ["Buddy added 1 arrow the code shows and the model left out."],
    coverage: { codeFiles: 7, inComponents: 6 },
    context: { local: true, folders: 4, foldersLeftOut: 0, readme: true, codeNames: true, withheld: [], excludedPaths: 0, attempts: 1, ms: 41_000 },
    stale: null,
    ...over,
  };
}

export const architectureState = (over: Partial<ArchitectureState> = {}): ArchitectureState => ({ scope: null, trail: [], diagram: makeArchitectureDiagram(), generating: null, failure: null, blocked: null, ...over });

export interface FakeArchitecture {
  state: ArchitectureState;
  /** What a POST answers with when set (an error); otherwise the state switches to generating. */
  startError: { status: number; message: string } | null;
}

export const makeFakeArchitecture = (over: Partial<FakeArchitecture> = {}): FakeArchitecture => ({ state: architectureState(), startError: null, ...over });

export function architectureRoute(url: string, method: string, a: FakeArchitecture): Response | null {
  if (!/^\/api\/projects\/[^/]+\/architecture$/.test(url)) return null;
  if (method === "GET") return json(a.state);
  if (a.startError) return json({ error: { code: "conflict", message: a.startError.message } }, a.startError.status);
  a.state = { ...a.state, generating: { startedAt: new Date().toISOString() }, failure: null };
  return json(a.state, 202);
}
