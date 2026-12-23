import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { connectedCodexStatus, connectedStatus, fakeApi, makeClaudeStatus, makeCodexStatus, makePlan, makeSession, project, renderApp } from "@/test/fakeApi";

const posts = (calls: { method: string; url: string; body?: unknown }[], action: string, agent = "claude") => calls.filter((c) => c.method === "POST" && c.url.endsWith(`/integrations/${agent}/${action}`));
const card = async (name: string) => within(await screen.findByRole("region", { name }));

describe("the integrations page: where Claude Code stands", () => {
  it("says not connected, and offers to connect", async () => {
    fakeApi([project]);
    renderApp("/integrations");
    expect(await screen.findByRole("heading", { name: "Claude Code" })).toBeInTheDocument();
    expect(await (await card("Claude Code")).findByText("Not connected")).toBeInTheDocument();
    expect(screen.getByText(/2\.1\.316 \(Claude Code\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /connect claude code…/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /disconnect/i })).not.toBeInTheDocument();
  });

  it("distinguishes installed, connected and working right now", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    const first = renderApp("/integrations");
    expect(await screen.findByText("Connected", { selector: "span[data-headline]" })).toBeInTheDocument();
    first.unmount();

    fakeApi([project], {}, [], { claude: { ...connectedStatus(), lastSession: { state: "active", lastEventAt: new Date().toISOString() } } });
    renderApp("/integrations");
    expect(await screen.findByText("Working now", { selector: "span[data-headline]" })).toBeInTheDocument();
  });

  it("describes each part in plain words", async () => {
    fakeApi([project], {}, [], {
      claude: makeClaudeStatus({
        hooks: { project: { file: "x", state: "outdated" }, user: { file: "y", state: "unreadable" } },
        mcp: { state: "failed", scope: "project", detail: "CONNECTION_CLOSED: Connection closed" },
        overall: "partial",
      }),
    });
    renderApp("/integrations");
    expect(await screen.findByText("Needs attention", { selector: "span[data-headline]" })).toBeInTheDocument();
    expect(screen.getByText(/Installed, but pointing somewhere else/)).toBeInTheDocument();
    expect(screen.getAllByText(/Reconnect/).length).toBeGreaterThan(0);
    expect(screen.getByText(/settings file can't be read, so Buddy won't touch it/)).toBeInTheDocument();
    expect(screen.getByText(/Registered, but Claude Code couldn't start it: CONNECTION_CLOSED/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /reconnect…/i })).toBeInTheDocument();
  });

  it("says when the claude command isn't there, and that hooks can still be set up", async () => {
    fakeApi([project], {}, [], { claude: makeClaudeStatus({ installed: false, version: null, mcp: { state: "unknown", scope: null, detail: "The claude command was not found." } }) });
    renderApp("/integrations");
    expect(await screen.findByText("Claude Code not found")).toBeInTheDocument();
    expect(screen.getByText(/Hooks can still be set up; the MCP server needs it/)).toBeInTheDocument();
  });

  it("links to the latest session", async () => {
    fakeApi([project], {}, [], { claude: { ...connectedStatus(), lastSession: { state: "ended", lastEventAt: "2026-10-31T09:00:00.000Z" } }, sessions: [makeSession()] });
    renderApp("/integrations");
    expect(await screen.findByRole("link", { name: "View sessions" })).toHaveAttribute("href", "/sessions");
  });
});

describe("activity that went unrecorded", () => {
  it("says how many events were dropped while Buddy wasn't running, and when", async () => {
    const lastAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
    fakeApi([project], {}, [], { claude: { ...connectedStatus(), droppedEvents: { count: 37, firstAt: lastAt, lastAt } } });
    renderApp("/integrations");
    const note = await screen.findByText(/37 events from Claude Code weren't recorded/);
    expect(note).toHaveTextContent("2 hours ago");
    expect(note).toHaveTextContent(/Buddy wasn't running and the backlog the hook keeps was full/);
  });

  it("says nothing when no events were dropped", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    await screen.findAllByText("Hooks for this project");
    expect(screen.queryByText(/weren't recorded/)).not.toBeInTheDocument();
  });
});

describe("the connect wizard", () => {
  async function openWizard() {
    const user = userEvent.setup();
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /connect claude code…/i }));
    return { user, dialog: await screen.findByRole("dialog", { name: "Connect Claude Code" }) };
  }

  it("shows exactly what will change before anything is changed", async () => {
    const { calls } = fakeApi([{ ...project, rootPath: "C:/work/my-app" }]);
    const { dialog } = await openWizard();

    expect(await within(dialog).findByRole("region", { name: "Record what Claude Code does" })).toBeInTheDocument();
    expect(within(dialog).getByText("Create .claude/settings.local.json in the project")).toBeInTheDocument();
    expect(within(dialog).getByText("C:/work/my-app/.claude/settings.local.json")).toBeInTheDocument();
    expect(within(dialog).getByRole("region", { name: "Let Claude read and suggest project memory" })).toBeInTheDocument();
    expect(within(dialog).getByText(/never prompts, commands, output or file contents/)).toBeInTheDocument();
    expect(within(dialog).getByText("This file is not git-ignored in the project.")).toBeInTheDocument();
    expect(within(dialog).getByText("C:/Users/dev/.claude.json")).toBeInTheDocument(); // what gets backed up

    expect(within(dialog).getAllByText("Show exactly what will be written")).toHaveLength(2);
    expect(posts(calls, "connect")).toHaveLength(0); // looking is free
    expect(posts(calls, "preview")[0]?.body).toEqual({ scope: "project" });
  });

  it("previews again when the scope changes", async () => {
    const { calls } = fakeApi([project]);
    const { user, dialog } = await openWizard();
    await within(dialog).findByRole("region", { name: "Record what Claude Code does" });
    await user.click(within(dialog).getByRole("radio", { name: /all my projects/i }));
    await waitFor(() => expect(posts(calls, "preview").map((c) => (c.body as { scope: string }).scope)).toEqual(["project", "user"]));
  });

  it("connects only after the user confirms, sending the confirmation and nothing else", async () => {
    const { calls } = fakeApi([project]);
    const { user, dialog } = await openWizard();
    await within(dialog).findByRole("region", { name: "Record what Claude Code does" });
    await user.click(within(dialog).getByRole("button", { name: "Connect Claude Code" }));

    expect(await within(dialog).findByText("Claude Code is connected.")).toBeInTheDocument();
    expect(posts(calls, "connect")).toHaveLength(1);
    expect(posts(calls, "connect")[0]!.body).toEqual({ scope: "project", confirm: true });
    // each step and each check is reported, with where the backups went
    expect(within(dialog).getByText("Hooks written.")).toBeInTheDocument();
    expect(within(dialog).getByText("MCP server registered.")).toBeInTheDocument();
    expect(within(dialog).getByText(/Hooks check:/)).toBeInTheDocument();
    expect(within(dialog).getByText(/MCP server check:/)).toBeInTheDocument();
    expect(within(dialog).getByText("C:/buddy/backups/claude/x-settings.local.json")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // the page behind it now shows the new state without a refetch dance
    expect(await screen.findByText("Connected", { selector: "span[data-headline]" })).toBeInTheDocument();
  });

  it("reports honestly when something didn't work", async () => {
    const status = connectedStatus();
    fakeApi([project], {}, [], {
      connectResult: {
        ok: false,
        steps: [{ id: "hooks", ok: true, message: "Hooks written." }, { id: "mcp", ok: false, message: "Could not register the MCP server: permission denied" }],
        backups: [],
        verification: { hooks: { ok: true, message: "The hook reached Buddy." }, mcp: { ok: false, message: "The Buddy MCP server is not registered." } },
        status: { ...status, overall: "partial", mcp: { state: "missing", scope: null, detail: null } },
        afterwards: [],
      },
    });
    const { user, dialog } = await openWizard();
    await within(dialog).findByRole("region", { name: "Record what Claude Code does" });
    await user.click(within(dialog).getByRole("button", { name: "Connect Claude Code" }));

    expect(await within(dialog).findByText("That didn't all work. Claude Code needs attention.")).toBeInTheDocument();
    expect(within(dialog).getByRole("list", { name: "What is left to do" })).toHaveTextContent(/MCP server/);
    expect(within(dialog).getByText(/permission denied/)).toBeInTheDocument();
    expect(within(dialog).getByText("The Buddy MCP server is not registered.")).toBeInTheDocument();
    expect(within(dialog).getAllByLabelText("Failed").length).toBeGreaterThan(0);
  });

  it("shows why connecting isn't possible, and keeps the button disabled", async () => {
    const { calls } = fakeApi([project], {}, [], { previewError: "Buddy will not edit C:/work/my-app/.claude/settings.local.json: it is not valid JSON (Unexpected token). Fix or remove it, then try again." });
    const { dialog } = await openWizard();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/will not edit .*settings\.local\.json.*not valid JSON/);
    expect(within(dialog).getByRole("button", { name: "Connect Claude Code" })).toBeDisabled();
    expect(posts(calls, "connect")).toHaveLength(0);
  });

  it("can be cancelled without side effects", async () => {
    const { calls } = fakeApi([project]);
    const { user, dialog } = await openWizard();
    await within(dialog).findByRole("region", { name: "Record what Claude Code does" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(posts(calls, "connect")).toHaveLength(0);
  });

  it("explains an MCP step that can't run", async () => {
    const plan = makePlan();
    plan.steps[1] = { ...plan.steps[1]!, available: false, detail: "Unavailable: the `claude` command was not found.", changes: [], after: "claude mcp add buddy" };
    fakeApi([project], {}, [], { plan: { ...plan, warnings: ["The `claude` command was not found, so the MCP server can't be registered."] } });
    const { dialog } = await openWizard();
    expect(await within(dialog).findByText(/Unavailable: the `claude` command was not found/)).toBeInTheDocument();
    expect(within(dialog).getByText(/so the MCP server can't be registered/)).toBeInTheDocument();
  });
});

describe("disconnecting and checking", () => {
  it("disconnects only on request, and says what stays", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /disconnect…/i }));

    const dialog = await screen.findByRole("dialog", { name: "Disconnect Claude Code" });
    expect(dialog).toHaveTextContent("Everything else in your settings stays as it is");
    expect(dialog).toHaveTextContent("Notes, memories and recorded sessions in Buddy are kept");
    expect(posts(calls, "disconnect")).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(await within(dialog).findByText("Claude Code is disconnected.")).toBeInTheDocument();
    expect(posts(calls, "disconnect")[0]!.body).toEqual({ scope: "project", confirm: true });
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(await (await card("Claude Code")).findByText("Not connected")).toBeInTheDocument();
  });

  it("preselects the scope where Buddy is installed", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], { claude: makeClaudeStatus({ hooks: { project: { file: "p", state: "missing" }, user: { file: "u", state: "installed" } }, mcp: { state: "connected", scope: "user", detail: null }, overall: "connected" }) });
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /disconnect…/i }));
    const dialog = await screen.findByRole("dialog", { name: "Disconnect Claude Code" });
    expect(within(dialog).getByRole("radio", { name: /all my projects/i })).toBeChecked();
  });

  it("runs a connection check and reports each part", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], {
      claude: connectedStatus(),
      verification: { hooks: { ok: true, message: 'The hook reached Buddy and recognised this folder as "my-app".' }, mcp: { ok: false, message: "Claude Code could not start the Buddy MCP server: CONNECTION_CLOSED" } },
    });
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: "Check connection" }));
    const result = await screen.findByRole("list", { name: "Claude Code connection check" });
    expect(result).toHaveTextContent('Hooks: The hook reached Buddy and recognised this folder as "my-app".');
    expect(result).toHaveTextContent("MCP server: Claude Code could not start the Buddy MCP server");
  });
});

describe("the Codex card", () => {
  it("is a real integration, not a placeholder: shows its own state, file and command", async () => {
    fakeApi([project]);
    renderApp("/integrations");
    expect(await (await card("Codex")).findByText("Not connected")).toBeInTheDocument();
    expect((await card("Codex")).getByText(/codex-cli 0\.164\.0/)).toBeInTheDocument();
    expect((await card("Codex")).getByRole("button", { name: /connect codex…/i })).toBeInTheDocument();
    expect((await card("Codex")).getByText(/does not report whether a tool call succeeded/)).toBeInTheDocument();
  });

  it("says the MCP server is registered, never 'connected', and reminds the developer to review the hooks", async () => {
    fakeApi([project], {}, [], { codex: connectedCodexStatus() });
    renderApp("/integrations");
    expect(await (await card("Codex")).findByText(/Registered \(all projects\)\. Codex starts it when a session begins/)).toBeInTheDocument();
    expect((await card("Codex")).getByText(/review Buddy's hooks with \/hooks/)).toBeInTheDocument();
    expect((await card("Codex")).queryByText(/^Connected \(/)).not.toBeInTheDocument();
  });

  it("reports a codex command that isn't installed in its own words", async () => {
    fakeApi([project], {}, [], { codex: makeCodexStatus({ installed: false, version: null, mcp: { state: "unknown", scope: null, detail: "The codex command was not found." } }) });
    renderApp("/integrations");
    expect(await screen.findByText("Codex not found")).toBeInTheDocument();
    expect((await card("Codex")).getByText("The codex command was not found.")).toBeInTheDocument();
  });

  it("shows what the wizard will do and what is left for the developer, then connects only after confirmation", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project]);
    renderApp("/integrations");
    await user.click(await (await card("Codex")).findByRole("button", { name: /connect codex…/i }));
    const dialog = await screen.findByRole("dialog", { name: "Connect Codex" });

    expect(await within(dialog).findByRole("region", { name: "Record what Codex does" })).toBeInTheDocument();
    expect(within(dialog).getByText("Create .codex/hooks.json in the project")).toBeInTheDocument();
    expect(within(dialog).getByText("After connecting, you still need to:")).toBeInTheDocument();
    expect(within(dialog).getByText(/review Buddy's hooks \(the \/hooks command in the Codex CLI\)/)).toBeInTheDocument();
    expect(within(dialog).getByText("C:/Users/dev/.codex/config.toml")).toBeInTheDocument();
    expect(posts(calls, "connect", "codex")).toHaveLength(0);
    expect(posts(calls, "connect")).toHaveLength(0); // nothing was sent to the Claude wizard

    await user.click(within(dialog).getByRole("button", { name: "Connect Codex" }));
    expect(await within(dialog).findByText("Codex is connected.")).toBeInTheDocument();
    expect(posts(calls, "connect", "codex")[0]!.body).toEqual({ scope: "project", confirm: true });
    expect(within(dialog).getByText("One more thing:")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(await (await card("Codex")).findByText("Connected", { selector: "span[data-headline]" })).toBeInTheDocument();
    expect((await card("Claude Code")).getByText("Not connected")).toBeInTheDocument(); // the other agent is unaffected
  });

  it("explains that disconnecting one project keeps the shared MCP registration", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], { codex: connectedCodexStatus() });
    renderApp("/integrations");
    await user.click(await (await card("Codex")).findByRole("button", { name: /disconnect…/i }));
    const dialog = await screen.findByRole("dialog", { name: "Disconnect Codex" });
    expect(dialog).toHaveTextContent("Codex shares one MCP registration between all projects, so the MCP server stays registered");
    await user.click(within(dialog).getByRole("radio", { name: /all my projects/i }));
    expect(dialog).toHaveTextContent("unregisters its MCP server from Codex");
  });
});

describe("an integration that needs repair", () => {
  const partly = () => makeCodexStatus({ overall: "partial", hooks: { project: { file: "C:/work/my-app/.codex/hooks.json", state: "installed" }, user: { file: "C:/Users/dev/.codex/hooks.json", state: "missing" } } });

  it("comes first and says it needs you", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus(), codex: partly() });
    renderApp("/integrations");
    const codex = await card("Codex");
    expect(await codex.findByText("Needs attention", { selector: "span[data-headline]" })).toBeInTheDocument();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names.indexOf("Codex")).toBeLessThan(names.indexOf("Claude Code"));
  });

  it("leaves an agent that was never connected in its place, without calling it urgent", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    expect(await (await card("Codex")).findByText("Not connected")).toBeInTheDocument();
    expect(screen.queryByText("Needs attention")).not.toBeInTheDocument();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names.indexOf("Claude Code")).toBeLessThan(names.indexOf("Codex"));
  });
});

describe("status that is true to its parts", () => {
  it("doesn't say Connected over outdated hooks, whatever the server's summary says", async () => {
    fakeApi([project], {}, [], { claude: { ...connectedStatus(), hooks: { ...connectedStatus().hooks, project: { file: "C:/work/my-app/.claude/settings.local.json", state: "outdated" } } } });
    renderApp("/integrations");
    const c = await card("Claude Code");
    expect(await c.findByText("Needs attention", { selector: "span[data-headline]" })).toBeInTheDocument();
    expect(c.queryByText("Connected", { selector: "span[data-headline]" })).toBeNull();
    // each step says its state in words, and names its file
    const step = c.getByRole("listitem", { name: "Hooks for this project: needs attention" });
    expect(step).toHaveTextContent("C:/work/my-app/.claude/settings.local.json");
  });

  it("shows Codex's shared registration without alarm in a project it isn't connected in", async () => {
    fakeApi([project], {}, [], { codex: makeCodexStatus({ mcp: { state: "registered", scope: "user", detail: null }, overall: "partial" }) });
    renderApp("/integrations");
    const c = await card("Codex");
    expect(await c.findByText("Not connected in this project")).toBeInTheDocument();
    expect(c.queryByText(/needs attention/i)).toBeNull();
    expect(c.getByRole("button", { name: /connect codex…/i })).toBeInTheDocument();
    expect(c.getByRole("button", { name: /disconnect…/i })).toBeInTheDocument();
  });

  it("sums the agents up under the title", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    expect(await screen.findByText("Claude Code is connected. Codex is not connected.")).toBeInTheDocument();
  });

  it("keeps the last known status when a refresh fails, and says so", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    const c = await card("Claude Code");
    await c.findByText("Connected", { selector: "span[data-headline]" });
    api.agents.statusError = true;
    await user.click(c.getByRole("button", { name: "Refresh Claude Code" }));
    expect(await c.findByRole("alert")).toHaveTextContent(/Couldn't refresh.*last known/);
    expect(c.getByRole("listitem", { name: /^MCP server: / })).toBeInTheDocument();
    // neither the page's summary nor the top bar states it as current
    expect(screen.getByText("Last known: Claude Code is connected. Codex is not connected.")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Agents, last known: Claude Code connected, Codex not connected/ });
    expect(link.querySelector("[data-check]")).toHaveAttribute("data-check", "unknown");
  });

  it("drops a connection check's result once the connection changes", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    const c = await card("Claude Code");
    await user.click(await c.findByRole("button", { name: "Check connection" }));
    expect(await c.findByRole("list", { name: "Claude Code connection check" })).toBeInTheDocument();
    await user.click(c.getByRole("button", { name: /disconnect…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Disconnect" }));
    await dialog.findByText("Claude Code is disconnected.");
    await user.click(dialog.getByRole("button", { name: "Done" }));
    expect(await c.findByText("Not connected")).toBeInTheDocument();
    expect(c.queryByRole("list", { name: "Claude Code connection check" })).toBeNull();
  });
});

describe("while Buddy is writing", () => {
  const start = async (api: ReturnType<typeof fakeApi>) => {
    const user = userEvent.setup();
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /connect claude code…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByRole("region", { name: "Record what Claude Code does" });
    let release!: () => void;
    api.agents.connectGate = new Promise<void>((r) => (release = r));
    await user.click(dialog.getByRole("button", { name: "Connect Claude Code" }));
    return { user, dialog, release };
  };

  it("can't be dismissed, so the result is always seen", async () => {
    const { user, dialog, release } = await start(fakeApi([project]));
    expect(await dialog.findByRole("button", { name: "Connecting…" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(dialog.queryByRole("button", { name: "Close" })).toBeNull();
    for (const r of dialog.getAllByRole("radio")) expect(r).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    release();
    expect(await dialog.findByText("Claude Code is connected.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("says nothing was changed when Buddy refused before writing", async () => {
    const api = fakeApi([project]);
    api.agents.connectFails = "refused";
    const { dialog, release } = await start(api);
    release();
    const alert = await dialog.findByRole("alert");
    expect(alert).toHaveTextContent(/will not edit/);
    expect(alert).toHaveTextContent("Nothing was changed.");
  });
});

describe("a result that is only partly done", () => {
  it("says a project disconnect leaves Codex's shared registration", async () => {
    const user = userEvent.setup();
    fakeApi([project], {}, [], {
      codex: connectedCodexStatus(),
      connectResult: { ok: true, steps: [{ id: "hooks", ok: true, message: "Removed 5 Buddy hooks." }], backups: [], verification: null, afterwards: [], status: makeCodexStatus({ mcp: { state: "registered", scope: "user", detail: null }, overall: "partial" }) },
    });
    renderApp("/integrations");
    await user.click(await (await card("Codex")).findByRole("button", { name: /disconnect…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Disconnect" }));
    expect(await dialog.findByText("Codex is disconnected from this project.")).toBeInTheDocument();
  });

  it("doesn't say disconnected while the hooks for all projects still run here", async () => {
    const user = userEvent.setup();
    const both = connectedStatus();
    fakeApi([project], {}, [], {
      claude: { ...both, hooks: { project: both.hooks.project, user: { file: "u", state: "installed" } } },
      connectResult: { ok: true, steps: [{ id: "hooks", ok: true, message: "Removed 6 Buddy hooks." }], backups: [], verification: null, afterwards: [], status: { ...both, hooks: { project: { file: "p", state: "missing" }, user: { file: "u", state: "installed" } }, mcp: { state: "connected", scope: "user", detail: null } } },
    });
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /disconnect…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Disconnect" }));
    expect(await dialog.findByText("Removed for this project. Claude Code is still set up for all your projects.")).toBeInTheDocument();
    expect(dialog.queryByText("Claude Code is disconnected.")).toBeNull();
  });
});

describe("what the result repeats, and what a write does to what was read before", () => {
  it("says an error once more only as what to do, and drops the promise made before the write", async () => {
    const user = userEvent.setup();
    const broken = "Claude configuration file is corrupted";
    fakeApi([project], {}, [], {
      connectResult: {
        ok: false,
        steps: [{ id: "hooks", ok: true, message: "Hooks written." }, { id: "mcp", ok: false, message: `Could not register the MCP server: ${broken}` }],
        backups: [],
        verification: { hooks: { ok: true, message: "The hook reached Buddy." }, mcp: { ok: false, message: broken } },
        status: { ...connectedStatus(), overall: "partial", mcp: { state: "unknown", scope: null, detail: broken } },
        afterwards: [],
      },
    });
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /connect claude code…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByRole("region", { name: "Record what Claude Code does" });
    expect(dialog.getByText(/Nothing is changed until you confirm/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Connect Claude Code" }));
    expect(await dialog.findByText("That didn't all work. Claude Code couldn't be fully checked.")).toBeInTheDocument();
    expect(dialog.getByRole("list", { name: "What is left to do" })).toHaveTextContent("MCP server: Put that right, then refresh.");
    expect(dialog.queryByText(/Nothing is changed until you confirm/)).toBeNull();
  });

  it("ignores a status poll that began before the write", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    renderApp("/integrations");
    const c = await card("Claude Code");
    await c.findByText("Not connected");
    let answer!: () => void;
    api.agents.statusGate = new Promise<void>((r) => (answer = r));
    await user.click(c.getByRole("button", { name: "Refresh Claude Code" })); // asked before the write, answered after it
    await user.click(c.getByRole("button", { name: /connect claude code…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByRole("region", { name: "Record what Claude Code does" });
    await user.click(dialog.getByRole("button", { name: "Connect Claude Code" }));
    await dialog.findByText("Claude Code is connected.");
    answer();
    await user.click(dialog.getByRole("button", { name: "Done" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(c.getByText("Connected", { selector: "span[data-headline]" })).toBeInTheDocument();
  });
});

describe("a write whose answer was lost", () => {
  const connects = (calls: Parameters<typeof posts>[0]) => posts(calls, "connect").length + posts(calls, "disconnect").length;
  /** Connects, loses the answer, and holds the check that reconciles it until `release`. */
  const lose = async (after?: ReturnType<typeof connectedStatus>) => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    api.agents.connectFails = "network";
    api.agents.statusAfterFailure = after ?? null;
    let release!: () => void;
    api.agents.verifyGate = new Promise<void>((r) => (release = r));
    const view = renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /connect claude code…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByRole("region", { name: "Record what Claude Code does" });
    await user.click(dialog.getByRole("button", { name: "Connect Claude Code" }));
    expect(await dialog.findByText(/may have made some of the changes/)).toBeInTheDocument();
    return { user, api, dialog, release, view };
  };

  it("offers no second write in the dialog or on the page until it knows what happened", async () => {
    const { user, api, dialog } = await lose();
    expect(connects(api.calls)).toBe(1);
    expect(dialog.queryByRole("button", { name: /^(connect|disconnect|reconnect|try again)/i })).toBeNull();
    expect(dialog.queryByRole("radio")).toBeNull();

    await user.click(dialog.getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const c = await card("Claude Code");
    expect(c.getByRole("alert")).toHaveTextContent(/doesn't know yet what the last change did/);
    const button = c.getByRole("button", { name: /connect claude code…/i });
    expect(button).toBeDisabled();
    await user.click(button);
    button.focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(connects(api.calls)).toBe(1);
    // what was read before isn't stated as current anywhere
    expect(screen.getByText("Last known: Claude Code is not connected. Codex is not connected.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Agents, last known: / })).toBeInTheDocument();
    // the other agent isn't held up
    expect((await card("Codex")).getByRole("button", { name: /connect codex…/i })).toBeEnabled();
  });

  it("waits for the check that queues behind the write, then reads the status, before it says anything", async () => {
    const { api, dialog, release } = await lose(connectedStatus());
    const at = api.calls.length;
    expect(posts(api.calls, "verify")).toHaveLength(1);
    expect(dialog.queryByText("Claude Code is connected.")).toBeNull();
    release();
    expect(await dialog.findByText("Claude Code is connected.")).toBeInTheDocument();
    expect(api.calls.slice(at).some((c) => c.method === "GET" && c.url.endsWith("/integrations/claude"))).toBe(true);
    expect(dialog.queryByRole("button", { name: "Try again" })).toBeNull(); // nothing is left to do
    expect(dialog.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("allows a retry once it can say what is left, starting from a new preview", async () => {
    const half = { ...connectedStatus(), overall: "partial" as const, mcp: { state: "missing" as const, scope: null, detail: null } };
    const { user, api, dialog, release } = await lose(half);
    release();
    expect(await dialog.findByText("Claude Code needs attention.")).toBeInTheDocument();
    expect(dialog.getByRole("list", { name: "What is left to do" })).toHaveTextContent(/MCP server/);
    api.agents.connectFails = null;
    const previews = posts(api.calls, "preview").length;
    await user.click(dialog.getByRole("button", { name: "Try again" }));
    await dialog.findByRole("region", { name: "Record what Claude Code does" });
    expect(posts(api.calls, "preview").length).toBeGreaterThan(previews);
    await user.click(dialog.getByRole("button", { name: "Connect Claude Code" }));
    expect(await dialog.findByText("Claude Code is connected.")).toBeInTheDocument();
    expect(connects(api.calls)).toBe(2);
  });

  it("stays blocked when the check fails too, and offers to read again", async () => {
    const { user, api, dialog, release } = await lose();
    api.agents.verifyFails = true;
    release();
    expect(await dialog.findByText(/Buddy still isn't answering/)).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /^(connect|try again)/i })).toBeNull();
    api.agents.verifyFails = false;
    await user.click(dialog.getByRole("button", { name: "Read the checks again" }));
    expect(await dialog.findByText("Claude Code is not connected.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(connects(api.calls)).toBe(1);
  });

  it("isn't forgotten by leaving the page or reloading it", async () => {
    const { api, view } = await lose();
    view.unmount(); // a reload: nothing in memory survives
    renderApp("/integrations");
    const c = await card("Claude Code");
    expect(await c.findByRole("button", { name: /connect claude code…/i })).toBeDisabled();
    api.agents.verifyGate = null;
    expect(connects(api.calls)).toBe(1);
  });

  it("treats a server error the same way, since it may come after a write", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    api.agents.connectFails = "server";
    api.agents.verifyGate = new Promise<void>(() => {});
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /connect claude code…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByRole("region", { name: "Record what Claude Code does" });
    await user.click(dialog.getByRole("button", { name: "Connect Claude Code" }));
    expect(await dialog.findByText(/may have made some of the changes/)).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /^connect/i })).toBeNull();
  });
});

describe("the exact content Buddy will write", () => {
  it("can be reached and scrolled by keyboard, and is whole", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/integrations");
    await user.click(await screen.findByRole("button", { name: /connect claude code…/i }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click((await dialog.findAllByText("Show exactly what will be written"))[0]!);
    const text = dialog.getByRole("region", { name: "What will be written: Record what Claude Code does" });
    expect(text).toHaveAttribute("tabindex", "0");
    expect(text.textContent).toBe('{"hooks":{"Stop":[]}}');
  });
});

describe("the file a connection changes", () => {
  const here = { ...project, rootPath: "C:\\work\\my-app" };
  const openDialog = async (agentName: string, button: RegExp, title: string) => {
    const user = userEvent.setup();
    renderApp("/integrations");
    await user.click(await (await card(agentName)).findByRole("button", { name: button }));
    return { user, dialog: await screen.findByRole("dialog", { name: title }) };
  };

  it.each([
    ["Claude Code", ".claude/settings.local.json"],
    ["Codex", ".codex/hooks.json"],
  ])("is named, with its effect, before %s can be connected", async (name, file) => {
    fakeApi([here]);
    const { user, dialog } = await openDialog(name, /connect .*…/i, `Connect ${name}`);
    const changes = await within(dialog).findByRole("region", { name: "What connecting changes" });
    expect(within(changes).getByText(file)).toBeInTheDocument();
    expect(changes).toHaveTextContent("In your repository");
    expect(changes).toHaveTextContent("Buddy creates this file");
    const go = within(dialog).getByRole("button", { name: `Connect ${name}` });
    expect(changes.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(go).toHaveAccessibleDescription(new RegExp(file.replaceAll(".", "\\.")));

    await user.click(within(dialog).getByRole("radio", { name: /all my projects/i }));
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "What connecting changes" })).toHaveTextContent("In your repositoryNothing changes."));
  });

  it("comes with Codex's exception: its registration is for every project", async () => {
    fakeApi([here]);
    const { dialog } = await openDialog("Codex", /connect codex…/i, "Connect Codex");
    // the choice says it by itself: in a short window the panel's own explanation can start below the fold
    expect(within(dialog).getByRole("radio", { name: /this project only/i })).toHaveAccessibleName(/Codex's MCP registration still covers all your projects\./);
    const changes = await within(dialog).findByRole("region", { name: "What connecting changes" });
    expect(within(changes).getByRole("note")).toHaveTextContent("Outside it, for all your projects");
    expect(within(changes).getByRole("note")).toHaveTextContent("every project, not only my-app");
  });

  it.each([
    ["Claude Code", ".claude/settings.local.json"],
    ["Codex", ".codex/hooks.json"],
  ])("is named again, with what is removed, before %s can be disconnected", async (name, file) => {
    fakeApi([here], {}, [], { claude: connectedStatus(), codex: connectedCodexStatus() });
    const { dialog } = await openDialog(name, /disconnect…/i, `Disconnect ${name}`);
    const changes = within(dialog).getByRole("region", { name: "What disconnecting changes" });
    expect(within(changes).getByText(file)).toBeInTheDocument();
    expect(changes).toHaveTextContent("Buddy removes its own hooks and keeps everything else. The file itself stays.");
    // the choices' own words are about connecting, and would contradict what is said here
    expect(dialog).not.toHaveTextContent(/Recommended|Changes one/);
    expect(within(dialog).getByRole("button", { name: "Disconnect" })).toHaveAccessibleDescription(new RegExp(file.replaceAll(".", "\\.")));
  });
});
