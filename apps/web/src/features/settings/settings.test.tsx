import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeSession, makeStorage, project, renderApp } from "@/test/fakeApi";

const open = async (agentState = {}) => {
  const api = fakeApi([project], {}, [], agentState);
  renderApp("/settings");
  return api;
};
const privacy = async () => within(await screen.findByRole("region", { name: "Privacy" }));
const storage = async () => within(await screen.findByRole("region", { name: "Storage and backups" }));

describe("privacy settings", () => {
  it("say what is and isn't recorded, and show the current choices", async () => {
    await open();
    const p = await privacy();
    expect(await p.findByText(/never prompts, command text, output or file contents/)).toBeInTheDocument();
    expect(p.getByRole("switch", { name: "Record agent activity" })).toBeChecked();
    expect(p.getByRole("combobox", { name: "Keep recorded sessions for" })).toHaveValue("");
  });

  it("pause and resume recording, saving each change", async () => {
    const user = userEvent.setup();
    const api = await open();
    const p = await privacy();
    const toggle = await p.findByRole("switch", { name: "Record agent activity" });
    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(p.getByText(/Paused: activity from agents is ignored and nothing new is stored/)).toBeInTheDocument();
    expect(api.agents.settings.privacy.recordSessions).toBe(false);
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ privacy: { recordSessions: false } });
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("choose how long sessions are kept, and go back to keeping them", async () => {
    const user = userEvent.setup();
    const api = await open();
    const p = await privacy();
    const select = await p.findByRole("combobox", { name: "Keep recorded sessions for" });
    await user.selectOptions(select, "30");
    await waitFor(() => expect(api.agents.settings.privacy.sessionRetentionDays).toBe(30));
    await user.selectOptions(select, "");
    await waitFor(() => expect(api.agents.settings.privacy.sessionRetentionDays).toBeNull());
  });

  it("delete every recorded session only after confirmation, and say how many went", async () => {
    const user = userEvent.setup();
    const api = await open({ sessions: [makeSession({ id: "a" }), makeSession({ id: "b" })] });
    const p = await privacy();
    await user.click(await p.findByRole("button", { name: /delete all…/i }));
    const dialog = await screen.findByRole("dialog", { name: "Delete all recorded sessions?" });
    expect(dialog).toHaveTextContent("Notes, the code index and your agent connections are not affected");
    expect(api.calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Delete all sessions" }));
    expect(await within(dialog).findByText("Deleted 2 sessions.")).toBeInTheDocument();
    expect(api.agents.sessions).toEqual([]);
  });

  it("cancelling the deletion deletes nothing", async () => {
    const user = userEvent.setup();
    const api = await open({ sessions: [makeSession()] });
    await user.click(await (await privacy()).findByRole("button", { name: /delete all…/i }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
  });
});

describe("storage and backups", () => {
  it("show where the data is, how big it is and what it holds", async () => {
    await open();
    const s = await storage();
    expect(await s.findByText("C:/Users/dev/AppData/Roaming/Buddy")).toBeInTheDocument();
    expect(s.getByText(/2 projects, 14 notes, 5 sessions \(420 events\), 1,300 indexed files, 5,200 definitions/)).toBeInTheDocument();
    expect(s.getByText(/No backups yet\. The newest ten are kept in/)).toBeInTheDocument();
  });

  it("make a backup on request and list it", async () => {
    const user = userEvent.setup();
    await open();
    const s = await storage();
    await user.click(await s.findByRole("button", { name: "Back up now" }));
    expect(await s.findByRole("status")).toHaveTextContent("Saved buddy-2026-10-31T12-00-00-000.db");
    expect(await s.findByText("Backups (1)")).toBeInTheDocument();
  });

  it("say when a backup failed instead of looking as if it worked", async () => {
    const user = userEvent.setup();
    await open({ backupError: true });
    const s = await storage();
    await user.click(await s.findByRole("button", { name: "Back up now" }));
    expect(await s.findByRole("alert")).toHaveTextContent("The backup failed");
    expect(s.getByText("Backups (0)")).toBeInTheDocument();
  });

  it("explain how to restore, which needs Buddy stopped", async () => {
    await open({ storage: makeStorage({ backups: [{ name: "buddy-2026-10-30T09-00-00-000.db", path: "C:/b/buddy.db", createdAt: "2026-10-30T09:00:00.000Z", sizeBytes: 3_000_000 }] }) });
    const s = await storage();
    expect(await s.findByText("buddy-2026-10-30T09-00-00-000.db")).toBeInTheDocument();
    expect(s.getByText(/quit Buddy and run/)).toHaveTextContent("buddy restore <file>");
  });
});

describe("the sessions page when recording is paused", () => {
  it("says so and links to the setting", async () => {
    fakeApi([project], {}, [], { settings: { privacy: { recordSessions: false, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: true } } });
    renderApp("/sessions");
    expect(await screen.findByText(/Recording is paused, so new agent activity is being ignored/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Turn it back on in Settings" })).toHaveAttribute("href", "/settings");
  });

  it("is silent when recording is on", async () => {
    fakeApi([project]);
    renderApp("/sessions");
    await screen.findByText("No sessions recorded yet");
    expect(screen.queryByText(/Recording is paused/)).not.toBeInTheDocument();
  });
});

describe("the local service section", () => {
  it("still shows the service state", async () => {
    await open();
    expect(await screen.findByText("Running")).toBeInTheDocument();
  });
});
