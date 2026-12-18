import type { ArchitectureComparison, ArchitectureDiagram, ArchitectureState, ArchitectureTrace, ArchitectureViewSummary, ComponentProfile, TraceState } from "@buddy/shared";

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

export const architectureState = (over: Partial<ArchitectureState> = {}): ArchitectureState => ({ scope: null, trail: [], diagram: makeArchitectureDiagram(), generating: null, failure: null, blocked: null, drawnBy: "model", views: [], ...over });

/** The inside of the Order store, as Buddy draws it from its files, with the HTTP API around it. */
export function makeStoreLevel(over: Partial<ArchitectureState> = {}): ArchitectureState {
  return {
    scope: "store",
    trail: [
      { label: "my-app", path: null },
      { label: "Order store", path: "store" },
    ],
    diagram: makeArchitectureDiagram({
      id: "store-1",
      scope: "store",
      madeBy: "buddy",
      model: null,
      context: null,
      explanation: "Made by Buddy from the files in store and the imports between them; no model was used.",
      groups: [],
      nodes: [
        { id: "db_ts", label: "db.ts", kind: "component", description: "Exports db.", group: null, path: "store/db.ts", pathKind: "file", files: 1, packages: [], role: "part", inside: null },
        { id: "orders_ts", label: "orders.ts", kind: "component", description: "Exports saveOrder.", group: null, path: "store/orders.ts", pathKind: "file", files: 1, packages: [], role: "part", inside: null },
        { id: "nb_api", label: "HTTP API", kind: "interface", description: null, group: null, path: "api", pathKind: "folder", files: 3, packages: [], role: "neighbour", inside: null },
      ],
      edges: [
        { from: "orders_ts", to: "db_ts", label: null, origin: "detected", addedByBuddy: false, imports: 1, evidence: [{ from: "store/orders.ts", to: "store/db.ts", package: false }] },
        { from: "nb_api", to: "db_ts", label: null, origin: "detected", addedByBuddy: false, imports: 1, evidence: [{ from: "api/server.ts", to: "store/db.ts", package: false }] },
      ],
      adjustments: [],
      coverage: { codeFiles: 2, inComponents: 2 },
    }),
    generating: null,
    failure: null,
    blocked: null,
    drawnBy: "buddy",
    views: [],
    ...over,
  };
}

/** What Buddy computed about the Order store folder. */
export function makeStoreProfile(over: Partial<ComponentProfile> = {}): ComponentProfile {
  return {
    path: "store",
    kind: "folder",
    codeFiles: 2,
    lines: 140,
    languages: ["TypeScript"],
    keyFiles: [{ path: "store/db.ts", importedBy: 3 }],
    entryPoints: [{ path: "store/migrate.ts", reason: "nothing in the project imports it" }],
    exports: ["db", "saveOrder"],
    packages: [{ name: "better-sqlite3", files: 1 }],
    tests: { inside: 1, linked: 2, paths: ["store/db.test.ts", "test/orders.test.ts"] },
    recent: { collected: true, commits30d: 4, lastAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
    notes: [{ id: "m1", title: "Orders are never deleted", category: "decision", status: "active", reviewed: true }],
    more: { keyFiles: 0, entryPoints: 0, exports: 3, packages: 0, tests: 0, notes: 0 },
    ...over,
  };
}

/** A flow traced on the overview: the HTTP API saving an order, found in the code. */
export function makeTrace(over: Partial<ArchitectureTrace> = {}): ArchitectureTrace {
  return {
    id: "t1",
    viewId: "d1",
    question: "How is an order saved?",
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    model: "mistral:latest",
    steps: [
      { from: "web", to: "api", what: "sends the order", origin: "inferred", reverse: false, imports: 0, evidence: [] },
      {
        from: "api",
        to: "store",
        what: "saves the order",
        origin: "detected",
        reverse: false,
        imports: 2,
        evidence: [
          { from: "api/routes.ts", to: "store/orders.ts", package: false },
          { from: "api/server.ts", to: "store/db.ts", package: false },
        ],
      },
    ],
    dropped: [],
    cannotTell: null,
    stale: null,
    context: { local: true, components: 5, withheld: 0, attempts: 1 },
    ...over,
  };
}

export const traceState = (over: Partial<TraceState> = {}): TraceState => ({ traces: [], generating: null, failure: null, blocked: null, ...over });

/** A kept diagram as the picker lists it. */
export const viewSummary = (id: string, hoursAgo: number, model: string | null = "mistral:latest"): ArchitectureViewSummary => ({
  id,
  createdAt: new Date(Date.now() - hoursAgo * 3600_000).toISOString(),
  madeBy: model === null ? "buddy" : "model",
  model,
  instructions: null,
});

export interface FakeArchitecture {
  state: ArchitectureState;
  /** What GET /architecture/profile?path= answers for each path; a path not listed is a 404. */
  profiles: Record<string, ComponentProfile>;
  /** What GET ?path= answers for each folder; a folder not listed is a 404. */
  levels: Record<string, ArchitectureState>;
  /** What POST { path } stores and answers (200) for a folder Buddy draws; any other folder starts the model (202). */
  drawn: Record<string, ArchitectureState>;
  /** What a POST answers with when set (an error); otherwise the state switches to generating. */
  startError: { status: number; message: string } | null;
  /** What GET ?view=<id> answers for an older kept diagram; an id not listed is a 404. */
  kept: Record<string, ArchitectureState>;
  /** What the level becomes once a diagram is deleted, by the deleted diagram's id. */
  afterDelete: Record<string, ArchitectureState>;
  /** What GET /architecture/compare answers, by "<from>><to>". */
  comparisons: Record<string, ArchitectureComparison>;
  /** What GET …/views/<id>/traces answers, by diagram id; a diagram not listed has no flows yet. */
  traces: Record<string, TraceState>;
  /** What a POST of a question answers with (202) and keeps: by default the diagram's flows, with one being traced. */
  traced: TraceState | null;
}

export const makeFakeArchitecture = (over: Partial<FakeArchitecture> = {}): FakeArchitecture => ({ state: architectureState(), profiles: { store: makeStoreProfile() }, levels: {}, drawn: {}, startError: null, kept: {}, afterDelete: {}, comparisons: {}, traces: {}, traced: null, ...over });

const gone = (message = "That diagram isn't kept any more.") => json({ error: { code: "not_found", message } }, 404);

export function architectureRoute(url: string, method: string, body: { path?: string; question?: string } | undefined, a: FakeArchitecture): Response | null {
  const u = new URL(url, "http://buddy.test");
  if (/^\/api\/projects\/[^/]+\/architecture\/profile$/.test(u.pathname)) {
    const path = u.searchParams.get("path") ?? "";
    return a.profiles[path] ? json(a.profiles[path]) : json({ error: { code: "not_found", message: `"${path}" isn't in this project's index.` } }, 404);
  }
  const deleted = /^\/api\/projects\/[^/]+\/architecture\/views\/([^/]+)$/.exec(u.pathname);
  if (deleted && method === "DELETE") {
    const id = decodeURIComponent(deleted[1]!);
    const after = a.afterDelete[id];
    if (!after) return gone();
    if (after.scope === null) a.state = after;
    else a.levels[after.scope] = after;
    return new Response(null, { status: 204 });
  }
  const flows = /^\/api\/projects\/[^/]+\/architecture\/views\/([^/]+)\/traces$/.exec(u.pathname);
  if (flows) {
    const view = decodeURIComponent(flows[1]!);
    const now = a.traces[view] ?? traceState();
    if (method === "GET") return json(now);
    const question = (body as { question?: string } | undefined)?.question ?? "";
    a.traces[view] = a.traced ?? { ...now, generating: { startedAt: new Date().toISOString(), question }, failure: null };
    return json(a.traces[view], 202);
  }
  const flow = /^\/api\/projects\/[^/]+\/architecture\/traces\/([^/]+)$/.exec(u.pathname);
  if (flow && method === "DELETE") {
    const id = decodeURIComponent(flow[1]!);
    const view = Object.keys(a.traces).find((v) => a.traces[v]!.traces.some((t) => t.id === id));
    if (!view) return gone("That flow isn't kept any more.");
    a.traces[view] = { ...a.traces[view]!, traces: a.traces[view]!.traces.filter((t) => t.id !== id) };
    return new Response(null, { status: 204 });
  }
  if (/^\/api\/projects\/[^/]+\/architecture\/compare$/.test(u.pathname)) {
    const diff = a.comparisons[`${u.searchParams.get("from")}>${u.searchParams.get("to")}`];
    return diff ? json(diff) : gone();
  }
  if (!/^\/api\/projects\/[^/]+\/architecture$/.test(u.pathname)) return null;
  const notFound = (path: string) => json({ error: { code: "not_found", message: `"${path}" isn't a folder of this project that holds code.` } }, 404);
  if (method === "GET") {
    const kept = u.searchParams.get("view");
    if (kept !== null) return a.kept[kept] ? json(a.kept[kept]) : gone();
    const path = u.searchParams.get("path");
    if (path === null) return json(a.state);
    return a.levels[path] ? json(a.levels[path]) : notFound(path);
  }
  if (a.startError) return json({ error: { code: "conflict", message: a.startError.message } }, a.startError.status);
  const path = body?.path;
  if (path !== undefined) {
    if (a.drawn[path]) {
      a.levels[path] = a.drawn[path];
      return json(a.levels[path]);
    }
    if (!a.levels[path]) return notFound(path);
    a.levels[path] = { ...a.levels[path], generating: { startedAt: new Date().toISOString() }, failure: null };
    return json(a.levels[path], 202);
  }
  a.state = { ...a.state, generating: { startedAt: new Date().toISOString() }, failure: null };
  return json(a.state, 202);
}
