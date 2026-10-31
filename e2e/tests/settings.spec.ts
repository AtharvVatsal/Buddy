import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

function startSession(dir: string, id: string) {
  const { dataDir, port } = buddy.current;
  return spawnSync(process.execPath, [join(dataDir, "bin", "buddy-hook.mjs"), "SessionStart", "--data-dir", dataDir, "--port", String(port)], {
    cwd: dir,
    input: JSON.stringify({ session_id: id, cwd: dir, hook_event_name: "SessionStart", source: "startup" }),
    encoding: "utf8",
  });
}

test("pausing recording makes Buddy ignore agent activity, and the Sessions page says so", async ({ page }) => {
  const dir = makeProject("shop");
  const project = await addProject(buddy.current, dir);
  await page.goto(`${buddy.current.baseUrl}/settings`);

  const toggle = page.getByRole("switch", { name: "Record agent activity" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(async () => (await buddy.current.api("/api/settings")).body.privacy.recordSessions).toBe(false);

  expect(startSession(dir, "paused-1").status).toBe(0);
  expect((await buddy.current.api(`/api/projects/${project.id}/sessions`)).body.sessions).toEqual([]);

  await page.goto(`${buddy.current.baseUrl}/sessions`);
  await expect(page.getByText(/Recording is paused/)).toBeVisible();
  await page.screenshot({ path: "test-results/settings-paused-sessions.png" });
  await page.goto(`${buddy.current.baseUrl}/settings`);
  await toggle.click();
  await expect(toggle).toBeChecked();
});

test("a backup can be made from Settings and is a real, listed file", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/settings`);
  const storage = page.getByRole("region", { name: "Storage and backups" });
  await expect(storage).toContainText(buddy.current.dataDir);
  await storage.getByRole("button", { name: "Back up now" }).click();
  await expect(storage.getByRole("status")).toContainText("Saved buddy-");
  await expect(storage.getByText("Backups (1)")).toBeVisible();
  const list = (await buddy.current.api("/api/storage")).body.backups as { path: string }[];
  expect(list).toHaveLength(1);
  expect(existsSync(list[0]!.path)).toBe(true);
  await page.screenshot({ path: "test-results/settings-storage.png", fullPage: true });
});

test("deleting recorded sessions asks first", async ({ page }) => {
  const dir = makeProject("shop");
  const project = await addProject(buddy.current, dir);
  startSession(dir, "del-1");
  await expect.poll(async () => (await buddy.current.api(`/api/projects/${project.id}/sessions`)).body.sessions.length).toBe(1);

  await page.goto(`${buddy.current.baseUrl}/settings`);
  await page.getByRole("button", { name: /Delete all…/ }).click();
  const dialog = page.getByRole("dialog", { name: "Delete all recorded sessions?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect((await buddy.current.api(`/api/projects/${project.id}/sessions`)).body.sessions).toHaveLength(1);

  await page.getByRole("button", { name: /Delete all…/ }).click();
  await dialog.getByRole("button", { name: "Delete all sessions" }).click();
  await expect(dialog).toContainText("Deleted 1 session.");
  expect((await buddy.current.api(`/api/projects/${project.id}/sessions`)).body.sessions).toEqual([]);
});
