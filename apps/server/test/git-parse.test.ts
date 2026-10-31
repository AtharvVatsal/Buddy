import { describe, expect, it } from "vitest";
import { LOG_FORMAT, parseLog, parseStatusV2 } from "../src/modules/git/parse";

const nul = (...parts: string[]) => parts.join("\0") + "\0";

describe("parseStatusV2", () => {
  it("reads branch, head and counts each change kind", () => {
    const out = nul(
      "# branch.oid abc123",
      "# branch.head main",
      "1 M. N... 100644 100644 100644 aaa bbb staged.txt",
      "1 .M N... 100644 100644 100644 aaa bbb unstaged.txt",
      "1 MM N... 100644 100644 100644 aaa bbb both.txt",
      "u UU N... 100644 100644 100644 100644 a b c conflict.txt",
      "? new.txt",
      "? other.txt",
    );
    const parsed = parseStatusV2(out);
    expect(parsed.branch).toBe("main");
    expect(parsed.headOid).toBe("abc123");
    expect(parsed.detached).toBe(false);
    expect(parsed.changes).toEqual({ staged: 2, unstaged: 2, untracked: 2, conflicted: 1 });
  });

  it("skips the extra original-path token after a rename entry", () => {
    const out = nul(
      "# branch.oid abc",
      "# branch.head main",
      "2 R. N... 100644 100644 100644 aaa bbb R100 new-name.txt",
      "old-name.txt",
      "? untracked.txt",
    );
    expect(parseStatusV2(out).changes).toEqual({ staged: 1, unstaged: 0, untracked: 1, conflicted: 0 });
  });

  it("handles detached HEAD and a repository with no commits", () => {
    const detached = parseStatusV2(nul("# branch.oid abc", "# branch.head (detached)"));
    expect(detached.detached).toBe(true);
    expect(detached.branch).toBeNull();

    const empty = parseStatusV2(nul("# branch.oid (initial)", "# branch.head main"));
    expect(empty.headOid).toBeNull();
    expect(empty.branch).toBe("main");
  });
});

describe("parseLog", () => {
  it("parses records and keeps subjects containing odd characters", () => {
    expect(LOG_FORMAT).toContain("%x1e");
    const out =
      ["h1", "s1", "Ada", "2026-10-31T10:00:00+05:30", "fix: handle | pipes"].join("\x1f") + "\x1e\n" +
      ["h2", "s2", "Bob", "2026-10-30T09:00:00+00:00", "feat: add thing"].join("\x1f") + "\x1e\n";
    const commits = parseLog(out);
    expect(commits).toHaveLength(2);
    expect(commits[0]).toEqual({
      hash: "h1",
      shortHash: "s1",
      author: "Ada",
      date: "2026-10-31T10:00:00+05:30",
      subject: "fix: handle | pipes",
    });
  });

  it("ignores malformed records instead of throwing", () => {
    expect(parseLog("garbage\x1e\n\x1e")).toEqual([]);
    expect(parseLog("")).toEqual([]);
  });
});
