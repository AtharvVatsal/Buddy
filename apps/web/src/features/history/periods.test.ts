import { describe, expect, it } from "vitest";
import type { CommitDetail } from "@buddy/shared";
import { makeCommitDetail, makeMilestone } from "@/test/fakeHistory";
import { endsText, everyCommitKnown, groupMarks, periodParam, placeLabels, quietAfter, walkLine } from "./periods";

/** A main line a ← b ← c ← d ← e (e newest), each commit's first parent the one before. */
const line = (shas: string[]): Record<string, CommitDetail> =>
  Object.fromEntries(shas.map((sha, i) => [sha, makeCommitDetail({ sha, subject: `commit ${sha}`, parents: i === 0 ? [] : [shas[i - 1]!, ...(sha === "d" ? ["side"] : [])] })]));

describe("walkLine", () => {
  const commits = line(["a", "b", "c", "d", "e"]);
  const get = async (sha: string) => {
    const c = commits[sha];
    if (!c) throw new Error(`no ${sha}`);
    return c;
  };

  it("follows first parents from the newest commit back to the period's first", async () => {
    const step = await walkLine(get, "e", "b", 20);
    expect(step.commits.map((c) => c.commit.sha)).toEqual(["e", "d", "c", "b"]);
    expect(step.next).toBeNull();
    expect(step.failed).toBeNull();
  });

  it("stops at the limit and says where to carry on", async () => {
    const step = await walkLine(get, "e", "a", 2);
    expect(step.commits.map((c) => c.commit.sha)).toEqual(["e", "d"]);
    expect(step.next).toBe("c");
    expect((await walkLine(get, step.next!, "a", 2)).commits.map((c) => c.commit.sha)).toEqual(["c", "b"]);
  });

  it("ends at a root commit even if the first commit wasn't met", async () => {
    const step = await walkLine(get, "c", "zzz", 20);
    expect(step.commits.map((c) => c.commit.sha)).toEqual(["c", "b", "a"]);
    expect(step.next).toBeNull();
  });

  it("keeps what it read when a commit can't be read, and says where to try again", async () => {
    const step = await walkLine(async (sha) => (sha === "c" ? Promise.reject(new Error("gone")) : get(sha)), "e", "a", 20);
    expect(step.commits.map((c) => c.commit.sha)).toEqual(["e", "d"]);
    expect(step.next).toBe("c");
    expect(step.failed).toBe("gone");
  });
});

describe("everyCommitKnown", () => {
  it("is true only when the checkout's newest commits are the whole collected history", () => {
    expect(everyCommitKnown(3, [1, 2, 3])).toBe(true);
    expect(everyCommitKnown(4, [1, 2, 3])).toBe(false);
    // the checkout moved past the collection: not the same set
    expect(everyCommitKnown(3, [1, 2, 3, 4])).toBe(false);
    expect(everyCommitKnown(0, [])).toBe(false);
  });
});

/** No two placed boxes on the same row overlap (with `gap` between), and every box is inside 0..width. */
function expectTidy(boxes: { left: number; width: number; row: number }[], width: number, gap: number) {
  for (const b of boxes) {
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.left + b.width).toBeLessThanOrEqual(width);
  }
  for (const a of boxes)
    for (const b of boxes) if (a !== b && a.row === b.row) expect(a.left + a.width + gap <= b.left || b.left + b.width + gap <= a.left).toBe(true);
}

describe("placeLabels", () => {
  it("places labels for commits hours apart on a phone-width timeline: inside it, apart, each over its dot", () => {
    // sprig at 390px: three commits, two of them 2.5 hours apart, near the right end of a 266px plot
    const items = [
      { x: 152, width: 85 },
      { x: 157, width: 140 },
      { x: 238, width: 170 },
    ];
    const placed = placeLabels(items, 266, 3, 8);
    expect(placed).not.toBeNull();
    const boxes = placed!.map((p, i) => ({ ...p, width: items[i]!.width }));
    expectTidy(boxes, 266, 8);
    boxes.forEach((b, i) => {
      expect(b.left).toBeLessThanOrEqual(items[i]!.x);
      expect(b.left + b.width).toBeGreaterThanOrEqual(items[i]!.x);
    });
  });

  it("never lets a leader line run through a label on a lower row", () => {
    // the first label takes row 0 across x 100..300; the second dot sits under it, so its label must go up a row
    // and the third, placed at row 0 to the right, must not sit across the second one's leader
    const items = [
      { x: 100, width: 200 },
      { x: 200, width: 60 },
      { x: 330, width: 120 },
    ];
    const placed = placeLabels(items, 600, 3, 8)!;
    placed.forEach((p, i) =>
      placed.forEach((q, j) => {
        if (q.row < p.row) expect(items[i]!.x < q.left || items[i]!.x > q.left + items[j]!.width).toBe(true);
      }),
    );
  });

  it("gives up when the labels can't all fit, rather than overlap them or push them out", () => {
    expect(placeLabels(Array.from({ length: 4 }, () => ({ x: 100, width: 120 })), 266, 3, 8)).toBeNull();
    expect(placeLabels([{ x: 10, width: 300 }], 266, 3, 8)).toBeNull();
  });
});

describe("groupMarks", () => {
  it("numbers commits made minutes apart, merging only marks that can't sit apart, and loses none", () => {
    // six commits within ten minutes: on a 266px plot spanning a week they are less than a pixel apart
    const xs = [200, 200.2, 200.4, 200.6, 200.8, 201];
    const groups = groupMarks(xs, (label) => label.length * 8 + 10, 266, 3, 6);
    expect(groups.flatMap((g) => Array.from({ length: g.last - g.first + 1 }, (_, k) => g.first + k))).toEqual([0, 1, 2, 3, 4, 5]);
    expectTidy(groups, 266, 6);
    for (const g of groups) expect(g.label).toBe(g.first === g.last ? String(g.first + 1) : `${g.first + 1}–${g.last + 1}`);
  });

  it("keeps marks apart as single numbers when there is room", () => {
    const groups = groupMarks([10, 120, 250], (label) => label.length * 8 + 10, 266, 3, 6);
    expect(groups.map((g) => g.label)).toEqual(["1", "2", "3"]);
  });
});

describe("periodParam", () => {
  const list = [makeMilestone(), makeMilestone({ id: "n2", index: 2 })];
  it("reads ?period=N, and falls back to the latest period", () => {
    expect(periodParam(list, "1")?.id).toBe("n1");
    expect(periodParam(list, null)?.id).toBe("n2");
    expect(periodParam(list, "9")?.id).toBe("n2");
    expect(periodParam(list, "x")?.id).toBe("n2");
    expect(periodParam([], "1")).toBeNull();
  });
});

describe("what ended a period", () => {
  it("groups versions by number and names tags", () => {
    const m = makeMilestone({
      ends: [
        { kind: "tag", name: "v0.1.0", label: "observed" },
        { kind: "changelog", version: "0.1.0", path: "CHANGELOG.md", label: "documented" },
        { kind: "version", version: "0.1.0", path: "package.json", label: "documented" },
      ],
    });
    expect(endsText(m)).toEqual([
      { text: "Tag v0.1.0", label: "observed" },
      { text: "Version 0.1.0 in CHANGELOG.md and package.json", label: "documented" },
    ]);
  });

  it("counts quiet days from a pause, or from a long enough gap before the next period", () => {
    expect(quietAfter(makeMilestone({ ends: [{ kind: "pause", days: 40, label: "observed" }] }), undefined)).toBe(40);
    expect(quietAfter(makeMilestone({ ends: [] }), makeMilestone({ startedAt: "2026-12-09T18:00:00.000Z" }))).toBe(38);
    expect(quietAfter(makeMilestone({ ends: [] }), makeMilestone({ startedAt: "2026-11-03T18:00:00.000Z" }))).toBeNull();
  });
});
