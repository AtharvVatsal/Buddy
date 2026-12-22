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

test("choosing a shorter retention period does nothing until it is confirmed, and cancelling keeps the saved one", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop"));
  const kept = async () => (await buddy.current.api("/api/settings")).body.privacy.sessionRetentionDays as number | null;
  let saves = 0;
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith("/api/settings")) saves++;
  });
  await page.goto(`${buddy.current.baseUrl}/settings`);
  const privacy = page.getByRole("region", { name: "Privacy" });
  const period = privacy.getByRole("combobox", { name: "Keep recorded sessions for" });

  // through the list with real keys, and away from it
  await period.focus();
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "End", "Home", "ArrowDown", "Tab"]) await page.keyboard.press(key);
  await expect(privacy.getByText(/Not saved yet/)).toBeVisible();
  expect(saves).toBe(0);
  expect(await kept()).toBeNull();

  await period.selectOption("7");
  await privacy.getByRole("button", { name: "Save…" }).click();
  const dialog = page.getByRole("dialog", { name: "Keep recorded sessions for only 7 days?" });
  await expect(dialog).toContainText("every session in every project");
  await expect(dialog.getByRole("button", { name: "Keep the current setting" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(saves).toBe(0);
  await expect(period).toHaveValue("");

  await period.selectOption("30");
  await privacy.getByRole("button", { name: "Save…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete older sessions" }).click();
  await expect(privacy.getByText("Saved. Older sessions were deleted.")).toBeVisible();
  expect(await kept()).toBe(30);
  // longer needs no question
  await period.selectOption("90");
  await privacy.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(kept).toBe(90);
  expect(saves).toBe(2);
});

test("the section list follows the page after a jump, even when no input scrolled it", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/settings`);
  await expect(page.getByRole("checkbox").first()).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  const marked = nav.locator('[aria-current="location"]');
  const scrolled = async () => (await page.evaluate("window.scrollY")) as number;

  // moved away while it is still gliding there
  await nav.getByRole("link", { name: "Indexing" }).click();
  await expect.poll(scrolled).toBeGreaterThan(200);
  await page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })"); // as find in page does: no input event
  await expect(marked).toHaveText("Privacy");

  // and after it has come to rest there
  await nav.getByRole("link", { name: "Indexing" }).click();
  let before = -1;
  await expect.poll(async () => { const was = before; before = await scrolled(); return before > 0 && before === was; }, { intervals: [400] }).toBe(true);
  await expect(marked).toHaveText("Indexing");
  await page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })");
  await expect(marked).toHaveText("Privacy");
});

test("a switch shows what is saved when its answer is lost", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/settings`);
  const toggle = page.getByRole("switch", { name: "Re-index when files change" });
  await expect(toggle).toBeChecked();
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await route.fetch(); // the change is made
    await route.abort(); // and the answer never comes
  });
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  expect((await buddy.current.api("/api/settings")).body.indexing.autoReindex).toBe(false);
  await expect(page.getByRole("region", { name: "Indexing" }).getByRole("alert")).toHaveCount(0);
});
