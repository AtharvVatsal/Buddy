import { existsSync } from "node:fs";
import { join } from "node:path";
import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

test("the connect wizard shows exactly what it would change and changes nothing until confirmed", async ({ page }) => {
  const dir = makeProject("shop");
  await addProject(buddy.current, dir);
  await page.goto(`${buddy.current.baseUrl}/integrations`);

  const claude = page.getByRole("region", { name: "Claude Code" });
  await claude.getByRole("button", { name: /Connect Claude Code/ }).click();

  const dialog = page.getByRole("dialog", { name: "Connect Claude Code" });
  await expect(dialog.getByRole("region", { name: "Record what Claude Code does" })).toBeVisible();
  await expect(dialog).toContainText(".claude/settings.local.json");
  // the hook it would install lives in Buddy's data folder, not in this checkout
  await dialog.getByText("Show exactly what will be written").first().click();
  await expect(dialog).toContainText("bin/buddy-hook.mjs");
  await page.screenshot({ path: "test-results/integrations-connect-preview.png" });

  // on a phone the real paths wrap inside the dialog instead of running past its edge
  await page.setViewportSize({ width: 390, height: 844 });
  const sideways = "(() => { const el = document.querySelector('[role=dialog]'); return el.scrollWidth - el.clientWidth; })()";
  expect(await page.evaluate(sideways)).toBeLessThanOrEqual(0);
  expect(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")).toBeLessThanOrEqual(0);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(existsSync(join(dir, ".claude"))).toBe(false); // nothing was written

  // each check states what it found in words
  const checks = claude.getByRole("list", { name: "Claude Code checks" });
  await expect(checks.getByRole("listitem", { name: "Hooks for this project: not set up" })).toContainText("settings.local.json");
  await expect(checks.getByRole("listitem", { name: "Lost activity: for information" })).toContainText("None reported");
});

test("the Codex wizard says what Codex does not report, and that the hooks must be reviewed in Codex", async ({ page }) => {
  const dir = makeProject("shop");
  await addProject(buddy.current, dir);
  await page.goto(`${buddy.current.baseUrl}/integrations`);
  const codex = page.getByRole("region", { name: "Codex" });
  await codex.getByRole("button", { name: /Connect Codex/ }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Codex" });
  await expect(dialog).toContainText("After connecting, you still need to:");
  await expect(dialog).toContainText("/hooks");
  await expect(dialog).toContainText("does not tell Buddy whether a tool call succeeded");
  await page.screenshot({ path: "test-results/integrations-codex-preview.png" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(existsSync(join(dir, ".codex"))).toBe(false);
});

test("after a connect whose answer was lost, no second one can start until the checks have been read again", async ({ page }) => {
  const dir = makeProject("shop");
  await addProject(buddy.current, dir);
  let connects = 0;
  await page.route("**/integrations/claude/connect", (route) => {
    connects++;
    return route.abort(); // the write never leaves the browser, so nothing is changed here
  });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/integrations/claude/verify", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${buddy.current.baseUrl}/integrations`);
  const claude = page.getByRole("region", { name: "Claude Code", exact: true });
  await claude.getByRole("button", { name: /Connect Claude Code/ }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Claude Code" });
  await dialog.getByRole("button", { name: "Connect Claude Code" }).click();

  await expect(dialog.getByText("Buddy's answer didn't arrive.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^(connect|try again)/i })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(claude.getByRole("button", { name: /Connect Claude Code/ })).toBeDisabled();
  await page.reload();
  await expect(claude.getByRole("button", { name: /Connect Claude Code/ })).toBeDisabled();
  expect(connects).toBe(1);

  release();
  await expect(claude.getByRole("button", { name: /Connect Claude Code/ })).toBeEnabled({ timeout: 30_000 });
  expect(existsSync(join(dir, ".claude"))).toBe(false);
});
