import { and, eq, inArray, sql } from "drizzle-orm";
import { kbCommits, kbIdentities, kbIdentityLinks, kbPeople, type BuddyDb } from "@buddy/database";
import { runGit } from "../git/run-git";

/**
 * Who is who. Git records a name and email per commit; one person often has several. Order of trust:
 *   1. the developer's own confirmation ("confirmed" links are never changed here);
 *   2. the repository's .mailmap, resolved by Git itself (`git check-mailmap`), for every identity on every run, so a
 *      .mailmap added later also applies to identities seen earlier;
 *   3. Buddy's suggestions (same name, or the same email name at another domain) — recorded, never applied.
 */

const KNOWN_BOTS = new Set(["dependabot", "renovate", "renovate-bot", "github-actions", "greenkeeper", "snyk-bot", "pre-commit-ci", "allcontributors"]);
const GENERIC_LOCAL_PARTS = new Set(["noreply", "no-reply", "info", "admin", "root", "git", "dev", "me", "mail", "contact", "hello", "team", "support", "user", "test", "bot"]);

export function looksLikeBot(name: string, email: string): boolean {
  const n = name.trim().toLowerCase();
  // GitHub's own identity for changes merged or edited in its web page ("web-flow"): a tool, not a contributor
  if (email.trim().toLowerCase() === "noreply@github.com") return true;
  return /\[bot\]/i.test(name) || /\[bot\]@/i.test(email) || KNOWN_BOTS.has(n) || KNOWN_BOTS.has(n.replace(/\s+/g, "-"));
}

/** "12345+ada@users.noreply.github.com" and "Ada.L@x" → "ada", "ada.l"; null when too generic to mean anything. */
function emailName(email: string): string | null {
  const local = email.toLowerCase().split("@")[0] ?? "";
  const name = local.replace(/^\d+\+/, "");
  return name.length >= 2 && !GENERIC_LOCAL_PARTS.has(name) ? name : null;
}
const normalName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const key = (name: string, email: string) => `${name}\u0000${email}`;

/** Canonical "name <email>" per identity, from Git's own .mailmap handling. Falls back to the identity itself. */
async function canonicalNames(root: string, idents: { name: string; email: string }[]): Promise<Map<string, { name: string; email: string }>> {
  const out = new Map<string, { name: string; email: string }>();
  for (let i = 0; i < idents.length; i += 100) {
    const batch = idents.slice(i, i + 100);
    const r = await runGit(root, ["check-mailmap", ...batch.map((x) => `${x.name} <${x.email}>`)]);
    const lines = r.ok ? r.stdout.split("\n").filter(Boolean) : [];
    batch.forEach((x, n) => {
      const m = /^(.*?) ?<([^<>]*)>$/.exec(lines[n] ?? "");
      out.set(key(x.name, x.email), m ? { name: m[1] || x.name, email: m[2]! } : x);
    });
  }
  return out;
}

export async function resolvePeople(db: BuddyDb, projectId: string, root: string, newId: () => string, clock: () => number): Promise<void> {
  const identities = db.select().from(kbIdentities).where(eq(kbIdentities.projectId, projectId)).all();
  if (identities.length === 0) return;
  const canonical = await canonicalNames(root, identities);
  const now = clock();

  db.transaction(() => {
    const byKey = new Map(identities.map((i) => [key(i.name, i.email), i.id]));
    const identityId = (name: string, email: string) => {
      let id = byKey.get(key(name, email));
      if (!id) {
        id = newId();
        db.insert(kbIdentities).values({ id, projectId, name, email }).run();
        byKey.set(key(name, email), id);
      }
      return id;
    };
    const links = () => db.select().from(kbIdentityLinks).innerJoin(kbPeople, eq(kbIdentityLinks.personId, kbPeople.id)).where(eq(kbPeople.projectId, projectId)).all();
    const confirmed = new Set(links().filter((l) => l.kb_identity_links.source === "confirmed").map((l) => l.kb_identity_links.identityId));

    // every canonical identity has a person, through an "own" link
    const personOf = new Map<string, string>(); // canonical identity id → person id
    for (const l of links()) if (l.kb_identity_links.source === "own") personOf.set(l.kb_identity_links.identityId, l.kb_identity_links.personId);
    const ensurePerson = (canonicalId: string, name: string) => {
      let person = personOf.get(canonicalId);
      if (!person) {
        person = newId();
        db.insert(kbPeople).values({ id: person, projectId, displayName: name, isBot: false, createdAt: now }).run();
        db.insert(kbIdentityLinks).values({ identityId: canonicalId, personId: person, source: "own", createdAt: now }).run();
        personOf.set(canonicalId, person);
      }
      return person;
    };

    for (const ident of identities) {
      if (confirmed.has(ident.id)) continue;
      const c = canonical.get(key(ident.name, ident.email)) ?? ident;
      const canonicalId = identityId(c.name, c.email);
      const person = ensurePerson(canonicalId, c.name);
      if (canonicalId === ident.id) continue;
      // mapped elsewhere by .mailmap: drop its own person and earlier mapping, link it to the canonical one
      db.delete(kbIdentityLinks).where(and(eq(kbIdentityLinks.identityId, ident.id), inArray(kbIdentityLinks.source, ["own", "mailmap"]))).run();
      personOf.delete(ident.id);
      // an earlier suggestion for the same pair becomes the .mailmap link
      db.insert(kbIdentityLinks)
        .values({ identityId: ident.id, personId: person, source: "mailmap", createdAt: now })
        .onConflictDoUpdate({ target: [kbIdentityLinks.identityId, kbIdentityLinks.personId], set: { source: "mailmap" } })
        .run();
    }

    // people nothing belongs to any more (their identity was mapped onto someone else)
    const people = db.select().from(kbPeople).where(eq(kbPeople.projectId, projectId)).all();
    const all = links();
    const linked = new Set(all.filter((l) => l.kb_identity_links.source !== "suggested").map((l) => l.kb_identity_links.personId));
    for (const p of people) if (!linked.has(p.id)) db.delete(kbPeople).where(eq(kbPeople.id, p.id)).run();

    // bots, and suggestions between the people that remain
    const identsById = new Map(db.select().from(kbIdentities).where(eq(kbIdentities.projectId, projectId)).all().map((i) => [i.id, i]));
    const remaining = links().filter((l) => l.kb_identity_links.source !== "suggested");
    const members = new Map<string, { name: string; email: string }[]>();
    for (const l of remaining) {
      const i = identsById.get(l.kb_identity_links.identityId);
      if (i) members.set(l.kb_identity_links.personId, [...(members.get(l.kb_identity_links.personId) ?? []), i]);
    }
    for (const [person, idents] of members) {
      const bot = idents.some((i) => looksLikeBot(i.name, i.email));
      db.update(kbPeople).set({ isBot: bot }).where(eq(kbPeople.id, person)).run();
    }

    const firstSeen = new Map(
      db
        .select({ identityId: kbCommits.authorIdentityId, first: sql<number>`min(${kbCommits.authoredAt})` })
        .from(kbCommits)
        .where(eq(kbCommits.projectId, projectId))
        .groupBy(kbCommits.authorIdentityId)
        .all()
        .map((r) => [r.identityId, r.first]),
    );
    const own = [...personOf.entries()]
      .map(([identityId, person]) => ({ identityId, person, ident: identsById.get(identityId)! }))
      .filter((o) => o.ident && members.has(o.person) && !members.get(o.person)!.some((i) => looksLikeBot(i.name, i.email)))
      // older people first, so a suggestion points from the newer identity to the person seen first
      .sort((a, b) => (firstSeen.get(a.identityId) ?? Infinity) - (firstSeen.get(b.identityId) ?? Infinity) || a.ident.email.localeCompare(b.ident.email));
    // identities that share a name or an email name, grouped: comparing every pair took ~10 s on Django's 3,400 people
    const alike = new Map<string, typeof own>();
    for (const o of own) {
      const mail = emailName(o.ident.email);
      for (const k of [`name:${normalName(o.ident.name)}`, ...(mail === null ? [] : [`mail:${mail}`])]) {
        const group = alike.get(k);
        if (group) group.push(o);
        else alike.set(k, [o]);
      }
    }
    for (const group of alike.values()) {
      // groups keep the order of `own`, so a suggestion still points from the newer identity to the person seen first
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]!;
          const b = group[j]!;
          if (a.person !== b.person) db.insert(kbIdentityLinks).values({ identityId: b.identityId, personId: a.person, source: "suggested", createdAt: now }).onConflictDoNothing().run();
        }
      }
    }
  });
}

export interface IdentityPerson {
  personId: string;
  name: string;
  bot: boolean;
}

// which link names a person: the developer's confirmation first, then .mailmap, then the identity itself
const LINK_RANK: Record<string, number> = { confirmed: 0, mailmap: 1, own: 2 };

/** Identity id → the person it belongs to (never through a mere suggestion). */
export function personByIdentity(db: BuddyDb, projectId: string): Map<string, IdentityPerson> {
  const rows = db
    .select({ identityId: kbIdentityLinks.identityId, source: kbIdentityLinks.source, personId: kbPeople.id, name: kbPeople.displayName, bot: kbPeople.isBot })
    .from(kbIdentityLinks)
    .innerJoin(kbPeople, eq(kbPeople.id, kbIdentityLinks.personId))
    .where(and(eq(kbPeople.projectId, projectId), inArray(kbIdentityLinks.source, ["own", "mailmap", "confirmed"])))
    .all()
    .sort((a, b) => LINK_RANK[a.source]! - LINK_RANK[b.source]!);
  const out = new Map<string, IdentityPerson>();
  for (const r of rows) if (!out.has(r.identityId)) out.set(r.identityId, { personId: r.personId, name: r.name, bot: r.bot });
  return out;
}
