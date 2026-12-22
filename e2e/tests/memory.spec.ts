import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

test("a developer saves a decision, finds it by search, and an agent's suggestion needs their approval", async ({ page }) => {
  const project = await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/memory`);

  // save a decision
  await page.getByRole("button", { name: /write the first note|new note/i }).first().click();
  const dialog = page.getByRole("dialog", { name: "New note" });
  await dialog.getByLabel("Kind").selectOption("decision");
  await dialog.getByLabel("Title").fill("Use PostgreSQL for orders");
  await dialog.getByLabel("What should be remembered").fill("Orders need transactions and relational constraints.");
  await dialog.getByRole("button", { name: /^save|^add|^create/i }).click();
  await expect(page.getByText("Use PostgreSQL for orders").first()).toBeVisible();

  // search finds it, and drops it when nothing matches
  const search = page.getByRole("searchbox", { name: "Search notes" });
  await search.fill("transactions");
  await expect(page.getByText("Use PostgreSQL for orders").first()).toBeVisible();
  await search.fill("zebra");
  // the open note stays, marked as hidden by the search: it was opened on purpose
  await expect(page.getByText("No notes match “zebra”")).toBeVisible();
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
  const views = page.getByRole("group", { name: "Views" });
  await expect(views.getByRole("button", { name: /Waiting for review\s*1/ })).toBeVisible();
  await page.screenshot({ path: "test-results/memory-review-waiting.png" });
  await views.getByRole("button", { name: /Waiting for review/ }).click();
  await page.getByRole("button", { name: /Refund totals round half-up/ }).click();
  await page.getByRole("button", { name: "Approve" }).click();

  await expect
    .poll(async () => (await buddy.current.api(`/api/agent/projects/${project.id}/memories/search?q=refund`, { agent: true })).body.memories.length)
    .toBe(1);
});

test("on a phone, every Memory view is in sight and reachable", async ({ page }) => {
  const project = await addProject(buddy.current, makeProject("pocket"));
  await buddy.current.api(`/api/projects/${project.id}/memories`, { method: "POST", body: { category: "decision", title: "Use SQLite locally", content: "One file, no server." } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${buddy.current.baseUrl}/memory`);

  const views = page.getByRole("group", { name: "Views" });
  const labels = ["All active", "Waiting for review", "Never given to an agent", "Pinned", "Outdated", "Archived"];
  for (const label of labels) {
    const button = views.getByRole("button", { name: new RegExp(`^${label}`) });
    await expect(button).toBeVisible();
    // wholly inside the screen: nothing scrolled off to the side
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
  // a string: the e2e package is typed without the DOM
  expect(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")).toBe(0);

  await views.getByRole("button", { name: /^Archived/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Archived/ })).toBeVisible();
  await expect(views.getByRole("button", { name: /^Archived/ })).toHaveAttribute("aria-pressed", "true");
});
