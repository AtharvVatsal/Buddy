import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbCommits, kbIdentities, kbIdentityLinks, kbPeople } from "@buddy/database";
import { HistoryIngestService } from "../src/modules/intelligence/ingest";
import { resolvePeople } from "../src/modules/intelligence/people";
import { createTestApp, git, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let service: HistoryIngestService;
let dir: string;
let id: string;
beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "commit.gpgsign", "false");
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
  service = new HistoryIngestService(t.database.db, () => dir);
});
afterEach(async () => {
  await service.shutdown();
  await t.close();
});

function commitAs(name: string, email: string, message: string, files: Record<string, string> = {}, coauthors: string[] = []) {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  const body = coauthors.length ? `\n\n${coauthors.map((c) => `Co-authored-by: ${c}`).join("\n")}` : "";
  git(dir, "-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit", "-q", "--allow-empty", "-m", message + body);
}
async function collect() {
  service.start(id);
  await service.idle();
}
const db = () => t.database.db;
/** person display name → sorted "name <email> (source)" of everything linked to it */
function people(): Record<string, { bot: boolean; links: string[] }> {
  return Object.fromEntries(peopleList().map((p) => [p.name, { bot: p.bot, links: p.links }]));
}
function peopleList(): { name: string; bot: boolean; links: string[] }[] {
  const out: { name: string; bot: boolean; links: string[] }[] = [];
  const idents = new Map(db().select().from(kbIdentities).where(eq(kbIdentities.projectId, id)).all().map((i) => [i.id, i]));
  for (const p of db().select().from(kbPeople).where(eq(kbPeople.projectId, id)).all()) {
    const links = db()
      .select()
      .from(kbIdentityLinks)
      .where(eq(kbIdentityLinks.personId, p.id))
      .all()
      .map((l) => `${idents.get(l.identityId)!.name} <${idents.get(l.identityId)!.email}> (${l.source})`)
      .sort();
    out.push({ name: p.displayName, bot: p.isBot, links });
  }
  return out;
}

const emailOf = (link: string) => /<([^>]+)>/.exec(link)![1]!;

describe("who is who", () => {
  it("uses the repository's .mailmap to put several identities on one person", async () => {
    commitAs("Ada", "ada@old.example", "one", { "a.txt": "a" });
    commitAs("Ada Lovelace", "ada@new.example", "two", { ".mailmap": "Ada Lovelace <ada@new.example> Ada <ada@old.example>\n" });
    await collect();
    expect(people()).toEqual({
      "Ada Lovelace": { bot: false, links: ["Ada <ada@old.example> (mailmap)", "Ada Lovelace <ada@new.example> (own)"] },
    });
  });

  it("applies a .mailmap added later to identities it saw earlier", async () => {
    commitAs("Ada", "ada@old.example", "one", { "a.txt": "a" });
    commitAs("Ada Lovelace", "ada@new.example", "two");
    await collect();
    expect(Object.keys(people()).sort()).toEqual(["Ada", "Ada Lovelace"]);

    commitAs("Ada Lovelace", "ada@new.example", "three", { ".mailmap": "Ada Lovelace <ada@new.example> <ada@old.example>\n" });
    await collect();
    expect(people()).toEqual({
      "Ada Lovelace": { bot: false, links: ["Ada <ada@old.example> (mailmap)", "Ada Lovelace <ada@new.example> (own)"] },
    });
  });

  it("suggests, but never applies, a link for the same name or the same email name at another domain", async () => {
    commitAs("Bea Baker", "bea@home.example", "one", { "a.txt": "a" });
    commitAs("Bea Baker", "bea.baker@work.example", "two", { "b.txt": "b" });
    commitAs("Cy", "cy@home.example", "three", { "c.txt": "c" });
    commitAs("Cyrus", "cy@work.example", "four", { "d.txt": "d" });
    await collect();
    const p = peopleList();
    expect(p).toHaveLength(4); // nothing merged, not even Bea's two identities with the same name
    // which way a suggestion points is incidental; which identities it pairs is not
    const pairs = p
      .flatMap((x) => {
        const own = x.links.find((l) => l.endsWith("(own)"))!;
        return x.links.filter((l) => l.endsWith("(suggested)")).map((l) => [emailOf(own), emailOf(l)].sort().join(" + "));
      })
      .sort();
    expect(pairs).toEqual(["bea.baker@work.example + bea@home.example", "cy@home.example + cy@work.example"]);
  });

  it("keeps author and committer apart, and records co-authors as people", async () => {
    commitAs("Ada Lovelace", "ada@example.com", "Pair work", { "b.txt": "b" }, ["Bea Baker <bea@example.com>"]);
    // amending as someone else keeps the author and changes the committer
    git(dir, "-c", "user.name=Ci Server", "-c", "user.email=ci@example.com", "commit", "-q", "--amend", "--no-edit");
    await collect();

    expect(Object.keys(people()).sort()).toEqual(["Ada Lovelace", "Bea Baker", "Ci Server"]);
    const pair = db().select().from(kbCommits).where(eq(kbCommits.subject, "Pair work")).get()!;
    const ident = (iid: string | null) => db().select().from(kbIdentities).where(eq(kbIdentities.id, iid!)).get()!.name;
    expect([ident(pair.authorIdentityId), ident(pair.committerIdentityId)]).toEqual(["Ada Lovelace", "Ci Server"]);
  });

  it("marks well-known bot accounts", async () => {
    commitAs("dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com", "Bump a dependency", { "a.txt": "a" });
    commitAs("renovate", "bot@renovateapp.com", "Update deps", { "b.txt": "b" });
    commitAs("Ada Lovelace", "ada@example.com", "Real work", { "c.txt": "c" });
    // the identity GitHub commits as when a change is merged or edited in its web page
    commitAs("GitHub", "noreply@github.com", "Merge pull request #1 from ada/x", { "d.txt": "d" });
    await collect();
    const p = people();
    expect(p["dependabot[bot]"]!.bot).toBe(true);
    expect(p["renovate"]!.bot).toBe(true);
    expect(p["GitHub"]!.bot).toBe(true);
    expect(p["Ada Lovelace"]!.bot).toBe(false);
  });

  it("changes nothing when run again", async () => {
    commitAs("Ada", "ada@old.example", "one", { "a.txt": "a", ".mailmap": "Ada Lovelace <ada@new.example> <ada@old.example>\n" });
    commitAs("Bea Baker", "bea@home.example", "two");
    commitAs("Bea Baker", "bea@work.example", "three");
    await collect();
    const before = people();
    await collect();
    expect(people()).toEqual(before);
  });
  it("resolves thousands of identities without holding up other requests", async () => {
    // 2,500 commits by 2,500 different people, built in one go
    const lines: string[] = [];
    for (let k = 1; k <= 2500; k++) {
      const msg = `commit ${k}`;
      lines.push("commit refs/heads/main", `mark :${k}`, `author Person ${k} <p${k}@example.com> ${1_700_000_000 + k} +0000`, `committer Person ${k} <p${k}@example.com> ${1_700_000_000 + k} +0000`, `data ${msg.length}`, msg);
      if (k > 1) lines.push(`from :${k - 1}`);
      lines.push("");
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: lines.join("\n") });
    commitAs("Ada Lovelace", "ada@example.com", "one more");
    commitAs("Ada Lovelace", "ada@work.example", "from work");
    await collect();

    // the longest gap between ticks of a 5 ms interval, including any block right at the end
    let last = performance.now();
    let longest = 0;
    const ticker = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 5);
    await resolvePeople(db(), id, dir, () => crypto.randomUUID(), Date.now);
    await new Promise((r) => setTimeout(r, 30));
    clearInterval(ticker);
    expect(longest).toBeLessThan(1000);
    // still one person per identity, and the same-name pair is still suggested
    expect(db().select().from(kbPeople).where(eq(kbPeople.projectId, id)).all()).toHaveLength(2502);
    const suggested = db().select().from(kbIdentityLinks).where(eq(kbIdentityLinks.source, "suggested")).all();
    expect(suggested).toHaveLength(1);
    // building 2,500 commits with git is the slow part, and slower still when every test file runs at once; the
    // guarantee is the gap above, not the setup time
  }, 60_000);
});
