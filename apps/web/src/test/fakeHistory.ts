import type { BranchLine, CommitDetail, Conversation, DataControls, DocText, HistoryActivity, HistoryFacts, Insight, IntelligenceState, MilestoneCandidate, ModelCheck, ModelSettings } from "@buddy/shared";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const error = (code: string, message: string, status: number) => json({ error: { code, message } }, status);

export const SHA = "c0ffee1234567890c0ffee1234567890c0ffee12";
export const BLOB = "b10b".repeat(10);

/** A project whose history was collected; AI reasoning set up and switched off. */
export interface FakeHistory {
  state: IntelligenceState;
  model: ModelSettings;
  check: ModelCheck;
  /** Why changing the data controls fails; null when it works. */
  controlsError?: string | null;
  controls: DataControls;
  milestones: MilestoneCandidate[];
  activity: HistoryActivity;
  facts: HistoryFacts;
  branches: BranchLine[];
  commits: Record<string, CommitDetail>;
  docs: Record<string, DocText>;
  summary: Insight | null;
  conversations: Conversation[];
  /** What the next question gets: an answer, or an error the server would give. */
  answer: Insight | { code: string; message: string; status: number };
  /** What making the explanation gives. */
  explanation: Insight | { code: string; message: string; status: number };
}

export const makeInsight = (over: Partial<Insight> = {}): Insight => ({
  id: "i1",
  kind: "answer",
  claims: [
    {
      text: "Stripe was chosen over PayPal for its API.",
      label: "documented",
      confidence: "high",
      confidenceReason: "The commit message says so.",
      validation: "valid",
      alternativeTo: null,
      evidence: [{ type: "commit", sha: SHA }],
    },
    {
      text: "Payments were added in one commit.",
      label: "hypothetical",
      confidence: "low",
      confidenceReason: "Lowered: an inferred claim needs two pieces of evidence. Seen in the history.",
      validation: "downgraded",
      alternativeTo: "payments built over several commits",
      evidence: [{ type: "doc", path: "README.md", blobSha: BLOB }],
    },
  ],
  dropped: [{ text: "A security audit required it.", reason: "It cited no evidence Buddy supplied (E9)." }],
  cannotTell: ["Who made the decision."],
  context: { local: true, items: 6, leftOut: 2, withheld: [], excludedPaths: 1, redactions: 0, ms: 4200 },
  model: "qwen2.5:1.5b",
  createdAt: "2026-12-17T10:00:00.000Z",
  reviewStatus: "unreviewed",
  stale: null,
  ...over,
});

export const makeBranchLine = (over: Partial<BranchLine> = {}): BranchLine => ({
  id: "bl1",
  state: "open",
  branch: "feature/refunds",
  nameFrom: "ref",
  ref: "refs/heads/feature/refunds",
  merge: null,
  tip: { sha: "d".repeat(40), subject: "wip: refunds", authoredAt: "2026-12-16T10:00:00.000Z", person: "Ada" },
  commits: 4,
  divergedAt: ["b".repeat(40)],
  partial: false,
  ...over,
});

export const makeMilestone = (over: Partial<MilestoneCandidate> = {}): MilestoneCandidate => ({
  id: "n1",
  index: 1,
  from: { sha: "a".repeat(40), subject: "feat: start the shop", authoredAt: "2026-10-31T09:00:00.000Z", person: "Ada" },
  to: { sha: "b".repeat(40), subject: "chore: release 0.1.0", authoredAt: "2026-11-01T18:00:00.000Z", person: "Ada" },
  startedAt: "2026-10-31T09:00:00.000Z",
  endedAt: "2026-11-01T18:00:00.000Z",
  commits: 47,
  lineCommits: 47,
  ongoing: false,
  ends: [{ kind: "changelog", version: "0.1.0", path: "CHANGELOG.md", label: "documented" }],
  modules: [{ module: "apps/server", commits: 30 }],
  people: [{ name: "Ada", commits: 47 }],
  events: { merges: [], mergeCount: 0, newModules: [], newModuleCount: 0 },
  ...over,
});

export const makeCommitDetail = (over: Partial<CommitDetail["commit"]> = {}): CommitDetail => ({
  commit: {
    sha: SHA,
    subject: "feat: add payments through Stripe",
    authoredAt: "2026-11-02T10:00:00.000Z",
    person: "Ada",
    body: "Chose Stripe over PayPal for its API.",
    committedAt: "2026-11-02T10:00:00.000Z",
    parents: ["a".repeat(40)],
    isMerge: false,
    reachable: true,
    ...over,
  },
  files: [{ path: "src/payments.ts", changeKind: "A", oldPath: null, added: 40, removed: 0 }],
  fix: null,
  fixes: [],
  fixedBy: [],
  reverts: [],
  revertedBy: [],
  milestone: { id: "n1", index: 1 },
  branchLines: [],
});

export const collectedState = (over: Partial<IntelligenceState> = {}): IntelligenceState => ({
  enabled: true,
  collectionPaused: false,
  enabledAt: "2026-12-16T10:00:00.000Z",
  collection: {
    lastRun: { status: "completed", startedAt: "2026-12-17T09:00:00.000Z", finishedAt: "2026-12-17T09:00:02.000Z", commitsAdded: 86, error: null },
    coverage: {
      asOf: "2026-12-17T09:00:02.000Z",
      commits: 86,
      unreachableCommits: 0,
      merges: 0,
      mergesUnchecked: 0,
      people: 1,
      bots: 0,
      branches: 1,
      remoteBranches: 1,
      tags: 0,
      docs: 12,
      defaultBranch: "refs/heads/main",
      milestones: 3,
      branchLines: 0,
      fixes: 6,
      shallow: false,
      head: SHA,
    },
    limits: ["Only branches on this computer are included."],
  },
  ...over,
});

export const offState = (): IntelligenceState => ({ enabled: false, collectionPaused: false, enabledAt: null, collection: { lastRun: null, coverage: null, limits: [] } });

export function makeFakeHistory(over: Partial<FakeHistory> = {}): FakeHistory {
  return {
    state: collectedState(),
    model: { enabled: false, endpoint: "http://127.0.0.1:11434/v1", model: "qwen2.5:1.5b", timeoutSeconds: 120, contextTokens: 4096, keySet: false, outputMode: null, checkedAt: null },
    check: { reachable: true, local: true, models: ["qwen2.5:1.5b", "mistral:latest"], modelAvailable: true, outputMode: "json_schema", problems: [] },
    controls: {
      cloudAllowed: false,
      local: { commitMessages: true, filePaths: true, docText: true, noteText: true, codeExcerpts: true },
      cloud: { commitMessages: false, filePaths: false, docText: false, noteText: false, codeExcerpts: false },
      excludedPaths: [],
    },
    milestones: [makeMilestone()],
    activity: { unit: "day", from: "2026-10-31T00:00:00.000Z", counts: [30, 17, 0, 0, 39] },
    facts: {
      commits: 86,
      firstAt: "2026-10-31T09:00:00.000Z",
      lastAt: "2026-11-04T18:00:00.000Z",
      people: 2,
      bots: 1,
      merges: 3,
      mergesByYear: [{ year: 2026, merges: 3 }],
      branches: ["main", "feature/refunds", "origin/main"],
      branchCount: 3,
      tags: 1,
      latestTag: { name: "v0.1.0", at: "2026-11-01T12:00:00.000Z" },
      contributors: [
        { name: "Ada Lovelace", bot: false, commits: 80, firstAt: "2026-10-31T09:00:00.000Z", lastAt: "2026-11-04T18:00:00.000Z" },
        { name: "Grace Hopper", bot: false, commits: 5, firstAt: "2026-11-02T09:00:00.000Z", lastAt: "2026-11-03T09:00:00.000Z" },
        { name: "dependabot[bot]", bot: true, commits: 1, firstAt: "2026-11-04T09:00:00.000Z", lastAt: "2026-11-04T09:00:00.000Z" },
      ],
      contributorsLeftOut: 0,
    },
    branches: [],
    // the default milestone's last and first commit, so its main line can be walked
    commits: {
      [SHA]: makeCommitDetail(),
      ["b".repeat(40)]: makeCommitDetail({ sha: "b".repeat(40), subject: "chore: release 0.1.0", authoredAt: "2026-11-01T18:00:00.000Z", body: "", parents: ["a".repeat(40)] }),
      ["a".repeat(40)]: makeCommitDetail({ sha: "a".repeat(40), subject: "feat: start the shop", authoredAt: "2026-10-31T09:00:00.000Z", body: "", parents: [] }),
    },
    docs: { [`README.md@${BLOB}`]: { path: "README.md", blobSha: BLOB, current: false, text: "# Shop\n\nSells rare oolong tea.\n", truncated: false } },
    summary: null,
    conversations: [],
    answer: makeInsight(),
    explanation: makeInsight({ id: "s1", kind: "project_summary" }),
    ...over,
  };
}

let next = 0;

/** Answers the History routes from `h`, changing it as the real server would; null for any other route. */
export function historyRoute(url: string, method: string, body: Record<string, unknown> | undefined, h: FakeHistory): Response | null {
  if (url === "/api/model-provider") {
    if (method === "PUT") {
      const { apiKey, ...rest } = body ?? {};
      const moved = ("endpoint" in rest && rest.endpoint !== h.model.endpoint) || ("model" in rest && rest.model !== h.model.model);
      h.model = { ...h.model, ...rest, ...(apiKey !== undefined ? { keySet: apiKey !== null } : {}), ...(moved ? { outputMode: null, checkedAt: null } : {}) } as ModelSettings;
      if (h.model.enabled && (!h.model.endpoint || !h.model.model)) return error("conflict", "Choose an endpoint and a model before switching AI reasoning on.", 409);
    }
    return json(h.model);
  }
  if (url === "/api/model-provider/check" && method === "POST") {
    h.model = { ...h.model, outputMode: h.check.outputMode, checkedAt: new Date().toISOString() };
    return json(h.check);
  }
  const m = /^\/api\/projects\/[^/]+\/intelligence(?:\/(.+?))?(?:\?(.*))?$/.exec(url);
  if (!m) return null;
  const [, rest = "", query = ""] = m;
  if (rest === "" && method === "GET") return json(h.state);
  if (rest === "" && method === "PUT") {
    h.state = body?.enabled === false ? { ...h.state, enabled: false } : body?.enabled === true && !h.state.collection.coverage ? collectedState() : { ...h.state, ...body };
    return json(h.state);
  }
  if (rest === "collect") return json(h.state, 202);
  if (rest === "milestones") return json(h.milestones);
  if (rest === "branches") return json(h.branches);
  if (rest === "activity") return json(h.activity);
  if (rest === "facts") return json(h.facts);
  if (rest === "commit-refs") {
    const shas = new URLSearchParams(query).getAll("sha");
    return json(shas.flatMap((sha) => (h.commits[sha] ? [{ sha, subject: h.commits[sha].commit.subject, authoredAt: h.commits[sha].commit.authoredAt, person: h.commits[sha].commit.person }] : [])));
  }
  if (rest.startsWith("commits/")) {
    const found = h.commits[rest.slice("commits/".length)];
    return found ? json(found) : error("not_found", "No such commit", 404);
  }
  if (rest === "doc") {
    const q = new URLSearchParams(query);
    const found = h.docs[`${q.get("path")}@${q.get("blob")}`];
    return found ? json(found) : error("not_found", "No such doc version was recorded for this project", 404);
  }
  if (rest === "data-controls") {
    if (method === "PUT") {
      if (h.controlsError) return json({ error: { code: "validation_error", message: h.controlsError } }, 400);
      const b = body as Partial<DataControls>;
      h.controls = { ...h.controls, ...b, local: { ...h.controls.local, ...b.local }, cloud: { ...h.controls.cloud, ...b.cloud } };
    }
    return json(h.controls);
  }
  if (rest === "summary") {
    if (method === "GET") return json({ summary: h.summary });
    if ("status" in h.explanation) return error(h.explanation.code, h.explanation.message, h.explanation.status);
    h.summary = h.explanation;
    return json(h.summary);
  }
  if (rest === "ask" && method === "POST") {
    if ("status" in h.answer) return error(h.answer.code, h.answer.message, h.answer.status);
    const now = new Date().toISOString();
    const turn = { id: `t${++next}`, question: String(body?.question), askedAt: now, answer: { ...h.answer, id: `a${next}` } };
    let c = h.conversations.find((x) => x.id === body?.conversationId);
    if (!c) {
      c = { id: `c${next}`, title: turn.question, createdAt: now, updatedAt: now, turns: [] };
      h.conversations.unshift(c);
    }
    c.turns.push(turn);
    return json({ conversationId: c.id, turn });
  }
  if (rest === "conversations") {
    if (method === "DELETE") {
      h.conversations = [];
      return new Response(null, { status: 204 });
    }
    return json(h.conversations.map(({ turns, ...c }) => ({ ...c, turns: turns.length })));
  }
  if (rest.startsWith("conversations/")) {
    const id = rest.slice("conversations/".length);
    const found = h.conversations.find((c) => c.id === id);
    if (!found) return error("not_found", "Conversation not found", 404);
    if (method === "DELETE") {
      h.conversations = h.conversations.filter((c) => c.id !== id);
      return new Response(null, { status: 204 });
    }
    return json(found);
  }
  const review = /^insights\/([^/]+)\/review$/.exec(rest);
  if (review && method === "PUT") {
    const status = body?.status as Insight["reviewStatus"];
    const all = [...(h.summary ? [h.summary] : []), ...h.conversations.flatMap((c) => c.turns.flatMap((t) => (t.answer ? [t.answer] : [])))];
    const found = all.find((i) => i.id === review[1]);
    if (!found) return error("not_found", "Insight not found", 404);
    found.reviewStatus = status;
    return json(found);
  }
  return null;
}
