import { expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

test("a first-time visitor adds a project and sees it indexed", async ({ page }) => {
  const project = makeProject("shop");
  await page.goto(buddy.current.baseUrl);
  await expect(page.getByRole("heading", { name: /A map of your project/ })).toBeVisible();
  // what Buddy changes in a repository is on the page before one is added
  await expect(page.getByText(/Buddy may add or update that agent's project-level configuration file in your repository/)).toBeVisible();

  await page.getByLabel("Project folder").fill(project);
  await page.getByRole("button", { name: "Add project" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(page.getByText("Indexed just now.")).toBeVisible();
  await page.screenshot({ path: "test-results/onboarding-overview.png", fullPage: true });
});

test("a folder that does not exist is refused with a reason, and the dialog stays open", async ({ page }) => {
  await page.goto(buddy.current.baseUrl);
  // by now a project exists, so the way to add another is the project switcher
  await page.getByRole("button", { name: /Switch project/ }).click();
  await page.getByRole("menuitem", { name: /Add project/ }).click();
  await page.getByLabel("Project folder").fill("C:\\definitely\\not\\here");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Project folder")).toBeVisible();
  await page.screenshot({ path: "test-results/onboarding-invalid-path.png" });
});
