import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@buddy/shared";
import { fakeApi, makeSession, makeStorage, project, renderApp } from "@/test/fakeApi";
import { makeFakeHistory } from "@/test/fakeHistory";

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
    expect(screen.getByRole("link", { name: "Turn it back on in Settings" })).toHaveAttribute("href", "/settings#privacy-heading");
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

describe("how long sessions are kept", () => {
  const kept = (days: number | null) => ({ settings: { ...DEFAULT_SETTINGS, privacy: { recordSessions: true, sessionRetentionDays: days } } });
  const start = async (days: number | null) => {
    const user = userEvent.setup();
    const api = await open(kept(days));
    const p = await privacy();
    const select = await p.findByRole("combobox", { name: "Keep recorded sessions for" });
    const puts = () => api.calls.filter((c) => c.method === "PUT").map((c) => c.body);
    return { user, api, p, select, puts };
  };

  it("changes nothing on selection, by mouse or by arrow keys", async () => {
    const { user, api, p, select, puts } = await start(null);
    for (const d of ["7", "30", "90", "365", "7"]) await user.selectOptions(select, d);
    select.focus();
    await user.keyboard("{ArrowDown}{ArrowUp}{ArrowDown}");
    await new Promise((r) => setTimeout(r, 30));
    expect(puts()).toEqual([]);
    expect(api.agents.settings.privacy.sessionRetentionDays).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(p.getByText(/Not saved yet/)).toBeInTheDocument();
  });

  it("asks before a shorter period, with the safe action focused, and says what it can't tell", async () => {
    const { user, p, select, puts } = await start(30);
    await user.selectOptions(select, "7");
    await user.click(p.getByRole("button", { name: "Save…" }));
    const dialog = await screen.findByRole("dialog", { name: "Keep recorded sessions for only 7 days?" });
    expect(dialog).toHaveTextContent(/permanently deletes/);
    expect(dialog).toHaveTextContent(/in every project/);
    expect(dialog).toHaveTextContent(/can't be undone/);
    expect(dialog).toHaveTextContent(/can't show how many sessions/);
    expect(dialog).not.toHaveTextContent(/\b\d+ sessions?\b/); // no number is made up
    expect(within(dialog).getByRole("button", { name: "Keep the current setting" })).toHaveFocus();
    expect(puts()).toEqual([]);
  });

  it.each([
    ["the safe button", async (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole("button", { name: "Keep the current setting" }))],
    ["Enter on opening", async (u: ReturnType<typeof userEvent.setup>) => u.keyboard("{Enter}")],
    ["Escape", async (u: ReturnType<typeof userEvent.setup>) => u.keyboard("{Escape}")],
  ])("keeps the saved period and deletes nothing when cancelled with %s", async (_how, cancel) => {
    const { user, p, select, puts } = await start(30);
    await user.selectOptions(select, "7");
    await user.click(p.getByRole("button", { name: "Save…" }));
    await screen.findByRole("dialog");
    await cancel(user);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(select).toHaveValue("30");
    expect(puts()).toEqual([]);
    await waitFor(() => expect(select).toHaveFocus());
  });

  it("applies a shorter period once it is confirmed", async () => {
    const { user, api, p, select, puts } = await start(null);
    await user.selectOptions(select, "30");
    await user.click(p.getByRole("button", { name: "Save…" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete older sessions" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(puts()).toEqual([{ privacy: { sessionRetentionDays: 30 } }]);
    expect(api.agents.settings.privacy.sessionRetentionDays).toBe(30);
    expect(await p.findByText("Saved. Older sessions were deleted.")).toBeInTheDocument();
  });

  it("saves a longer period, or none, without asking", async () => {
    const { user, api, p, select } = await start(7);
    await user.selectOptions(select, "90");
    await user.click(p.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.agents.settings.privacy.sessionRetentionDays).toBe(90));
    await user.selectOptions(select, "");
    await user.click(p.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.agents.settings.privacy.sessionRetentionDays).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("compares with what is saved now, not with what this page read earlier", async () => {
    const { user, api, p, select, puts } = await start(7);
    api.agents.settings = kept(null).settings; // changed in another window: everything is kept now
    await user.selectOptions(select, "30"); // longer than the 7 shown, shorter than what is saved
    await user.click(p.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("dialog", { name: "Keep recorded sessions for only 30 days?" })).toBeInTheDocument();
    expect(puts()).toEqual([]);
  });

  it("changes nothing when the saved period can't be read first", async () => {
    const { user, api, p, select, puts } = await start(7);
    api.agents.settingsError = true;
    await user.selectOptions(select, "30");
    await user.click(p.getByRole("button", { name: "Save" }));
    expect(await p.findByRole("alert")).toHaveTextContent("Couldn't read the saved period, so nothing was changed.");
    expect(puts()).toEqual([]);
  });

  it("says plainly when it didn't save, and finds out when the answer was lost", async () => {
    const { user, api, p, select } = await start(null);
    api.agents.settingsFails = "server";
    await user.selectOptions(select, "7");
    await user.click(p.getByRole("button", { name: "Save…" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Delete older sessions" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("That didn't save. Sessions are still kept until you delete them.");
    api.agents.settingsFails = "lost"; // applied, but the answer never comes
    await user.click(dialog.getByRole("button", { name: "Delete older sessions" }));
    expect(await p.findByText("Saved. Older sessions were deleted.")).toBeInTheDocument();
    expect(select).toHaveValue("7");
  });

  it("offers no second change, and no promise, while the outcome is unknown", async () => {
    const { user, api, p, select, puts } = await start(30);
    await user.selectOptions(select, "7");
    await user.click(p.getByRole("button", { name: "Save…" }));
    const question = await screen.findByRole("dialog");
    api.agents.settingsFails = "lost"; // applied, the answer lost
    api.agents.settingsError = true; // and the setting can't be read either
    await user.click(within(question).getByRole("button", { name: "Delete older sessions" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Buddy didn't answer" }));
    expect(dialog.getByText(/isn't known whether sessions are now kept for 7 days/)).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /delete older|keep the current/i })).toBeNull();
    expect(dialog.getByRole("button", { name: "Read the setting again" })).toHaveFocus();

    // closing doesn't make it known: the setting stays blocked on the page
    await user.click(dialog.getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(select).toBeDisabled();
    expect(p.getByRole("alert")).toHaveTextContent(/isn't known whether sessions are now kept for 7 days/);
    await user.click(p.getByRole("button", { name: "Read the setting again" })); // still no answer
    expect(await p.findByRole("alert")).toHaveTextContent(/isn't known/);
    expect(puts()).toHaveLength(1);

    api.agents.settingsError = false;
    await user.click(p.getByRole("button", { name: "Read the setting again" }));
    expect(await p.findByText("Saved. Older sessions were deleted.")).toBeInTheDocument();
    expect(select).toBeEnabled();
    expect(select).toHaveValue("7");
    expect(puts()).toHaveLength(1);
  });

  it("moves focus to the safe action when a confirmed change didn't save", async () => {
    const { user, api, p, select } = await start(30);
    api.agents.settingsFails = "server";
    await user.selectOptions(select, "7");
    await user.click(p.getByRole("button", { name: "Save…" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete older sessions" }));
    await screen.findByText("That didn't save. Sessions are still kept for 30 days.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Keep the current setting" })).toHaveFocus());
  });

  it("shows a period set outside this page as it is", async () => {
    const { select } = await start(14);
    expect(select).toHaveValue("14");
    expect(select).toHaveDisplayValue("14 days");
  });
});

describe("where your data goes", () => {
  const table = async () => within(await screen.findByRole("table", { name: "Where each kind of data goes" }));
  const cells = async (kind: RegExp) => within((await table()).getByRole("row", { name: kind })).getAllByRole("cell").map((c) => c.textContent);

  it("is a table filled from the real settings, and follows them", async () => {
    const user = userEvent.setup();
    await open({ history: makeFakeHistory({ model: { ...makeFakeHistory().model, enabled: true } }) });
    expect((await table()).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Kind of data", "Collected", "Kept on this computer", "Given to your agents", "Sent for AI reasoning"]);
    await waitFor(async () => expect((await cells(/^Commit messages/)).at(-1)).toContain("Only at an endpoint on this computer"));
    expect((await cells(/^Agent activity/))[0]).toContain("While a connected agent works");
    await user.click(screen.getByRole("switch", { name: "Record agent activity" }));
    await waitFor(async () => expect((await cells(/^Agent activity/))[0]).toContain("Paused"));
  });

  it("calls redaction what it is", async () => {
    await open();
    await table();
    const page = screen.getByRole("main");
    await waitFor(() => expect(page).toHaveTextContent(/known patterns.*safety net, not a guarantee/));
    expect(page).not.toHaveTextContent(/keys and passwords found in text are blanked out/);
  });
});

describe("the sections", () => {
  it("say whether they cover every project or the open one", async () => {
    await open();
    for (const name of ["Agents", "AI reasoning", "Indexing"]) expect(within(await screen.findByRole("region", { name })).getByText("All projects")).toBeInTheDocument();
    expect(within(await screen.findByRole("region", { name: "Project history" })).getByText("Only my-app")).toBeInTheDocument();
    expect((await privacy()).getAllByText("Only my-app").length).toBeGreaterThan(0); // deleting is for one project
  });

  it("are listed, marked where you are, and reached by address", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/settings#storage-heading");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Storage and backups" })).toHaveFocus());
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["Privacy", "Agents", "AI reasoning", "Project history", "Indexing", "Storage and backups", "Local service"]);
    expect(within(nav).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "location")).toHaveLength(1);
    await user.click(within(nav).getByRole("link", { name: "Agents" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Agents" })).toHaveFocus());
    expect(within(nav).getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "location");
  });

  it("stop marking the section that was asked for once the page is scrolled away, however it is", async () => {
    const user = userEvent.setup();
    await open();
    const nav = within(await screen.findByRole("navigation", { name: "Settings sections" }));
    await screen.findByRole("switch", { name: "Collect this project's history" });
    await user.click(nav.getByRole("link", { name: "Agents" }));
    await waitFor(() => expect(nav.getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "location"));
    await new Promise((r) => setTimeout(r, 250)); // it has come to rest
    // as find in page does: the page moves with no wheel, touch, key or pointer event
    vi.stubGlobal("scrollY", 900);
    window.dispatchEvent(new Event("scroll"));
    await waitFor(() => expect(nav.getByRole("link", { name: "Agents" })).not.toHaveAttribute("aria-current"));
  });

  it("fail one by one, and a switch that didn't save says so and stays as it was", async () => {
    const user = userEvent.setup();
    const api = await open();
    const agents = within(await screen.findByRole("region", { name: "Agents" }));
    const toggle = await agents.findByRole("switch", { name: "Brief agents when a session starts" });
    api.agents.settingsFails = "server";
    await user.click(toggle);
    expect(await agents.findByRole("alert")).toHaveTextContent("That didn't save.");
    expect(toggle).toBeChecked();
    expect((await privacy()).queryByRole("alert")).toBeNull();
  });

  it("show what is really saved when a switch's answer was lost, never what was attempted or assumed", async () => {
    const user = userEvent.setup();
    const api = await open();
    const p = await privacy();
    const toggle = await p.findByRole("switch", { name: "Record agent activity" });
    api.agents.settingsFails = "lost"; // the change is made, the answer never comes
    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(p.getByText(/Paused: activity from agents is ignored/)).toBeInTheDocument();
    expect(p.queryByRole("alert")).toBeNull();
  });

  it("don't claim to know when the saved value can't be read", async () => {
    const user = userEvent.setup();
    const api = await open();
    const p = await privacy();
    const toggle = await p.findByRole("switch", { name: "Record agent activity" });
    api.agents.settingsFails = "lost";
    api.agents.settingsError = true;
    await user.click(toggle);
    expect(await p.findByRole("alert")).toHaveTextContent("Buddy didn't answer, so it isn't known whether that was saved. This shows the last value it confirmed.");
    expect(p.queryByText(/That didn't save/)).toBeNull();
    expect(toggle).toBeChecked(); // the last confirmed value, not the attempted one
  });

  it("wait for Buddy before a switch moves", async () => {
    const user = userEvent.setup();
    const api = await open();
    const p = await privacy();
    const toggle = await p.findByRole("switch", { name: "Record agent activity" });
    let answer!: () => void;
    api.agents.settingsGate = new Promise<void>((r) => (answer = r));
    await user.click(toggle);
    expect(toggle).toBeDisabled();
    expect(toggle).toBeChecked();
    answer();
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it("show a failed change beside the switch it was for, not elsewhere in its section", async () => {
    const user = userEvent.setup();
    const api = await open();
    const toggle = await screen.findByRole("switch", { name: "Allow sending to another machine" });
    api.agents.history.controlsError = "That isn't allowed.";
    await user.click(toggle);
    const alert = await screen.findByText("That isn't allowed.");
    expect(alert.parentElement).toContainElement(toggle);
    expect(alert.parentElement).not.toContainElement(screen.getByRole("table", { name: "Kinds of text that may be sent" }));
    expect(toggle).not.toBeChecked();
  });

  it("keep working when the settings can't be read", async () => {
    await open({ settingsError: true });
    expect(await (await privacy()).findByRole("alert")).toHaveTextContent("Couldn't load");
    expect(await (await storage()).findByRole("button", { name: "Back up now" })).toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: "Use AI reasoning" })).toBeInTheDocument();
  });
});
