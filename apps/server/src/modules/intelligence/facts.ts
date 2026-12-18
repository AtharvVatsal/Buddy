import { and, count, desc, eq, inArray, max, min, sql } from "drizzle-orm";
import { kbCommits, kbRefs, kbSnapshots, type BuddyDb } from "@buddy/database";
import type { ContributorFact, HistoryFacts } from "@buddy/shared";
import type { EvidenceItem } from "./outbound";
import { personByIdentity } from "./people";

const MAX_CONTRIBUTORS = 10;
const MAX_BRANCH_NAMES = 20;

const iso = (ms: number) => new Date(ms).toISOString();
const day = (isoDate: string) => isoDate.slice(0, 10);
const branchName = (ref: string) => ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\//, "");

/** Counts worked out from the whole collected history: commits a branch or tag reaches, by author date. */
export function historyFacts(db: BuddyDb, projectId: string): HistoryFacts {
  const reachable = and(eq(kbCommits.projectId, projectId), eq(kbCommits.reachable, true));
  const span = db.select({ n: count(), first: min(kbCommits.authoredAt), last: max(kbCommits.authoredAt) }).from(kbCommits).where(reachable).get();
  const year = sql<string>`strftime('%Y', ${kbCommits.authoredAt} / 1000, 'unixepoch')`;
  const mergesByYear = db
    .select({ year, n: count() })
    .from(kbCommits)
    .where(and(reachable, eq(kbCommits.isMerge, true)))
    .groupBy(year)
    .orderBy(year)
    .all()
    .map((r) => ({ year: Number(r.year), merges: r.n }));

  // by identity in SQL, then folded into people: one person may have committed under several names and emails
  const people = personByIdentity(db, projectId);
  const byPerson = new Map<string, ContributorFact>();
  const rows = db
    .select({ identity: kbCommits.authorIdentityId, n: count(), first: min(kbCommits.authoredAt), last: max(kbCommits.authoredAt) })
    .from(kbCommits)
    .where(reachable)
    .groupBy(kbCommits.authorIdentityId)
    .all();
  for (const r of rows) {
    const person = r.identity ? people.get(r.identity) : undefined;
    if (!person || r.first === null || r.last === null) continue;
    const seen = byPerson.get(person.personId);
    if (!seen) {
      byPerson.set(person.personId, { name: person.name, bot: person.bot, commits: r.n, firstAt: iso(r.first), lastAt: iso(r.last) });
      continue;
    }
    seen.commits += r.n;
    if (iso(r.first) < seen.firstAt) seen.firstAt = iso(r.first);
    if (iso(r.last) > seen.lastAt) seen.lastAt = iso(r.last);
  }
  const ranked = [...byPerson.values()].sort((a, b) => b.commits - a.commits || a.firstAt.localeCompare(b.firstAt));

  const live = and(eq(kbRefs.projectId, projectId), eq(kbRefs.deleted, false));
  const mainRef = db
    .select({ ref: kbSnapshots.defaultBranch })
    .from(kbSnapshots)
    .where(and(eq(kbSnapshots.projectId, projectId), eq(kbSnapshots.status, "completed")))
    .orderBy(desc(kbSnapshots.startedAt))
    .limit(1)
    .get()?.ref;
  const refs = db
    .select({ name: kbRefs.name, kind: kbRefs.kind })
    .from(kbRefs)
    .where(and(live, inArray(kbRefs.kind, ["branch", "remote_branch"])))
    .all()
    .filter((r) => !r.name.endsWith("/HEAD"))
    .sort((a, b) => Number(b.name === mainRef) - Number(a.name === mainRef) || Number(a.kind === "remote_branch") - Number(b.kind === "remote_branch") || a.name.localeCompare(b.name));
  const tags = db.select({ n: count() }).from(kbRefs).where(and(live, eq(kbRefs.kind, "tag"))).get()?.n ?? 0;
  const latestTag = db
    .select({ name: kbRefs.name, at: kbCommits.authoredAt })
    .from(kbRefs)
    .innerJoin(kbCommits, and(eq(kbCommits.projectId, kbRefs.projectId), eq(kbCommits.sha, kbRefs.tipSha)))
    .where(and(live, eq(kbRefs.kind, "tag")))
    .orderBy(desc(kbCommits.authoredAt), desc(kbRefs.name))
    .limit(1)
    .get();

  return {
    commits: span?.n ?? 0,
    firstAt: span?.first != null ? iso(span.first) : null,
    lastAt: span?.last != null ? iso(span.last) : null,
    // the people who wrote the commits, as the list below: someone who only committed (GitHub's web merges) isn't counted
    people: ranked.filter((p) => !p.bot).length,
    bots: ranked.filter((p) => p.bot).length,
    merges: mergesByYear.reduce((n, y) => n + y.merges, 0),
    mergesByYear,
    branches: refs.slice(0, MAX_BRANCH_NAMES).map((r) => branchName(r.name)),
    branchCount: refs.length,
    tags,
    latestTag: latestTag ? { name: latestTag.name.replace(/^refs\/tags\//, ""), at: iso(latestTag.at) } : null,
    contributors: ranked.slice(0, MAX_CONTRIBUTORS),
    contributorsLeftOut: Math.max(0, ranked.length - MAX_CONTRIBUTORS),
  };
}

const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString("en")} ${x === 1 ? one : many}`;

/**
 * The facts as evidence a model can read and cite: counts, dates and ref names under "history" (structure, which goes
 * wherever evidence may go), people's names under "contributors" (sent with commit messages, as authors are).
 */
export function renderFacts(f: HistoryFacts): Omit<EvidenceItem, "id">[] {
  if (f.commits === 0 || !f.firstAt || !f.lastAt) return [];
  const lines = [
    `${n(f.commits, "commit")} that a branch or tag reaches, from ${day(f.firstAt)} to ${day(f.lastAt)} by ${n(f.people, "person", "people")}${f.bots > 0 ? ` and ${n(f.bots, "bot")}` : ""}`,
    f.merges > 0 ? `${n(f.merges, "merge commit")} (per year: ${f.mergesByYear.map((y) => `${y.year}: ${y.merges.toLocaleString("en")}`).join(", ")})` : "no merge commits",
    `branches (${f.branchCount}): ${f.branches.join(", ")}${f.branchCount > f.branches.length ? `, and ${f.branchCount - f.branches.length} more` : ""}`,
    f.latestTag ? `tags: ${f.tags.toLocaleString("en")}, latest ${f.latestTag.name} (${day(f.latestTag.at)})` : "no tags",
  ];
  const people = f.contributors.map((c) => `${c.name}${c.bot ? " (bot)" : ""}: ${n(c.commits, "commit")}, ${day(c.firstAt)}${day(c.lastAt) !== day(c.firstAt) ? ` to ${day(c.lastAt)}` : ""}`);
  if (f.contributorsLeftOut > 0) people.push(`and ${n(f.contributorsLeftOut, "more person", "more people")}`);
  // Buddy only suggests joining people by name, so one person under two emails is counted twice: say so, not just show it
  const named = new Map<string, number>();
  for (const c of f.contributors) named.set(c.name, (named.get(c.name) ?? 0) + 1);
  for (const [name, times] of named) {
    if (times > 1) people.push(`${name} appears ${times} times (under different emails): Buddy counts them apart unless the project's .mailmap joins them`);
  }
  return [
    { ref: { type: "fact", name: "history" }, heading: "facts · the whole history, as Buddy counted it", fields: [{ category: "structure", label: "counts", text: lines.join("\n") }] },
    ...(people.length > 0 ? [{ ref: { type: "fact" as const, name: "contributors" as const }, heading: "facts · people by commits, as Buddy counted them", fields: [{ category: "commitMessages" as const, label: "people by commits", text: people.join("\n") }] }] : []),
  ];
}
