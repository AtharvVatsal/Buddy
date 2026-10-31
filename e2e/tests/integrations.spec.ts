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

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(existsSync(join(dir, ".claude"))).toBe(false); // nothing was written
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
