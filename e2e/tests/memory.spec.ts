import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

test("a developer saves a decision, finds it by search, and an agent's suggestion needs their approval", async ({ page }) => {
  const project = await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/memory`);

  // save a decision
  await page.getByRole("button", { name: /write the first memory|new memory/i }).first().click();
  const dialog = page.getByRole("dialog", { name: "New memory" });
  await dialog.getByLabel("Kind").selectOption("decision");
  await dialog.getByLabel("Title").fill("Use PostgreSQL for orders");
  await dialog.getByLabel("What should be remembered").fill("Orders need transactions and relational constraints.");
  await dialog.getByRole("button", { name: /^save|^add|^create/i }).click();
  await expect(page.getByText("Use PostgreSQL for orders").first()).toBeVisible();

  // search finds it, and drops it when nothing matches
  const search = page.getByRole("searchbox", { name: "Search memories" });
  await search.fill("transactions");
  await expect(page.getByText("Use PostgreSQL for orders").first()).toBeVisible();
  await search.fill("zebra");
  await expect(page.getByText("No memories match “zebra”")).toBeVisible(); // (the open note stays in the detail pane: it was selected on purpose)
  await search.fill("");

  // an agent suggests a note: it is queued for review and invisible to agents until approved
  const suggested = await buddy.current.api(`/api/agent/projects/${project.id}/memories`, {
    method: "POST",
    agent: true,
    body: { category: "debugging_lesson", title: "Refund totals round half-up", content: "Rounding differs between capture and refund." },
  });
  expect(suggested.status).toBe(201);
  const hidden = await buddy.current.api(`/api/agent/projects/${project.id}/memories/search?q=refund`, { agent: true });
  expect(hidden.body.memories).toEqual([]);

  await page.reload();
  await expect(page.getByText(/waiting for your review|suggested/i).first()).toBeVisible();
  await page.screenshot({ path: "test-results/memory-review-banner.png" });
  await page.getByRole("button", { name: /^Review/ }).click();
  await page.getByText("Refund totals round half-up").first().click();
  await page.getByRole("button", { name: "Mark as verified" }).click();

  await expect
    .poll(async () => (await buddy.current.api(`/api/agent/projects/${project.id}/memories/search?q=refund`, { agent: true })).body.memories.length)
    .toBe(1);
});
