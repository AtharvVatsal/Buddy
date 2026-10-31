import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { addProject, expect, makeProject, startBuddy, tempDir, test } from "../support/buddy";

const CLI = fileURLToPath(new URL("../../packages/cli/bin/buddy.mjs", import.meta.url));
const buddyCli = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

/**
 * The experiment from the product spec (§18.2): save a decision, shut everything down, start again, and have a
 * fresh agent session get that decision back — here through the installed single-file MCP server, run with plain node.
 */
test("a decision survives a restart and is served to a brand-new agent session", async ({ page }) => {
  const dataDir = join(tempDir("persist"), "buddy");
  const project = makeProject("shop");

  const first = await startBuddy({ dataDir });
  const added = await addProject(first, project);
  const created = await first.api(`/api/projects/${added.id}/memories`, {
    method: "POST",
    body: { category: "decision", title: "Never replace the JWT authentication", content: "Other services parse the token format.", reason: "Compatibility", relatedFiles: ["src/auth/token.ts"] },
  });
  expect(created.status).toBe(201);
  await first.stop();
  await expect.poll(async () => fetch(`${first.baseUrl}/api/health`).then(() => true, () => false)).toBe(false);

  // a different port: nothing can be answering from memory
  const second = await startBuddy({ dataDir });
  try {
    await page.goto(`${second.baseUrl}/memory`);
    await expect(page.getByText("Never replace the JWT authentication").first()).toBeVisible();
    await page.screenshot({ path: "test-results/persistence-after-restart.png" });

    const client = new Client({ name: "fresh-agent-session", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(dataDir, "bin", "buddy-mcp.mjs")],
      cwd: project,
      env: { BUDDY_DATA_DIR: dataDir, BUDDY_PORT: String(second.port) },
    });
    await client.connect(transport);
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toEqual(expect.arrayContaining(["buddy_get_context", "buddy_get_related_files", "buddy_check_change_impact", "buddy_find_symbol"]));
      const context = await client.callTool({ name: "buddy_get_context", arguments: { task: "Replace the authentication system with sessions", files: ["src/auth/token.ts"] } });
      const text = (context.content as { type: string; text: string }[]).map((c) => c.text).join("\n");
      expect(text).toContain("Never replace the JWT authentication");
      expect(text).toContain("Other services parse the token format.");

      const related = await client.callTool({ name: "buddy_get_related_files", arguments: { path: "src/auth/token.ts" } });
      expect((related.content as { text: string }[])[0]!.text).toContain("src/auth/login.ts");
    } finally {
      await client.close();
    }
  } finally {
    await second.stop();
  }
});

test("a backup restores Buddy to how it was, and keeps what it replaced", async () => {
  const dataDir = join(tempDir("restore"), "buddy");
  const project = makeProject("shop");

  const run1 = await startBuddy({ dataDir });
  const added = await addProject(run1, project);
  await run1.api(`/api/projects/${added.id}/memories`, { method: "POST", body: { category: "decision", title: "Keep this one", content: "It was there when the backup was made." } });
  const backup = await run1.api("/api/storage/backups", { method: "POST" });
  expect(backup.status).toBe(201);
  await run1.api(`/api/projects/${added.id}/memories`, { method: "POST", body: { category: "decision", title: "Added after the backup", content: "This should be gone after the restore." } });

  // restoring while Buddy is running is refused
  const refused = buddyCli(["restore", backup.body.path, "--yes", "--port", String(run1.port), "--data-dir", dataDir]);
  expect(refused.status).toBe(1);
  expect(refused.stderr).toMatch(/Buddy is running/);
  await run1.stop();

  const restored = buddyCli(["restore", backup.body.path, "--yes", "--data-dir", dataDir]);
  expect(restored.status, restored.stderr).toBe(0);
  expect(restored.stdout).toMatch(/The database it replaced is at/);

  const run2 = await startBuddy({ dataDir });
  try {
    const titles = ((await run2.api(`/api/projects/${added.id}/memories`)).body as { title: string }[]).map((m) => m.title);
    expect(titles).toEqual(["Keep this one"]);
  } finally {
    await run2.stop();
  }
});

test("buddy doctor describes a stopped and a running Buddy", async () => {
  const dataDir = join(tempDir("doctor"), "buddy");
  const b = await startBuddy({ dataDir });
  try {
    const running = buddyCli(["doctor", "--port", String(b.port), "--data-dir", dataDir]);
    expect(running.status, running.stdout).toBe(0);
    expect(running.stdout).toContain("running at");
    expect(running.stdout).toMatch(/Agent files\s+hook and MCP server installed/);
  } finally {
    await b.stop();
  }
  const stopped = buddyCli(["doctor", "--port", String(b.port), "--data-dir", dataDir]);
  expect(stopped.stdout).toContain("not answering");
  expect(stopped.stdout).toContain("buddy start");
});
