import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeMemory, project, renderApp } from "@/test/fakeApi";

const auth = makeMemory({ id: "m-auth", category: "restriction", title: "Don't replace the JWT authentication", content: "Other services parse the token format.", reason: "Compatibility" });
const pg = makeMemory({ id: "m-pg", title: "Use PostgreSQL", content: "Relational constraints and transactions." });
const suggestion = makeMemory({ id: "m-sug", verified: false, sourceAgent: "claude-code", category: "debugging_lesson", title: "Refund rounding", content: "Round half up when refunding." });
const second = makeMemory({ id: "m-sug2", verified: false, sourceAgent: "codex", category: "convention", title: "Prices are integers", content: "Store cents." });
const archived = makeMemory({ id: "m-old", status: "archived", title: "Old authentication plan", content: "Dropped authentication rewrite." });

const patches = (calls: { method: string; url: string; body?: unknown }[]) => calls.filter((c) => c.method === "PATCH");
const notes = () => screen.findByRole("region", { name: "Notes" });

describe("what agents get", () => {
  it("previews the context for a task: the notes chosen, why, and what was left out", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth, pg, suggestion, archived]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: "What agents get" }));

    const dialog = await screen.findByRole("dialog", { name: "What agents get" });
    expect(dialog).toHaveTextContent("Only notes you have reviewed are used, and archived ones never are");
    await user.click(within(dialog).getByRole("tab", { name: "For a task" }));
    await user.type(within(dialog).getByLabelText("Task"), "Refactor the authentication system");
    await user.type(within(dialog).getByLabelText(/files being edited/i), "src/auth/jwt.ts");
    await user.click(within(dialog).getByRole("button", { name: "Show context" }));

    const result = await within(dialog).findByRole("region", { name: "Context an agent would receive" });
    const selected = within(result).getByRole("list", { name: "Selected notes" });
    expect(within(selected).getByText("Don't replace the JWT authentication")).toBeInTheDocument();
    expect(within(selected).getByRole("list", { name: /why “don't replace the jwt authentication” was selected/i })).toHaveTextContent("Matches: authentication");
    expect(within(selected).queryByText("Old authentication plan")).not.toBeInTheDocument();
    expect(within(selected).queryByText("Refund rounding")).not.toBeInTheDocument();
    expect(result).toHaveTextContent("tests/jwt.test.ts");
    expect(result).toHaveTextContent("2 other restrictions exist but didn't look relevant");
    expect(result).toHaveTextContent("1 agent suggestion is waiting for your review and is not included");
    expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/context"))?.body).toEqual({ task: "Refactor the authentication system", files: ["src/auth/jwt.ts"] });
  });

  it("shows the briefing agents get when a session starts, as the hook prints it", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [auth], { briefingText: "Buddy project briefing for \"my-app\".\n\nRestrictions recorded by the developer:\n- Don't replace the JWT authentication: Other services parse the token format." });
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: "What agents get" }));
    const dialog = await screen.findByRole("dialog", { name: "What agents get" });
    expect(within(dialog).getByRole("tab", { name: "At session start" })).toHaveAttribute("aria-selected", "true");
    expect(await within(dialog).findByText(/Restrictions recorded by the developer:/)).toBeInTheDocument();
  });

  it("checks what an agent working on a note's files would get", async () => {
    const user = userEvent.setup();
    const linked = makeMemory({ id: "m-l", title: "Tokens live in jwt.ts", relatedFiles: ["src/auth/jwt.ts"] });
    fakeApi([project], {}, [linked]);
    renderApp("/memory?m=m-l");
    await user.click(await screen.findByRole("button", { name: /what an agent working on its file gets/i }));
    const dialog = await screen.findByRole("dialog", { name: "What agents get" });
    expect(within(dialog).getByRole("tab", { name: "For a task" })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByLabelText(/files being edited/i)).toHaveValue("src/auth/jwt.ts");
  });

  it("says so when nothing is relevant, and needs a task or a file before it will run", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [pg]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: "What agents get" }));
    const dialog = await screen.findByRole("dialog", { name: "What agents get" });
    await user.click(within(dialog).getByRole("tab", { name: "For a task" }));
    const run = within(dialog).getByRole("button", { name: "Show context" });
    expect(run).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Task"), "Write the release notes");
    expect(run).toBeEnabled();
    await user.click(run);
    expect(await within(dialog).findByText("No notes are relevant to this task.")).toBeInTheDocument();
  });

  it("is offered only once there is something to give", async () => {
    fakeApi([project]);
    renderApp("/memory");
    await screen.findByRole("heading", { name: "This project's handbook is empty" });
    expect(screen.queryByRole("button", { name: "What agents get" })).not.toBeInTheDocument();
  });
});

describe("reviewing suggested notes", () => {
  it("sets suggestions apart at the top of the handbook, with how many wait in the views", async () => {
    fakeApi([project], {}, [pg, suggestion]);
    renderApp("/memory");
    const book = await notes();
    const waiting = await within(book).findByRole("region", { name: "Waiting for your review" });
    expect(waiting).toHaveTextContent("Refund rounding");
    expect(waiting).toHaveTextContent("No agent sees these until you approve them.");
    expect(within(book).getByRole("region", { name: "Decisions" })).not.toHaveTextContent("Refund rounding");
    expect(within(screen.getByRole("group", { name: "Views" })).getByRole("button", { name: /waiting for review\s*1/i })).toBeInTheDocument();
  });

  it("reviews in a queue: who suggested it, similar notes, approve, then the next one opens", async () => {
    const user = userEvent.setup();
    const dup = makeMemory({ id: "m-dup", title: "Prices are integers", content: "Older note." });
    const { calls, memories } = fakeApi([project], {}, [pg, suggestion, second, dup]);
    renderApp("/memory");
    await user.click(within(await screen.findByRole("group", { name: "Views" })).getByRole("button", { name: /waiting for review/i }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Waiting for review");

    const book = await notes();
    await waitFor(() => expect(within(book).queryByText("Use PostgreSQL")).not.toBeInTheDocument());
    await user.click(within(book).getByRole("button", { name: /Prices are integers/ }));
    const entry = await screen.findByRole("article", { name: "Prices are integers" });
    expect(within(entry).getByRole("complementary", { name: "Where it came from" })).toHaveTextContent("Suggested by Codex");
    // a note with the same title already exists: offered to compare before approving
    expect(await within(entry).findByText("You already have a note with this title")).toBeInTheDocument();
    expect(within(entry).getByRole("button", { name: "Open “Prices are integers”" })).toBeInTheDocument();

    await user.click(within(entry).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(patches(calls)[0]?.body).toEqual({ verified: true }));
    await waitFor(() => expect(memories.find((m) => m.id === "m-sug2")?.verified).toBe(true));
    // the next suggestion opens
    expect(await screen.findByRole("article", { name: "Refund rounding" })).toBeInTheDocument();
    expect(within(await screen.findByRole("article", { name: "Refund rounding" })).getByText("No note in this project has a similar title.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("heading", { name: "Nothing waiting for review" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to All active" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("All active");
  });

  it("lets the developer reject a suggestion, which deletes it after asking", async () => {
    const user = userEvent.setup();
    const { memories } = fakeApi([project], {}, [suggestion]);
    renderApp("/memory?review=1&m=m-sug");
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject this suggestion?" });
    expect(dialog).toHaveTextContent("can't be undone");
    await user.click(within(dialog).getByRole("button", { name: "Reject and delete" }));
    await waitFor(() => expect(memories).toHaveLength(0));
  });

  it("lets the developer edit a suggestion before approving it", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [suggestion]);
    renderApp("/memory?review=1&m=m-sug");
    await user.click(await screen.findByRole("button", { name: "Edit first" }));
    expect(await screen.findByRole("dialog", { name: "Edit note" })).toBeInTheDocument();
  });

  it("opens straight into the review queue from the Overview link", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [pg, suggestion]);
    renderApp("/overview");
    const link = await screen.findByRole("link", { name: /1 suggested note needs your review/i });
    expect(link).toHaveAttribute("href", "/memory?review=1");
    await user.click(link);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Waiting for review");
  });

  it("stays quiet when there is nothing to review", async () => {
    fakeApi([project], {}, [pg]);
    renderApp("/memory");
    await within(await notes()).findByText("Use PostgreSQL");
    expect(screen.queryByRole("region", { name: "Waiting for your review" })).not.toBeInTheDocument();
  });
});
