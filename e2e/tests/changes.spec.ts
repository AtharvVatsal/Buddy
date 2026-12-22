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

  const rail = page.getByRole("complementary", { name: "Changed files" });
  await expect(rail).toContainText("1 file");
  await expect(rail.getByRole("button", { name: /src\/auth\/token\.ts/ })).toBeVisible();
  const risk = page.getByRole("region", { name: /attention$/ });
  await expect(risk).toBeVisible();
  await expect(risk.getByText(/not a probability/)).toBeVisible();

  // the score's reasons open to their evidence
  const evidence = page.getByRole("complementary", { name: "Evidence" });
  await evidence.getByRole("button", { name: /Touches sensitive code/ }).click();
  await expect(evidence.getByText("src/auth/token.ts (authentication)")).toBeVisible();

  const affected = page.getByRole("region", { name: /^Files that could be affected/ });
  await expect(affected).toContainText("src/auth/login.ts");
  await expect(affected).toContainText("src/api.ts");
  await expect(page.getByRole("region", { name: "Tests worth running" })).toContainText("src/api.test.ts");

  // one file: what it reaches, and the rule that names it
  await rail.getByRole("button", { name: /src\/auth\/token\.ts/ }).click();
  const file = page.getByRole("article", { name: "src/auth/token.ts" });
  await expect(file.getByRole("region", { name: /^What it could affect/ })).toContainText("src/auth/login.ts");
  await expect(file.getByRole("region", { name: "Rules that name this file" })).toContainText("Touches sensitive code");
  await page.screenshot({ path: "test-results/changes-risk.png", fullPage: true });

  // on a phone the rail, the investigation and the evidence stack without sideways scrolling
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(file).toBeVisible();
  expect(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // committing the change clears the page again
  execFileSync("git", ["commit", "-am", "token v2"], { cwd: dir, stdio: "ignore" });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("heading", { name: "No uncommitted changes" })).toBeVisible();
});
