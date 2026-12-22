import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

/** A model on this computer that speaks the OpenAI-compatible protocol and cites the first commit it is given. */
async function fakeModel(): Promise<{ url: string; asked: () => number; close: () => Promise<void> }> {
  let asked = 0;
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "tiny" }] }));
      const body = JSON.parse(raw) as { messages: { role: string; content: string }[] };
      const reply = (content: unknown) => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
      if (body.messages[0]!.content.includes('{"answer": <integer>}')) return reply({ answer: 4 });
      asked++;
      const commit = /\{"id":"(E\d+)","what":"commit /.exec(body.messages[1]!.content)![1];
      reply({
        claims: [{ text: "The first commit is the initial one.", label: "observed", confidence: "medium", confidenceReason: "The history shows it.", evidence: [commit], alternativeTo: null }],
        cannotTell: ["Why the project was started."],
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    asked: () => asked,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("collects a project's history and shows what was collected, with no model at all", async ({ page }) => {
  await addProject(buddy.current, makeProject("shop"));
  await page.goto(`${buddy.current.baseUrl}/history`);
  await expect(page.getByRole("heading", { name: "Buddy hasn't read this project's history yet" })).toBeVisible();
  await page.getByRole("button", { name: "Collect the history" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "How shop came to be" })).toBeVisible();
  await expect(page.getByText(/^1 commit by 1 contributor since /)).toBeVisible();
  // one commit, all of it known: drawn as itself, not as a day's bar
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByRole("img", { name: /^1 commit, each drawn at the time Git recorded it/ })).toBeVisible();
  const record = page.getByRole("region", { name: "The record" });
  await expect(record.getByRole("heading", { level: 3, name: /^#1 · / })).toBeVisible();
  await expect(record.getByRole("list", { name: "Commits on main" })).toContainText("initial");
  await record.getByRole("list", { name: "Commits on main" }).getByRole("button", { name: /initial/ }).click();
  await expect(page.getByRole("dialog", { name: "initial" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  expect(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")).toBeLessThanOrEqual(0);
  await expect(page.getByRole("region", { name: "Where it stands" })).toContainText("On main");
  await expect(page.getByRole("link", { name: "Switch on AI reasoning in Settings" })).toBeVisible();
  await page.getByRole("tab", { name: "Questions" }).click();
  await expect(page.getByRole("textbox", { name: "Ask about this project" })).toBeDisabled();
});

test("a model chosen in Settings explains the project and answers questions, with evidence to open", async ({ page }) => {
  const model = await fakeModel();
  try {
    // runs alone as well as after the test above
    if ((await buddy.current.api("/api/projects")).body.length === 0) await addProject(buddy.current, makeProject("shop"));
    await page.goto(`${buddy.current.baseUrl}/settings`);
    const ai = page.getByRole("region", { name: "AI reasoning" });
    await ai.getByRole("textbox", { name: "Endpoint" }).fill(model.url);
    await ai.getByRole("combobox", { name: "Model" }).fill("tiny");
    await ai.getByRole("button", { name: "Save" }).click();
    await ai.getByRole("button", { name: "Check the endpoint" }).click();
    // where the endpoint is, once checked, and no claim about where the model behind it runs
    await expect(ai.getByText(/The endpoint is on this computer; Buddy can't see whether the server there passes the text on/)).toBeVisible();
    await expect(ai.getByText("tiny is available.")).toBeVisible();
    const toggle = ai.getByRole("switch", { name: "Use AI reasoning" });
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.screenshot({ path: "test-results/settings-ai.png", fullPage: true });

    await page.getByRole("navigation", { name: "Project" }).getByRole("link", { name: "History" }).click();
    const collect = page.getByRole("button", { name: "Collect the history" });
    await expect(collect.or(page.getByRole("tab", { name: "Explanation" }))).toBeVisible();
    if (await collect.isVisible()) await collect.click();
    await page.getByRole("tab", { name: "Explanation" }).click();
    const explanation = page.getByRole("tabpanel", { name: "Explanation" });
    await explanation.getByRole("button", { name: "Explain this project" }).click();
    await expect(explanation.getByText("The first commit is the initial one.")).toBeVisible();
    await expect(explanation.getByText("Observed", { exact: true })).toBeVisible();
    await expect(explanation.getByText("Lowered by Buddy")).toHaveCount(0);
    await expect(explanation.getByText("Why the project was started.")).toBeVisible();
    await explanation.getByRole("button", { name: /^initial/ }).click();
    await expect(page.getByRole("dialog", { name: "initial" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    await page.getByRole("tab", { name: /^Questions/ }).click();
    const questions = page.getByRole("tabpanel", { name: /^Questions/ });
    await questions.getByRole("textbox", { name: "Ask about this project" }).fill("How did the project start?");
    await questions.getByRole("button", { name: "Ask" }).click();
    await expect(questions.getByText("The first commit is the initial one.")).toBeVisible();
    await expect(questions.getByRole("combobox", { name: "Conversation" })).toHaveValue(/.+/);
    expect(model.asked()).toBe(2);
    await page.screenshot({ path: "test-results/history.png", fullPage: true });

    await questions.getByRole("button", { name: "Delete this conversation…" }).click();
    await page.getByRole("dialog", { name: "Delete this conversation?" }).getByRole("button", { name: "Delete conversation" }).click();
    await expect(questions.getByRole("combobox", { name: "Conversation" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Explanation" }).click();
    await expect(explanation.getByText("The first commit is the initial one.")).toBeVisible();
  } finally {
    await model.close();
  }
});
