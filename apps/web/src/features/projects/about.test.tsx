import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";

const about = async () => within(await screen.findByRole("region", { name: "About this project" }));

describe("the project description on Overview", () => {
  it("invites one when there is none, and saves what the developer writes", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    renderApp("/");
    const a = await about();
    expect(a.getByText(/Agents start each session knowing nothing about this project/)).toBeInTheDocument();

    await user.click(a.getByRole("button", { name: "Write a description" }));
    const box = a.getByRole("textbox", { name: "Project description" });
    await user.type(box, "  An order tracker for a bakery.  ");
    expect(a.getByText(/34 \/ 1,500/)).toBeInTheDocument();
    await user.click(a.getByRole("button", { name: "Save description" }));

    expect(await a.findByText("An order tracker for a bakery.")).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "PATCH")).toEqual({ method: "PATCH", url: "/api/projects/p1", body: { description: "  An order tracker for a bakery.  " } });
    expect(a.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("can start from the README, without saving until asked", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    renderApp("/");
    const a = await about();
    await user.click(a.getByRole("button", { name: "Write a description" }));
    await user.click(a.getByRole("button", { name: "Start from README" }));

    await waitFor(() => expect(a.getByRole("textbox", { name: "Project description" })).toHaveValue("A small app that tracks orders."));
    expect(a.getByText(/Filled in from README\.md\. Edit it before saving\./)).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === "PATCH")).toBe(false);

    await user.click(a.getByRole("button", { name: "Cancel" }));
    expect(a.getByRole("button", { name: "Write a description" })).toBeInTheDocument();
  });

  it("says so when there is no README to start from", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], { readme: { source: null, text: null } });
    renderApp("/");
    const a = await about();
    await user.click(a.getByRole("button", { name: "Write a description" }));
    await user.click(a.getByRole("button", { name: "Start from README" }));
    expect(await a.findByText(/No README with an introduction was found/)).toBeInTheDocument();
    expect(a.getByRole("textbox", { name: "Project description" })).toHaveValue("");
  });

  it("shows an existing description with an edit button, and the server's reason when saving fails", async () => {
    const user = userEvent.setup();
    fakeApi([{ ...project, description: "A bakery app." }], {}, [], { projectUpdateError: "Keep the description under 1500 characters" });
    renderApp("/");
    const a = await about();
    expect(a.getByText("A bakery app.")).toBeInTheDocument();
    await user.click(a.getByRole("button", { name: "Edit description" }));
    const box = a.getByRole("textbox", { name: "Project description" });
    expect(box).toHaveValue("A bakery app.");
    expect(box).toHaveAttribute("maxLength", "1500");
    await user.type(box, " More.");
    await user.click(a.getByRole("button", { name: "Save description" }));
    expect(await a.findByRole("alert")).toHaveTextContent("Keep the description under 1500 characters");
    // still editing, nothing lost
    expect(box).toHaveValue("A bakery app. More.");
  });
});

describe("what agents see at start", () => {
  it("previews the briefing text exactly, with its length", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    renderApp("/");
    await user.click((await about()).getByRole("button", { name: "What agents see at start" }));
    const dialog = within(await screen.findByRole("dialog", { name: "What agents see when a session starts" }));
    expect(await dialog.findByText(api.agents.briefingText!)).toBeInTheDocument();
    expect(dialog.getByText(/characters\. Checked with Claude Code; Codex documents the same mechanism but Buddy hasn't yet seen it work there\./)).toBeInTheDocument();
    expect(dialog.queryByText(/switched off in Settings/)).not.toBeInTheDocument();
  });

  it("says when there is nothing to send, and when briefings are switched off", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], { briefingText: null, settings: { privacy: { recordSessions: true, sessionRetentionDays: null }, agents: { sessionBriefing: false }, indexing: { autoReindex: true } } });
    renderApp("/");
    await user.click((await about()).getByRole("button", { name: "What agents see at start" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText(/Briefings are switched off in Settings/)).toBeInTheDocument();
    expect(dialog.getByText(/Nothing to send yet/)).toBeInTheDocument();
  });
});

describe("the agents setting", () => {
  it("switches the session briefing off and on, and explains each state", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    renderApp("/settings");
    const s = within(await screen.findByRole("region", { name: "Agents" }));
    const toggle = await s.findByRole("switch", { name: "Brief agents when a session starts" });
    expect(toggle).toBeChecked();
    expect(s.getByText(/Connected agents get the project's description/)).toBeInTheDocument();

    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(s.getByText(/Off: agents start sessions with nothing from Buddy/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ agents: { sessionBriefing: false } });
    expect(api.agents.settings.privacy.recordSessions).toBe(true);
  });
});
