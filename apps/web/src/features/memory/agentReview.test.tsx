import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeMemory, project, renderApp } from "@/test/fakeApi";

const auth = makeMemory({ id: "m-auth", category: "restriction", title: "Don't replace the JWT authentication", content: "Other services parse the token format.", reason: "Compatibility" });
const pg = makeMemory({ id: "m-pg", title: "Use PostgreSQL", content: "Relational constraints and transactions." });
const suggestion = makeMemory({ id: "m-sug", verified: false, sourceAgent: "claude-code", category: "debugging_lesson", title: "Refund rounding", content: "Round half up when refunding." });
const archived = makeMemory({ id: "m-old", status: "archived", title: "Old authentication plan", content: "Dropped authentication rewrite." });

const patches = (calls: { method: string; url: string; body?: unknown }[]) => calls.filter((c) => c.method === "PATCH");

describe("previewing what an agent would receive", () => {
  it("shows the selected notes with the reason for each, and what was left out", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [auth, pg, suggestion, archived]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /preview context/i }));

    const dialog = await screen.findByRole("dialog", { name: "Preview context" });
    expect(dialog).toHaveTextContent("Only reviewed notes are used, and archived ones never are");
    await user.type(within(dialog).getByLabelText("Task"), "Refactor the authentication system");
    await user.type(within(dialog).getByLabelText(/files being edited/i), "src/auth/jwt.ts");
    await user.click(within(dialog).getByRole("button", { name: "Show context" }));

    const result = await within(dialog).findByRole("region", { name: "Context an agent would receive" });
    const selected = within(result).getByRole("list", { name: "Selected notes" });
    expect(within(selected).getByText("Don't replace the JWT authentication")).toBeInTheDocument();
    expect(within(selected).getByRole("list", { name: /why “don't replace the jwt authentication” was selected/i })).toHaveTextContent("Matches: authentication");

    // archived and unreviewed notes are not part of what an agent gets
    expect(within(selected).queryByText("Old authentication plan")).not.toBeInTheDocument();
    expect(within(selected).queryByText("Refund rounding")).not.toBeInTheDocument();

    expect(result).toHaveTextContent("tests/jwt.test.ts");
    expect(result).toHaveTextContent("2 other restrictions exist but didn't look relevant");
    expect(result).toHaveTextContent("1 agent suggestion is waiting for your review and is not included");

    expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/context"))?.body).toEqual({ task: "Refactor the authentication system", files: ["src/auth/jwt.ts"] });
  });

  it("says so when nothing is relevant, and needs a task or a file before it will run", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [pg]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: /preview context/i }));
    const dialog = await screen.findByRole("dialog", { name: "Preview context" });

    const run = within(dialog).getByRole("button", { name: "Show context" });
    expect(run).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Task"), "Write the release notes");
    expect(run).toBeEnabled();
    await user.click(run);
    expect(await within(dialog).findByText("No notes are relevant to this task.")).toBeInTheDocument();
  });

  it("offers the preview only once there is something to preview", async () => {
    fakeApi([project]);
    renderApp("/memory");
    await screen.findByRole("heading", { name: "Nothing remembered yet" });
    expect(screen.queryByRole("button", { name: /preview context/i })).not.toBeInTheDocument();
  });
});

describe("reviewing notes that agents suggested", () => {
  it("tells the developer how many are waiting, and what that means for agents", async () => {
    fakeApi([project], {}, [pg, suggestion]);
    renderApp("/memory");
    const banner = (await screen.findByText(/suggested by an agent is/)).closest('[role="status"]')!;
    expect(banner).toHaveTextContent("1 note suggested by an agent is waiting for your review");
    expect(banner).toHaveTextContent("Agents can't see it until you approve");
  });

  it("shows only the suggestions in review mode, attributed to the agent, and lets the developer approve one", async () => {
    const user = userEvent.setup();
    const { calls, memories } = fakeApi([project], {}, [pg, suggestion]);
    renderApp("/memory");
    await user.click(await screen.findByRole("button", { name: "Review it" }));

    expect(await screen.findByText(/Reviewing agent suggestions \(1\)/)).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Memories" });
    expect(within(list).getByText("Refund rounding")).toBeInTheDocument();
    expect(within(list).queryByText("Use PostgreSQL")).not.toBeInTheDocument();
    expect(within(list).getByText("Needs review")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter by status" })).not.toBeInTheDocument();

    await user.click(within(list).getByText("Refund rounding"));
    expect(await screen.findByText(/Recorded by Claude Code/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /mark as verified/i }));

    await waitFor(() => expect(patches(calls)[0]?.body).toEqual({ verified: true }));
    await waitFor(() => expect(memories.find((m) => m.id === "m-sug")?.verified).toBe(true));
    // once nothing is left, the banner and review list say so
    expect(await screen.findByRole("heading", { name: "Nothing waiting for review" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Exit review" }));
    expect(await screen.findByRole("group", { name: "Filter by status" })).toBeInTheDocument();
  });

  it("lets the developer reject a suggestion by deleting it", async () => {
    const user = userEvent.setup();
    const { memories } = fakeApi([project], {}, [suggestion]);
    renderApp("/memory?review=1&m=m-sug");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete memory" }));
    await waitFor(() => expect(memories).toHaveLength(0));
  });

  it("opens straight into review mode from the Overview link", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [pg, suggestion]);
    renderApp("/overview");
    const link = await screen.findByRole("link", { name: /1 note suggested by an agent needs your review/i });
    expect(link).toHaveAttribute("href", "/memory?review=1");
    await user.click(link);
    expect(await screen.findByText(/Reviewing agent suggestions/)).toBeInTheDocument();
  });

  it("stays quiet when there is nothing to review", async () => {
    fakeApi([project], {}, [pg]);
    renderApp("/memory");
    await screen.findByText("Use PostgreSQL");
    expect(screen.queryByText(/waiting for your review/)).not.toBeInTheDocument();
  });
});
