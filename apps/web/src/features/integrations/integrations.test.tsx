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
    expect(screen.getByText("2.1.316 (Claude Code)")).toBeInTheDocument();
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
    expect(await screen.findByText("Partly connected")).toBeInTheDocument();
    expect(screen.getByText(/Installed, but pointing somewhere else \(reconnect to fix\)/)).toBeInTheDocument();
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
    await screen.findAllByText("Activity hooks");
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
    const { calls } = fakeApi([project]);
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

    expect(await within(dialog).findByText("Connected, with problems.")).toBeInTheDocument();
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
    expect((await card("Codex")).getByText("codex-cli 0.164.0")).toBeInTheDocument();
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
    expect(await codex.findByText("Partly connected")).toBeInTheDocument();
    expect(codex.getByText("Needs your attention")).toBeInTheDocument();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names.indexOf("Codex")).toBeLessThan(names.indexOf("Claude Code"));
  });

  it("leaves an agent that was never connected in its place, without calling it urgent", async () => {
    fakeApi([project], {}, [], { claude: connectedStatus() });
    renderApp("/integrations");
    expect(await (await card("Codex")).findByText("Not connected")).toBeInTheDocument();
    expect(screen.queryByText("Needs your attention")).not.toBeInTheDocument();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names.indexOf("Claude Code")).toBeLessThan(names.indexOf("Codex"));
  });
});

