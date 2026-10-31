import { execFileSync } from "node:child_process";
import { addProject, edit, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

test("uncommitted changes show what depends on them, related tests, and a score with its reasons", async ({ page }) => {
  const dir = makeProject("shop");
  await addProject(buddy.current, dir);
  await page.goto(`${buddy.current.baseUrl}/changes`);
  await expect(page.getByRole("heading", { name: "No uncommitted changes" })).toBeVisible();

  // change a sensitive file that other files import
  edit(dir, "src/auth/token.ts", "export function sign(user: string) {\n  return `v2:${user}`;\n}\n");
  await page.getByRole("button", { name: "Refresh" }).click();

  await expect(page.getByRole("heading", { name: /^Changed \(1\)/ })).toBeVisible();
  const risk = page.getByRole("region", { name: /attention$/ });
  await expect(risk).toBeVisible();
  await expect(risk.getByText(/not a probability/)).toBeVisible();
  await expect(risk.getByText("src/auth/token.ts (authentication)")).toBeVisible();

  const affected = page.getByRole("region", { name: /^Files that depend on the change/ });
  await expect(affected).toContainText("src/auth/login.ts");
  await expect(affected).toContainText("src/api.ts");
  await expect(page.getByRole("region", { name: "Tests worth running" })).toContainText("src/api.test.ts");
  await page.screenshot({ path: "test-results/changes-risk.png", fullPage: true });

  // committing the change clears the page again
  execFileSync("git", ["commit", "-am", "token v2"], { cwd: dir, stdio: "ignore" });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("heading", { name: "No uncommitted changes" })).toBeVisible();
});
