import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeMemory, project, renderApp } from "@/test/fakeApi";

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

describe("the first memory", () => {
  it("explains what memories are and offers starting points", async () => {
    fakeApi([project]);
    renderApp("/memory");
    expect(await screen.findByRole("heading", { name: "Nothing remembered yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /a decision and why you made it/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /something agents must not change/i })).toBeInTheDocument();
    // The toolbar and "New memory" button only appear once there is something to manage.
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("opens the form with the starter's kind preselected, saves, and shows the new memory", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project]);
    renderApp("/memory");

    await user.click(await screen.findByRole("button", { name: /something agents must not change/i }));
    const dialog = await screen.findByRole("dialog", { name: "New memory" });
    expect(within(dialog).getByLabelText("Kind")).toHaveValue("restriction");

    await user.type(within(dialog).getByLabelText("Title"), "Keep the billing schema");
    await user.type(within(dialog).getByLabelText("What should be remembered"), "Finance reads it directly.");
    await user.type(within(dialog).getByLabelText(/related files/i), "db/billing.sql, db/billing_views.sql");
    await user.click(within(dialog).getByRole("button", { name: "Save memory" }));

    expect(await screen.findByRole("heading", { level: 2, name: "Keep the billing schema" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(callsTo(calls, "POST").find((c) => !c.url.endsWith("similar"))).toMatchObject({
      body: { category: "restriction", title: "Keep the billing schema", content: "Finance reads it directly.", reason: "", relatedFiles: ["db/billing.sql", "db/billing_views.sql"] },
    });
    // Saved and selected, and the list now shows it.
    expect(within(screen.getByRole("list", { name: "Memories" })).getByText("Keep the billing schema")).toBeInTheDocument();
  });

  it("keeps the form open and shows the server's message when saving fails", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /write the first memory/i }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title"), "bad title");
    await user.type(within(dialog).getByLabelText("What should be remembered"), "x");
    await user.click(within(dialog).getByRole("button", { name: "Save memory" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Title is limited to 200 characters");
  });

  it("disables saving until a title and some text are entered", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /write the first memory/i }));
    const save = await screen.findByRole("button", { name: "Save memory" });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText("Title"), "T");
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText("What should be remembered"), "C");
    expect(save).toBeEnabled();
  });
});

describe("browsing memories", () => {
  it("lists active memories with pinned first, and reads one in the detail pane", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db, old, shelved]);
    renderApp("/memory");

    const list = await screen.findByRole("list", { name: "Memories" });
    const titles = within(list).getAllByRole("button").map((b) => b.textContent ?? "");
    expect(titles[0]).toContain("Use PostgreSQL"); // pinned
    expect(titles[1]).toContain("Don't replace the JWT authentication");
    expect(within(list).queryByText("Uploads time out")).not.toBeInTheDocument(); // outdated, not in the Active view
    expect(screen.getByText("Select a memory to read it.")).toBeInTheDocument();

    await user.click(within(list).getByText("Don't replace the JWT authentication"));
    expect(await screen.findByRole("heading", { level: 2, name: "Don't replace the JWT authentication" })).toBeInTheDocument();
    const detail = screen.getByRole("article");
    expect(within(detail).getByText(/Other services depend on its token format\./)).toBeInTheDocument();
    expect(within(detail).getByText("Compatibility with legacy services")).toBeInTheDocument();
    expect(within(detail).getByText("Added by you", { exact: false })).toBeInTheDocument();
  });

  it("moves through the list with the arrow keys, opening each note it lands on", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db]);
    renderApp("/memory");
    const list = await screen.findByRole("list", { name: "Memories" });

    await user.click(within(list).getByText("Use PostgreSQL"));
    expect(await screen.findByRole("heading", { level: 2, name: "Use PostgreSQL" })).toBeInTheDocument();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("heading", { level: 2, name: "Don't replace the JWT authentication" })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: /Don't replace the JWT authentication/ })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(await screen.findByRole("heading", { level: 2, name: "Use PostgreSQL" })).toBeInTheDocument();
  });

  it("warns when related files have disappeared and offers to mark the memory outdated", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth]);
    renderApp("/memory?m=m-auth");

    expect(await screen.findByText("This memory may be out of date")).toBeInTheDocument();
    expect(screen.getByText("not in the index")).toBeInTheDocument();
    expect(screen.getByText("1 file missing")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mark as outdated" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ status: "outdated" }));
  });

  it("names the new file when the history shows a related file was renamed", async () => {
    const moved = makeMemory({ id: "m-moved", title: "Rounding stays in one file", content: "x", relatedFiles: ["src/utils.ts"], missingFiles: ["src/utils.ts"], movedFiles: [{ from: "src/utils.ts", to: "src/format.ts" }] });
    fakeApi([project], {}, [moved]);
    renderApp("/memory?m=m-moved");

    expect(await screen.findByText("This memory may be out of date")).toBeInTheDocument();
    expect(screen.getByText("A file it refers to was renamed.")).toBeInTheDocument();
    expect(screen.getByText("renamed to src/format.ts")).toBeInTheDocument();
    expect(screen.queryByText("not in the index")).not.toBeInTheDocument();
    expect(screen.getByText("1 file renamed")).toBeInTheDocument();
  });

  it("switches between status views and shows real counts on the tabs", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth, db, old, shelved]);
    renderApp("/memory");

    const tabs = await screen.findByRole("group", { name: "Filter by status" });
    expect(within(tabs).getByRole("button", { name: /active 2/i })).toHaveAttribute("aria-pressed", "true");
    expect(within(tabs).getByRole("button", { name: /outdated 1/i })).toBeInTheDocument();
    expect(within(tabs).getByRole("button", { name: /archived 1/i })).toBeInTheDocument();

    await user.click(within(tabs).getByRole("button", { name: /archived/i }));
    expect(await screen.findByText("Old layering")).toBeInTheDocument();
    expect(screen.queryByText("Use PostgreSQL")).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.includes("status=archived"))).toBe(true);

    await user.click(within(tabs).getByRole("button", { name: /all/i }));
    expect(await screen.findByText("Uploads time out")).toBeInTheDocument();
    expect(screen.getByText("Old layering")).toBeInTheDocument();
  });

  it("filters by kind", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db]);
    renderApp("/memory");
    await screen.findByText("Use PostgreSQL");
    await user.selectOptions(screen.getByLabelText("Filter by kind"), "restriction");
    await waitFor(() => expect(screen.queryByText("Use PostgreSQL")).not.toBeInTheDocument());
    expect(screen.getByText("Don't replace the JWT authentication")).toBeInTheDocument();
  });
});

describe("searching", () => {
  it("searches as you type, highlights matches without rendering HTML, and can be cleared", async () => {
    const user = userEvent.setup();
    const hostile = makeMemory({ id: "m-x", title: "Template notes", content: "Never inject <img src=x onerror=alert(1)> into pages" });
    const { calls } = fakeApi([project], {}, [auth, db, hostile]);
    renderApp("/memory");
    await screen.findByText("Use PostgreSQL");

    await user.type(screen.getByRole("searchbox", { name: "Search memories" }), "inject");
    const list = await screen.findByRole("list", { name: "Memories" });
    await waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(1));

    const mark = within(list).getByText("inject", { selector: "mark" });
    expect(mark).toBeInTheDocument();
    expect(list.querySelector("img")).toBeNull(); // the "<img …>" text is displayed, not parsed
    expect(list).toHaveTextContent("<img src=x onerror=alert(1)>");

    // Requests are debounced: typing 6 letters did not send 6 searches.
    const searches = calls.filter((c) => c.method === "GET" && c.url.includes("q="));
    expect(searches.length).toBeLessThan(6);
    expect(searches.at(-1)!.url).toContain("q=inject");

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("Use PostgreSQL")).toBeInTheDocument();
  });

  it("says so when nothing matches and offers to clear the filters", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth, db]);
    renderApp("/memory");
    await screen.findByText("Use PostgreSQL");

    await user.type(screen.getByRole("searchbox"), "zzzz");
    expect(await screen.findByRole("heading", { name: "No memories match “zzzz”" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("Use PostgreSQL")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });
});

describe("changing a memory", () => {
  it("pins and unpins without touching other fields", async () => {
    const user = userEvent.setup();
    const { calls, memories } = fakeApi([project], {}, [auth]);
    renderApp("/memory?m=m-auth");
    await user.click(await screen.findByRole("button", { name: "Pin" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ pinned: true }));
    await waitFor(() => expect(memories[0]!.pinned).toBe(true));
    expect(await screen.findByRole("button", { name: "Unpin" })).toBeInTheDocument();
  });

  it("archives a memory and keeps showing it, then restores it", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ status: "archived" }));
    // The detail stays on screen even though the Active list no longer contains it.
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Use PostgreSQL" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[1]?.body).toEqual({ status: "active" }));
  });

  it("edits a memory through the same form", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Edit" }));

    const dialog = await screen.findByRole("dialog", { name: "Edit memory" });
    const title = within(dialog).getByLabelText("Title");
    expect(title).toHaveValue("Use PostgreSQL");
    await user.clear(title);
    await user.type(title, "Use PostgreSQL 16");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("heading", { level: 2, name: "Use PostgreSQL 16" })).toBeInTheDocument();
    expect(callsTo(calls, "PATCH")[0]?.body).toMatchObject({ title: "Use PostgreSQL 16", content: "Relational constraints and transactions." });
  });

  it("asks before deleting, and deleting is permanent", async () => {
    const user = userEvent.setup();
    const { calls, memories } = fakeApi([project], {}, [db, auth]);
    renderApp("/memory?m=m-db");

    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this memory?" });
    expect(dialog).toHaveTextContent("can't be undone");

    // Cancel first: nothing is sent.
    await user.click(within(dialog).getByRole("button", { name: "Keep memory" }));
    expect(callsTo(calls, "DELETE")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete memory" }));
    await waitFor(() => expect(callsTo(calls, "DELETE")).toHaveLength(1));
    await waitFor(() => expect(memories.map((m) => m.id)).toEqual(["m-auth"]));
    expect(await screen.findByText("Select a memory to read it.")).toBeInTheDocument();
    expect(screen.queryByText("This memory no longer exists")).not.toBeInTheDocument();
  });

  it("flags an agent's unreviewed memory and lets the user verify it", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [makeMemory({ id: "m-agent", verified: false, sourceAgent: "claude-code", title: "Header bug" })]);
    renderApp("/memory?m=m-agent");
    expect(await screen.findByText("Needs your review")).toBeInTheDocument();
    expect(screen.getByText(/Recorded by Claude Code/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /mark as verified/i }));
    await waitFor(() => expect(callsTo(calls, "PATCH")[0]?.body).toEqual({ verified: true }));
  });

  it("handles a memory link that no longer exists", async () => {
    fakeApi([project], {}, [db]);
    renderApp("/memory?m=ghost");
    expect(await screen.findByRole("heading", { name: "This memory no longer exists" })).toBeInTheDocument();
  });
});

describe("avoiding duplicates", () => {
  it("points at an existing memory with the same title and lets the user open it instead", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [db]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /new memory/i }));

    const dialog = await screen.findByRole("dialog", { name: "New memory" });
    await user.type(within(dialog).getByLabelText("Title"), "use postgresql");
    expect(await within(dialog).findByText("You already have a memory with this title", {}, { timeout: 3000 })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Open it" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Use PostgreSQL" })).toBeInTheDocument();
  });

  it("does not warn about the memory being edited", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [db]);
    renderApp("/memory?m=m-db");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("dialog", { name: "Edit memory" });
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryByText(/already have a memory/i)).not.toBeInTheDocument();
  });
});

describe("memory on the overview", () => {
  it("invites the first memory when there are none", async () => {
    fakeApi([project]);
    renderApp("/overview");
    const notes = await screen.findByRole("region", { name: "Notes" });
    await waitFor(() => expect(notes).toHaveTextContent(/0\s*notes/));
    expect(within(notes).getByRole("link", { name: /add the first memory/i })).toHaveAttribute("href", "/memory?new=1");
    expect(within(notes).getByRole("link", { name: /suggest notes from your docs/i })).toHaveAttribute("href", "/memory?suggest=docs");
  });

  it("shows real counts and links to the latest memories", async () => {
    fakeApi([project], {}, [auth, db, old]);
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Notes" });
    await waitFor(() => expect(within(section).getByText("Use PostgreSQL")).toBeInTheDocument());
    expect(section).toHaveTextContent("2 active, 1 outdated, 1 pinned");
    expect(within(section).getByRole("link", { name: /use postgresql/i })).toHaveAttribute("href", "/memory?m=m-db");
    expect(within(section).queryByText("Uploads time out")).not.toBeInTheDocument(); // outdated memories aren't "recent"
  });

  it("opens the new-memory form from the overview link", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/overview");
    await user.click(await screen.findByRole("link", { name: /add the first memory/i }));
    expect(await screen.findByRole("dialog", { name: "New memory" })).toBeInTheDocument();
  });
});
