import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

test("the code structure appears after indexing, and a definition can be found and inspected", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/codebase`);
  // the page opens on the architecture view; the module map is on the other tab
  await page.getByRole("tab", { name: "Files and structure" }).click();

  const structure = page.getByRole("region", { name: /code structure/i });
  await expect(structure.getByText(/definitions,/)).toBeVisible();
  await expect(structure.getByText(/imports between project files/)).toBeVisible();

  // the module graph: pick a module with the keyboard
  const graph = structure.getByRole("group", { name: "Module dependency graph" });
  await expect(graph).toBeVisible();
  const src = graph.getByRole("button", { name: /^src\/\w+|^src:/ }).first();
  await src.focus();
  await page.keyboard.press("Enter");
  await expect(structure.getByRole("complementary", { name: "Module details" })).toContainText("src");
  await page.screenshot({ path: "test-results/codebase-structure.png", fullPage: true });

  // find a function by part of its name and open its file
  await structure.getByRole("textbox", { name: "Function, class or type name" }).fill("login");
  await structure.getByRole("button", { name: /login/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "src/auth/login.ts" });
  await expect(dialog).toContainText("src/auth/token.ts"); // what it imports
  await expect(dialog).toContainText("src/api.ts"); // what uses it
  await expect(dialog.getByText("detected").first()).toBeVisible();
  await page.screenshot({ path: "test-results/codebase-file-inspector.png" });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Python files are part of the map too", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop2"));
  await page.goto(`${buddy.current.baseUrl}/codebase?view=structure`);
  const structure = page.getByRole("region", { name: /code structure/i });
  await structure.getByRole("textbox", { name: "Function, class or type name" }).fill("Report");
  await structure.getByRole("button", { name: /Report/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "tools/report.py" });
  await expect(dialog).toContainText("tools/helpers.py");
});
