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
        claims: [{ text: "The project started with a single commit.", label: "observed", confidence: "medium", confidenceReason: "The history shows it.", evidence: [commit], alternativeTo: null }],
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

  await expect(page.getByText(/^1 commit · .* · 1 contributor · /)).toBeVisible();
  await expect(page.getByRole("region", { name: "How it developed" })).toContainText("initial");
  await expect(page.getByRole("region", { name: "Where it stands" })).toContainText("On main");
  await expect(page.getByRole("link", { name: "Switch on AI reasoning in Settings" })).toBeVisible();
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
    await expect(ai.getByText(/which is on this computer/)).toBeVisible();
    await expect(ai.getByText("tiny is available.")).toBeVisible();
    const toggle = ai.getByRole("switch", { name: "Use AI reasoning" });
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.screenshot({ path: "test-results/settings-ai.png", fullPage: true });

    await page.getByRole("link", { name: "History" }).click();
    const collect = page.getByRole("button", { name: "Collect the history" });
    await expect(collect.or(page.getByRole("region", { name: "What this project is" }))).toBeVisible();
    if (await collect.isVisible()) await collect.click();
    const explanation = page.getByRole("region", { name: "What this project is" });
    await explanation.getByRole("button", { name: "Explain this project" }).click();
    await expect(explanation.getByText("The project started with a single commit.")).toBeVisible();
    await expect(explanation.getByText("Observed", { exact: true })).toBeVisible();
    await expect(explanation.getByText("Lowered by Buddy")).toHaveCount(0);
    await expect(explanation.getByText("Why the project was started.")).toBeVisible();
    await explanation.getByRole("button", { name: /^Open commit / }).click();
    await expect(page.getByRole("dialog", { name: "initial" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    const questions = page.getByRole("region", { name: "Questions" });
    await page.getByRole("textbox", { name: "Ask about this project" }).fill("How did the project start?");
    await questions.getByRole("button", { name: "Ask" }).click();
    await expect(questions.getByText("The project started with a single commit.")).toBeVisible();
    await expect(questions.getByRole("button", { name: /How did the project start\?/ })).toBeVisible();
    expect(model.asked()).toBe(2);
    await page.screenshot({ path: "test-results/history.png", fullPage: true });

    await questions.getByRole("button", { name: "Delete this conversation…" }).click();
    await page.getByRole("dialog", { name: "Delete this conversation?" }).getByRole("button", { name: "Delete conversation" }).click();
    await expect(questions.getByRole("button", { name: /How did the project start\?/ })).toHaveCount(0);
    await expect(explanation.getByText("The project started with a single commit.")).toBeVisible();
  } finally {
    await model.close();
  }
});
