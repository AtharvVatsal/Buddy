import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeMemory, makeSession, project, renderApp } from "@/test/fakeApi";

const auth = makeMemory({
  id: "m-auth",
  category: "restriction",
  title: "Don't replace the JWT authentication",
  content: "Other services depend on its token format.\nAsk before touching src/auth.",
  reason: "Compatibility with legacy services",
  relatedFiles: ["src/auth/jwt.ts", "src/auth/gone.ts"],
  missingFiles: ["src/auth/gone.ts"],
  updatedAt: "2026-10-30T09:00:00.000Z",
});
const db = makeMemory({ id: "m-db", title: "Use PostgreSQL", content: "Relational constraints and transactions.", pinned: true });
const old = makeMemory({ id: "m-old", category: "known_issue", title: "Uploads time out", content: "Over 10 MB on staging.", status: "outdated", updatedAt: "2026-10-01T09:00:00.000Z" });
const shelved = makeMemory({ id: "m-arch", category: "architecture", title: "Old layering", content: "Superseded.", status: "archived", updatedAt: "2026-09-01T09:00:00.000Z" });

const callsTo = (calls: { method: string; url: string; body?: unknown }[], method: string, endsWith = "") =>
  calls.filter((c) => c.method === method && c.url.includes("/memories") && c.url.endsWith(endsWith));
const notes = () => screen.findByRole("region", { name: "Notes" });
const views = () => screen.findByRole("group", { name: "Views" });
/** The note's row: the button in its heading, whose name is its title (and state words). */
const row = async (title: RegExp | string) => within(await notes()).findByRole("button", { name: typeof title === "string" ? new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : title });

describe("the first note", () => {
  it("explains what notes are for and offers starting points", async () => {
    fakeApi([project]);
    renderApp("/memory");
    expect(await screen.findByRole("heading", { name: "This project's handbook is empty" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /a decision and why you made it/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /something agents must not change/i })).toBeInTheDocument();
    // nothing to search, filter or preview yet
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Views" })).not.toBeInTheDocument();
  });

  it("opens the form with the starter's kind preselected, saves, and opens the new note", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project]);
    renderApp("/memory");

    await user.click(await screen.findByRole("button", { name: /something agents must not change/i }));
    const dialog = await screen.findByRole("dialog", { name: "New note" });
    expect(within(dialog).getByLabelText("Kind")).toHaveValue("restriction");

    await user.type(within(dialog).getByLabelText("Title"), "Keep the billing schema");
    await user.type(within(dialog).getByLabelText("What should be remembered"), "Finance reads it directly.");
    await user.type(within(dialog).getByLabelText(/related files/i), "db/billing.sql, db/billing_views.sql");
    await user.click(within(dialog).getByRole("button", { name: "Save note" }));

    // the create hook refetches the list before the page opens the note, so the row is briefly closed
    const saved = await row("Keep the billing schema");
    await waitFor(() => expect(saved).toHaveAttribute("aria-expanded", "true"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(callsTo(calls, "POST").find((c) => !c.url.endsWith("similar"))).toMatchObject({
      body: { category: "restriction", title: "Keep the billing schema", content: "Finance reads it directly.", reason: "", relatedFiles: ["db/billing.sql", "db/billing_views.sql"] },
    });
  });

  it("keeps the form open and shows the server's message when saving fails", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /write the first note/i }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title"), "bad title");
    await user.type(within(dialog).getByLabelText("What should be remembered"), "x");
    await user.click(within(dialog).getByRole("button", { name: "Save note" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Title is limited to 200 characters");
  });

  it("disables saving until a title and some text are entered", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /write the first note/i }));
    const save = await screen.findByRole("button", { name: "Save note" });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText("Title"), "T");
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText("What should be remembered"), "C");
    expect(save).toBeEnabled();
  });
});

describe("reading the handbook", () => {
  it("groups active notes into chapters, restrictions first, and opens one in place", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db, old, shelved]);
    renderApp("/memory");

    const book = await notes();
    const chapters = within(book).getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(chapters).toEqual(["Restrictions", "Decisions"]);
    expect(within(book).queryByText("Uploads time out")).not.toBeInTheDocument(); // outdated: not in All active
    expect(within(book).queryByText("Old layering")).not.toBeInTheDocument(); // archived

    const title = await row("Don't replace the JWT authentication");
    expect(title).toHaveAttribute("aria-expanded", "false");
    await user.click(title);
    expect(title).toHaveAttribute("aria-expanded", "true");
    const entry = screen.getByRole("article", { name: "Don't replace the JWT authentication" });
    expect(within(entry).getByText(/Other services depend on its token format\./)).toBeInTheDocument();
    expect(within(entry).getByText("Compatibility with legacy services")).toBeInTheDocument();
    expect(within(entry).getByRole("complementary", { name: "Where it came from" })).toHaveTextContent("Written by you");

    // clicking the open title closes it again
    await user.click(title);
    expect(title).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("article", { name: "Don't replace the JWT authentication" })).not.toBeInTheDocument();
  });

  it("moves through the notes with the arrow keys, across chapters, opening each one, and Esc closes it", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db]);
    renderApp("/memory");

    await user.click(await row("Don't replace the JWT authentication"));
    await user.keyboard("{ArrowDown}");
    const pg = await row("Use PostgreSQL");
    expect(pg).toHaveFocus();
    expect(pg).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowUp}");
    expect(await row("Don't replace the JWT authentication")).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");
    expect(await row("Don't replace the JWT authentication")).toHaveAttribute("aria-expanded", "false");
    expect(await row("Don't replace the JWT authentication")).toHaveFocus();
  });

  it("warns when related files have disappeared and offers to mark the note outdated", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth]);
    renderApp("/memory?m=m-auth");

    expect(await screen.findByText("This note may be out of date")).toBeInTheDocument();
    expect(screen.getByText("not in the index")).toBeInTheDocument();
    expect(screen.getAllByText("1 file missing").length).toBeGreaterThan(0);
    expect(screen.getByRole("complementary", { name: "Where it came from" })).toHaveTextContent("1 of 2 files isn't in the latest index");

    await user.click(screen.getByRole("button", { name: "Mark as outdated" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ status: "outdated" }));
  });

  it("names the new file when the history shows a related file was renamed", async () => {
    const moved = makeMemory({ id: "m-moved", title: "Rounding stays in one file", content: "x", relatedFiles: ["src/utils.ts"], missingFiles: ["src/utils.ts"], movedFiles: [{ from: "src/utils.ts", to: "src/format.ts" }] });
    fakeApi([project], {}, [moved]);
    renderApp("/memory?m=m-moved");

    expect(await screen.findByText("This note may be out of date")).toBeInTheDocument();
    expect(screen.getByText("A file it refers to was renamed.")).toBeInTheDocument();
    expect(screen.getByText("renamed to src/format.ts")).toBeInTheDocument();
    expect(screen.queryByText("not in the index")).not.toBeInTheDocument();
    expect(screen.getAllByText("1 file renamed").length).toBeGreaterThan(0);
  });

  it("switches views with the counts the summary keeps, asking the API for each view's notes", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth, db, old, shelved]);
    renderApp("/memory");

    const v = await views();
    expect(within(v).getByRole("button", { name: /all active\s*2/i })).toHaveAttribute("aria-pressed", "true");
    expect(within(v).getByRole("button", { name: /outdated\s*1/i })).toBeInTheDocument();
    expect(within(v).getByRole("button", { name: /archived\s*1/i })).toBeInTheDocument();
    expect(within(v).getByRole("button", { name: /pinned\s*1/i })).toBeInTheDocument();

    await user.click(within(v).getByRole("button", { name: /archived/i }));
    expect(await within(await notes()).findByText("Old layering")).toBeInTheDocument();
    expect(within(await notes()).queryByText("Use PostgreSQL")).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.includes("status=archived"))).toBe(true);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Archived");

    await user.click(within(v).getByRole("button", { name: /pinned/i }));
    expect(await within(await notes()).findByText("Use PostgreSQL")).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes("pinned=true"))).toBe(true);
  });

  it("filters by kind without asking the API again, counting each kind in the view", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth, db]);
    renderApp("/memory");
    await row("Use PostgreSQL");
    const kinds = screen.getByRole("group", { name: "Kinds" });
    expect(within(kinds).getByRole("button", { name: /restrictions\s*1/i })).toBeInTheDocument();
    const before = calls.length;

    await user.click(within(kinds).getByRole("button", { name: /restrictions/i }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Notes" })).queryByText("Use PostgreSQL")).not.toBeInTheDocument());
    expect(screen.getByText("Don't replace the JWT authentication")).toBeInTheDocument();
    expect(calls.slice(before).filter((c) => c.url.includes("/memories?"))).toHaveLength(0);

    // the phone menu does the same
    await user.selectOptions(screen.getByLabelText("Filter by kind"), "");
    expect(await row("Use PostgreSQL")).toBeInTheDocument();
  });

  it("shows a note opened from a link even when the view doesn't hold it, and offers its view", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [db, shelved]);
    renderApp("/memory?m=m-arch");
    expect(await screen.findByRole("article", { name: "Old layering" })).toBeInTheDocument();
    expect(screen.getByText(/isn't in All active: it's archived/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show Archived" }));
    expect(await row("Old layering")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Archived");
  });
});

describe("searching", () => {
  it("searches as you type, highlights matches without rendering HTML, and can be cleared", async () => {
    const user = userEvent.setup();
    const hostile = makeMemory({ id: "m-x", title: "Template notes", content: "Never inject <img src=x onerror=alert(1)> into pages" });
    const { calls } = fakeApi([project], {}, [auth, db, hostile]);
    renderApp("/memory");
    await row("Use PostgreSQL");

    await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "inject");
    const book = await notes();
    await waitFor(() => expect(within(book).getAllByRole("button", { name: /./ }).filter((b) => b.hasAttribute("data-row"))).toHaveLength(1));
    expect(screen.getByText("1 note matches “inject”")).toBeInTheDocument();

    const mark = within(book).getByText("inject", { selector: "mark" });
    expect(mark).toBeInTheDocument();
    expect(book.querySelector("img")).toBeNull(); // the "<img …>" text is displayed, not parsed
    expect(book).toHaveTextContent("<img src=x onerror=alert(1)>");

    const searches = calls.filter((c) => c.method === "GET" && c.url.includes("q="));
    expect(searches.length).toBeLessThan(6); // debounced
    expect(searches.at(-1)!.url).toContain("q=inject");

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await row("Use PostgreSQL")).toBeInTheDocument();
  });

  it("says so when nothing matches and offers to clear the filters", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db]);
    renderApp("/memory");
    await row("Use PostgreSQL");

    await user.type(screen.getByRole("searchbox"), "zzzz");
    expect(await screen.findByRole("heading", { name: "No notes match “zzzz”" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await row("Use PostgreSQL")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });

  it("focuses the search with /, and Esc in the search clears it", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db]);
    renderApp("/memory");
    await row("Use PostgreSQL");
    await user.keyboard("/");
    const box = screen.getByRole("searchbox");
    expect(box).toHaveFocus();
    expect(box).toHaveValue("");
    await user.type(box, "post");
    await user.keyboard("{Escape}");
    expect(box).toHaveValue("");
  });
});

describe("changing a note", () => {
  it("pins and unpins without touching other fields", async () => {
    const user = userEvent.setup();
    const { calls, memories } = fakeApi([project], {}, [auth]);
    renderApp("/memory?m=m-auth");
    await user.click(await screen.findByRole("button", { name: "Pin" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ pinned: true }));
    await waitFor(() => expect(memories[0]!.pinned).toBe(true));
    expect(await screen.findByRole("button", { name: "Unpin" })).toBeInTheDocument();
  });

  it("archives a note and keeps it open, then restores it", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ status: "archived" }));
    // still open although All active no longer lists it
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Use PostgreSQL" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[1]?.body).toEqual({ status: "active" }));
  });

  it("marks a note outdated and back", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Mark outdated" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ status: "outdated" }));
    await user.click(await screen.findByRole("button", { name: "Still accurate" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[1]?.body).toEqual({ status: "active" }));
  });

  it("edits a note through the same form", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Edit" }));

    const dialog = await screen.findByRole("dialog", { name: "Edit note" });
    const title = within(dialog).getByLabelText("Title");
    expect(title).toHaveValue("Use PostgreSQL");
    await user.clear(title);
    await user.type(title, "Use PostgreSQL 16");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("article", { name: "Use PostgreSQL 16" })).toBeInTheDocument();
    expect(callsTo(calls, "PATCH")[0]?.body).toMatchObject({ title: "Use PostgreSQL 16", content: "Relational constraints and transactions." });
  });

  it("asks before deleting, and deleting is permanent", async () => {
    const user = userEvent.setup();
    const { calls, memories } = fakeApi([project], {}, [db, auth]);
    renderApp("/memory?m=m-db");

    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this note?" });
    expect(dialog).toHaveTextContent("can't be undone");

    await user.click(within(dialog).getByRole("button", { name: "Keep note" }));
    expect(callsTo(calls, "DELETE")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    await waitFor(() => expect(callsTo(calls, "DELETE")).toHaveLength(1));
    await waitFor(() => expect(memories.map((m) => m.id)).toEqual(["m-auth"]));
    // the note closes rather than turning into "no longer exists" (in jsdom the fake's refetch can land a tick
    // before the mutation settles, so wait for the end state)
    await waitFor(() => expect(screen.queryByRole("article")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText("This note no longer exists")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Don.t replace the JWT authentication/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("handles a note link that no longer exists", async () => {
    fakeApi([project], {}, [db]);
    renderApp("/memory?m=ghost");
    expect(await screen.findByRole("heading", { name: "This note no longer exists" })).toBeInTheDocument();
  });
});

describe("provenance", () => {
  it("says how often a note reached agents and how it would reach the next one", async () => {
    const given = makeMemory({ id: "m-g", category: "restriction", title: "Hooks always exit 0", givenToAgents: { count: 3, lastAt: new Date(Date.now() - 2 * 86_400_000).toISOString() } });
    fakeApi([project], {}, [given]);
    renderApp("/memory?m=m-g");
    const margin = await screen.findByRole("complementary", { name: "Where it came from" });
    expect(margin).toHaveTextContent("Given to agents 3 times");
    expect(margin).toHaveTextContent("Last 2 days ago");
    expect(margin).toHaveTextContent(/session briefing/);
    expect(margin).toHaveTextContent("Commits aren't linked");
  });

  it("links an agent's suggestion to the recorded session it came from, only when that session lists it", async () => {
    const sug = makeMemory({ id: "m-s", verified: false, sourceAgent: "claude-code", sourceSession: "ext-1", title: "Refund rounding", createdAt: "2026-10-31T09:05:00.000Z" });
    const s1 = makeSession({ id: "s1" });
    fakeApi([project], {}, [sug], {
      sessions: [s1],
      details: { s1: { session: s1, events: [], suggestedMemories: [{ id: "m-s", title: "Refund rounding", category: "decision", verified: false }], deliveries: [], truncated: false } },
    });
    renderApp("/memory?m=m-s");
    const margin = await screen.findByRole("complementary", { name: "Where it came from" });
    expect(margin).toHaveTextContent("Suggested by Claude Code");
    expect(await within(margin).findByRole("link", { name: /open the session/i })).toHaveAttribute("href", "/sessions?s=s1");
  });

  it("says when no recorded session can be matched, instead of guessing one", async () => {
    const sug = makeMemory({ id: "m-s", verified: false, sourceAgent: "claude-code", sourceSession: "ext-1", title: "Refund rounding", createdAt: "2026-10-31T09:05:00.000Z" });
    const s1 = makeSession({ id: "s1" }); // same time, but its detail doesn't list the note
    fakeApi([project], {}, [sug], { sessions: [s1] });
    renderApp("/memory?m=m-s");
    const margin = await screen.findByRole("complementary", { name: "Where it came from" });
    expect(await within(margin).findByText(/no session Buddy recorded before then lists it/i)).toBeInTheDocument();
    expect(within(margin).queryByRole("link", { name: /open the session/i })).not.toBeInTheDocument();
  });
});

describe("avoiding duplicates", () => {
  it("points at an existing note with the same title and lets the user open it instead", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [db]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /new note/i }));

    const dialog = await screen.findByRole("dialog", { name: "New note" });
    await user.type(within(dialog).getByLabelText("Title"), "use postgresql");
    expect(await within(dialog).findByText("You already have a note with this title", {}, { timeout: 3000 })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Open it" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Use PostgreSQL" })).toBeInTheDocument();
  });

  it("does not warn about the note being edited", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("dialog", { name: "Edit note" });
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryByText(/already have a note/i)).not.toBeInTheDocument();
  });
});

describe("memory on the overview", () => {
  it("invites the first note when there are none", async () => {
    fakeApi([project]);
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Notes" });
    await waitFor(() => expect(section).toHaveTextContent(/0\s*notes/));
    expect(within(section).getByRole("link", { name: /add the first note/i })).toHaveAttribute("href", "/memory?new=1");
    expect(within(section).getByRole("link", { name: /suggest notes from your docs/i })).toHaveAttribute("href", "/memory?suggest=docs");
  });

  it("shows real counts and links to the latest notes", async () => {
    fakeApi([project], {}, [auth, db, old]);
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Notes" });
    await waitFor(() => expect(within(section).getByText("Use PostgreSQL")).toBeInTheDocument());
    expect(section).toHaveTextContent("2 active, 1 outdated, 1 pinned");
    expect(within(section).getByRole("link", { name: /use postgresql/i })).toHaveAttribute("href", "/memory?m=m-db");
    expect(within(section).queryByText("Uploads time out")).not.toBeInTheDocument();
  });

  it("opens the new-note form from the overview link", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/overview");
    await user.click(await screen.findByRole("link", { name: /add the first note/i }));
    expect(await screen.findByRole("dialog", { name: "New note" })).toBeInTheDocument();
  });
});
