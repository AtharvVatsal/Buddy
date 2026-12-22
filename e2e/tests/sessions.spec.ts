import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

/** Runs the hook exactly as an agent would: the installed copy in Buddy's data folder, the event JSON on stdin. */
function fireHook(dataDir: string, port: number, cwd: string, event: string, payload: Record<string, unknown>, agent?: "codex") {
  const hook = join(dataDir, "bin", "buddy-hook.mjs");
  const args = [hook, event, "--data-dir", dataDir, "--port", String(port), ...(agent ? ["--agent", agent] : [])];
  const r = spawnSync(process.execPath, args, { cwd, input: JSON.stringify({ session_id: "e2e-session-1", cwd, hook_event_name: event, ...payload }), encoding: "utf8" });
  expect(r.status, "a hook must always exit 0").toBe(0);
  if (event !== "SessionStart") {
    expect(r.stdout, "a hook prints nothing except the session briefing").toBe("");
    return;
  }
  // the session briefing: one JSON object the agent adds to the model's context, and nothing else
  const printed = JSON.parse(r.stdout);
  expect(Object.keys(printed)).toEqual(["hookSpecificOutput"]);
  expect(printed.hookSpecificOutput.hookEventName).toBe("SessionStart");
  expect(printed.hookSpecificOutput.additionalContext).toMatch(/^Buddy project briefing for "/);
}

test("activity reported by the real hook shows up on the Sessions page, without prompts, command text or output", async ({ page }) => {
  const dir = makeProject("shop");
  const project = await addProject(buddy.current, dir);
  const { dataDir, port } = buddy.current;

  fireHook(dataDir, port, dir, "SessionStart", { source: "startup" });
  fireHook(dataDir, port, dir, "UserPromptSubmit", { prompt: "PROMPT-SECRET-123 please fix the login" });
  fireHook(dataDir, port, dir, "PostToolUse", { tool_name: "Edit", tool_input: { file_path: join(dir, "src", "auth", "login.ts") }, tool_response: { filePath: "x" }, duration_ms: 12 });
  fireHook(dataDir, port, dir, "PostToolUse", { tool_name: "PowerShell", tool_input: { command: "pnpm test COMMAND-SECRET-456" }, duration_ms: 900 });
  fireHook(dataDir, port, dir, "PostToolUseFailure", { tool_name: "PowerShell", tool_input: { command: "pnpm test" }, error: "Exit code 1\nOUTPUT-SECRET-789" });

  await page.goto(`${buddy.current.baseUrl}/sessions`);
  await expect(page.getByRole("heading", { name: /Claude Code session/ })).toBeVisible();
  const body = page.locator("body");
  await expect(body).toContainText("Edited");
  await expect(body).toContainText("src/auth/login.ts");
  await expect(body).toContainText("Ran a test command");
  await expect(body).toContainText("failed (exit 1)");
  // the briefing the installed hook printed at session start is recorded as given to this session
  await expect(page.getByRole("region", { name: "What Buddy gave the agent" })).toContainText("Briefing at session start");
  // an event opens in place and says who established each fact
  await page.getByRole("list", { name: "Session timeline" }).getByRole("button", { name: /failed \(exit 1\)/ }).click();
  await expect(page.getByRole("region", { name: "Ran a test command" })).toContainText("Claude Code reported a failure with exit code 1");
  await expect(page.getByRole("region", { name: "Ran a test command" })).toContainText("The command text isn't recorded");
  await page.screenshot({ path: "test-results/sessions-timeline.png", fullPage: true });

  const stored = JSON.stringify((await buddy.current.api(`/api/projects/${project.id}/sessions`)).body);
  for (const secret of ["PROMPT-SECRET-123", "COMMAND-SECRET-456", "OUTPUT-SECRET-789"]) {
    await expect(body).not.toContainText(secret);
    expect(stored).not.toContain(secret);
  }
});

test("a Codex session is labelled as such and shows 'not reported' instead of invented results", async ({ page }) => {
  const dir = makeProject("shop-codex");
  const project = await addProject(buddy.current, dir);
  const { dataDir, port } = buddy.current;
  const call = (event: string, payload: Record<string, unknown>) => fireHook(dataDir, port, dir, event, { session_id: "codex-e2e", ...payload }, "codex");
  call("SessionStart", { source: "startup" });
  call("PostToolUse", { tool_name: "Bash", tool_input: { command: "node test.js" }, tool_response: "FAIL\n" });
  call("PostToolUse", { tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${join(dir, "src", "api.ts")}\n@@\n-x\n+y\n*** End Patch` }, tool_response: "ok" });

  await page.goto(`${buddy.current.baseUrl}/sessions`);
  // the newest project is normally selected, but be explicit
  if (!(await page.getByRole("heading", { name: /Codex session/ }).isVisible().catch(() => false))) {
    await page.getByRole("button", { name: /Switch project/ }).click();
    await page.getByRole("menuitem", { name: new RegExp(project.name) }).click();
  }
  await expect(page.getByRole("heading", { name: /Codex session/ })).toBeVisible();
  await expect(page.locator("body")).toContainText("Codex doesn't tell Buddy whether a call succeeded");
  await expect(page.getByRole("list", { name: "Session timeline" })).toContainText("result not reported");
  await expect(page.locator("body")).toContainText("src/api.ts");
  await expect(page.locator("body")).not.toContainText("failed (exit");
  await page.screenshot({ path: "test-results/sessions-codex.png", fullPage: true });
});

test("on a phone, the session list opens a session, switches between its timeline and details, and goes back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dir = makeProject("shop-phone");
  await addProject(buddy.current, dir);
  const { dataDir, port } = buddy.current;
  fireHook(dataDir, port, dir, "SessionStart", { source: "startup" });
  fireHook(dataDir, port, dir, "PostToolUse", { tool_name: "Edit", tool_input: { file_path: join(dir, "src", "cart.ts") }, tool_response: { filePath: "x" }, duration_ms: 12 });

  await page.goto(`${buddy.current.baseUrl}/sessions`);
  const list = page.getByRole("list", { name: "Sessions" });
  await expect(list).toBeVisible();
  // the list stands alone on a phone: no session is open beside it
  await expect(page.getByRole("heading", { level: 2, name: /Claude Code session/ })).toBeHidden();
  await list.getByRole("button").first().click();
  await expect(page.getByRole("heading", { level: 2, name: /Claude Code session/ })).toBeVisible();
  await expect(list).toBeHidden();
  await expect(page.getByRole("list", { name: "Session timeline" })).toContainText("src/cart.ts");
  await page.getByRole("button", { name: "Session details" }).click();
  await expect(page.getByRole("complementary", { name: "Session details" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Session timeline" })).toBeHidden();
  const width = await page.evaluate("document.documentElement.scrollWidth");
  expect(width).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "All sessions" }).click();
  await expect(list).toBeVisible();
});
