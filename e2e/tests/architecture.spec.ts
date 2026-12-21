import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { addProject, expect, makeProject, test, useBuddy } from "../support/buddy";

const buddy = useBuddy();

/** The shop project as a model would draw it: the API uses login and formatting; the report tool's arrow is a guess. */
const PROPOSAL = {
  explanation: "A small shop: an HTTP handler that logs users in and formats the result, and a Python report tool.",
  groups: [{ id: "app", label: "Application", description: null }],
  nodes: [
    { id: "customer", label: "Customer", kind: "actor", description: null, group: null, path: null, packages: [] },
    { id: "api", label: "HTTP API", kind: "interface", description: "Handles requests.", group: "app", path: "src/api.ts", packages: [] },
    { id: "auth", label: "Login", kind: "component", description: "Signs users in.", group: "app", path: "src/auth", packages: [] },
    { id: "util", label: "Formatting", kind: "component", description: null, group: "app", path: "src/util", packages: [] },
    { id: "report", label: "Report tool", kind: "component", description: null, group: null, path: "tools", packages: [] },
  ],
  // api → util is left out on purpose: Buddy adds it from the imports
  edges: [
    { from: "customer", to: "api", label: "sends requests" },
    { from: "api", to: "auth", label: "logs in" },
    { from: "report", to: "auth", label: "reads users" },
  ],
};

/** How the model answers a question about a flow through the diagram above. */
const TRACE = {
  steps: [
    { from: "customer", to: "api", what: "sends a request" },
    { from: "api", to: "auth", what: "checks who is signing in" },
  ],
  cannotTell: "The diagram doesn't show where sessions are kept.",
};

/** Answers the n-th diagram request with the n-th proposal (the last one again after that), and flow questions with TRACE. */
async function fakeModel(proposals: unknown[] = [PROPOSAL]): Promise<{ url: string; asked: () => number; close: () => Promise<void> }> {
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
      if (body.messages[0]!.content.startsWith("You explain how something happens")) return reply(TRACE);
      reply(proposals[Math.min(asked, proposals.length - 1)]);
      asked++;
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    asked: () => asked,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("without AI reasoning, the architecture view says how to get a diagram and leads to the module map", async ({ page }) => {
  await addProject(buddy.current, makeProject("plain"));
  await page.goto(`${buddy.current.baseUrl}/codebase`);
  await expect(page.getByRole("heading", { name: "A diagram can't be made yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Settings" })).toBeVisible();
  await page.getByRole("button", { name: "See the module map" }).click();
  await expect(page.getByRole("group", { name: "Module dependency graph" })).toBeVisible();
  await expect(page).toHaveURL(/view=structure/);
});

test("a model proposes the architecture; Buddy checks every arrow against the imports and shows the evidence", async ({ page }) => {
  const model = await fakeModel();
  try {
    await addProject(buddy.current, makeProject("shop"));
    await buddy.current.api("/api/model-provider", { method: "PUT", body: { endpoint: model.url, model: "tiny", timeoutSeconds: 30, enabled: true } });

    await page.goto(`${buddy.current.baseUrl}/codebase`);
    await expect(page.getByRole("heading", { name: "No architecture diagram yet" })).toBeVisible();
    await page.getByRole("button", { name: "Make a diagram" }).click();

    const diagram = page.getByRole("group", { name: "Architecture diagram" });
    await expect(diagram).toBeVisible({ timeout: 15_000 });
    expect(model.asked()).toBe(1);
    await expect(diagram.getByRole("button", { name: "HTTP API: entry point in Application, src/api.ts" })).toBeVisible();
    const details = page.getByRole("complementary", { name: "Diagram details" });
    await expect(details).toContainText("Buddy added 1 arrow the code shows and the model left out.");
    await expect(details).toContainText("Sent to a model on this computer");
    await page.screenshot({ path: "test-results/architecture.png", fullPage: true });

    await diagram.getByRole("button", { name: /^HTTP API:/ }).click();
    const uses = details.getByRole("list", { name: "Uses" });
    await expect(uses.getByText("Found in the code: 1 import")).toHaveCount(2);
    await uses.getByRole("button", { name: "src/auth/login.ts" }).click();
    await expect(page.getByRole("dialog", { name: "src/auth/login.ts" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    // the lens shows only what HTTP API uses and what uses it: the report tool is a step back, on the whole map
    await expect(diagram.getByRole("button", { name: /^Report tool:/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await diagram.getByRole("button", { name: /^Report tool:/ }).click();
    await expect(details.getByRole("list", { name: "Uses" })).toContainText("Inferred, not in the code");
    await page.screenshot({ path: "test-results/architecture-selected.png", fullPage: true });
    await page.keyboard.press("Escape");

    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download SVG" }).click()]);
    expect(file.suggestedFilename()).toBe("shop-architecture.svg");
    const svg = readFileSync((await file.path())!, "utf8");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toContain("HTTP API");
    expect(svg).not.toContain("var(--");

    const [image] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PNG" }).click()]);
    expect(image.suggestedFilename()).toBe("shop-architecture.png");
    const png = readFileSync((await image.path())!);
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    // drawn at twice the size: the width in the header is at least twice a component's minimum width
    expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(2 * 136);

    await page.getByRole("button", { name: "Full screen" }).click();
    await expect(page.getByRole("dialog", { name: "Architecture diagram" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await model.close();
  }
});

test("goes inside a component, sees its profile and opens its folder", async ({ page }) => {
  const model = await fakeModel();
  try {
    await addProject(buddy.current, makeProject("shop"));
    await buddy.current.api("/api/model-provider", { method: "PUT", body: { endpoint: model.url, model: "tiny", timeoutSeconds: 30, enabled: true } });
    await page.goto(`${buddy.current.baseUrl}/codebase`);
    await page.getByRole("button", { name: "Make a diagram" }).click();
    const diagram = page.getByRole("group", { name: "Architecture diagram" });
    await expect(diagram.getByRole("button", { name: /^Login: component in Application, src\/auth\/, 2 code files; can be opened$/ })).toBeVisible({ timeout: 15_000 });
    expect(model.asked()).toBe(1);

    // Login holds two files, so Buddy draws its inside from them without asking the model
    await diagram.getByRole("button", { name: /^Login:/ }).dblclick();
    await expect(page).toHaveURL(/path=src%2Fauth/);
    const levels = page.getByRole("navigation", { name: "Architecture levels" });
    await expect(levels.getByText("Login")).toHaveAttribute("aria-current", "page");
    await expect(diagram.getByRole("button", { name: "login.ts: component, src/auth/login.ts" })).toBeVisible();
    await expect(diagram.getByRole("button", { name: "HTTP API: around this folder. Opens the level above" })).toBeVisible();
    await expect(page.getByText(/^Made .+ by Buddy from the files$/)).toBeVisible();
    expect(model.asked()).toBe(1);
    await page.screenshot({ path: "test-results/architecture-inside.png", fullPage: true });

    await levels.getByRole("link", { name: "shop" }).click();
    await expect(page).not.toHaveURL(/path=/);
    await diagram.getByRole("button", { name: /^Login:/ }).click();
    const profile = page.getByRole("region", { name: "About Login" });
    await expect(profile.getByRole("heading", { name: "Size" })).toBeVisible();
    await expect(profile).toContainText("2 code files");
    await expect(profile).toContainText("History hasn't been collected for this project.");
    await expect(profile.getByRole("heading", { name: "In the model's words" })).toBeVisible();

    await page.getByRole("button", { name: "Open the code of Login" }).click();
    await expect(page).toHaveURL(/view=structure&path=src%2Fauth/);
    await expect(page.getByRole("heading", { name: "src/auth/" })).toBeVisible();
    await page.getByRole("button", { name: "src/auth/token.ts" }).click();
    await expect(page.getByRole("dialog", { name: "src/auth/token.ts" })).toBeVisible();
    expect(model.asked()).toBe(1);
  } finally {
    await model.close();
  }
});

test("traces a flow, then compares with an older diagram and deletes it", async ({ page }) => {
  // the second answer renames Login and leaves out the report tool
  const second = { ...PROPOSAL, nodes: PROPOSAL.nodes.filter((n) => n.id !== "report").map((n) => (n.id === "auth" ? { ...n, label: "Sign-in" } : n)), edges: PROPOSAL.edges.filter((e) => e.from !== "report") };
  const model = await fakeModel([PROPOSAL, second]);
  try {
    await addProject(buddy.current, makeProject("shop"));
    await buddy.current.api("/api/model-provider", { method: "PUT", body: { endpoint: model.url, model: "tiny", timeoutSeconds: 30, enabled: true } });
    await page.goto(`${buddy.current.baseUrl}/codebase`);
    await page.getByRole("button", { name: "Make a diagram" }).click();
    const diagram = page.getByRole("group", { name: "Architecture diagram" });
    await expect(diagram.getByRole("button", { name: /^Login:/ })).toBeVisible({ timeout: 15_000 });

    const flows = page.getByRole("region", { name: "Trace a flow" });
    await flows.getByRole("textbox", { name: "Question about a flow" }).fill("How does a request get signed in?");
    await flows.getByRole("button", { name: "Trace" }).click();
    await flows.getByRole("button", { name: "How does a request get signed in?", exact: true }).click({ timeout: 15_000 });
    const panel = page.getByRole("complementary", { name: "Diagram details" });
    await expect(panel.getByRole("heading", { name: "How does a request get signed in?" })).toBeVisible();
    const steps = panel.getByRole("list", { name: "Steps" });
    await expect(steps).toContainText("HTTP API → Login");
    await expect(steps).toContainText(/Found in the code: \d+ imports?/);
    await expect(steps).toContainText("Inferred, not in the code");
    await expect(panel).toContainText("What the diagram can't show: The diagram doesn't show where sessions are kept.");
    await expect(page.locator('[data-edge="api>auth"]')).toContainText("2");
    await page.screenshot({ path: "test-results/architecture-trace.png", fullPage: true });
    await panel.getByRole("button", { name: "Close the flow" }).click();

    await page.getByRole("button", { name: "Make a new diagram" }).click();
    await expect(diagram.getByRole("button", { name: /^Sign-in:/ })).toBeVisible({ timeout: 15_000 });
    expect(model.asked()).toBe(2);

    const older = page.getByRole("combobox", { name: "Compare with an older diagram" });
    await older.selectOption({ index: 1 });
    const changes = page.getByRole("region", { name: "What changed" });
    await expect(changes.getByRole("list", { name: "Renamed" })).toContainText("Login → Sign-in");
    await expect(changes.getByRole("list", { name: "Removed" })).toContainText("Report tool");
    await expect(page.locator('[data-node="gone:report"]')).toContainText("Report tool");
    await page.screenshot({ path: "test-results/architecture-compare.png", fullPage: true });
    await page.getByRole("button", { name: "Stop comparing" }).click();

    await page.getByRole("combobox", { name: "Diagram shown" }).selectOption({ index: 1 });
    await expect(page.getByText(/^An older diagram, made /)).toBeVisible();
    await page.getByRole("button", { name: "Delete this diagram" }).click();
    await page.getByRole("dialog", { name: "Delete this diagram?" }).getByRole("button", { name: "Delete diagram" }).click();
    await expect(page.getByRole("combobox", { name: "Diagram shown" })).toHaveCount(0);
    await expect(diagram.getByRole("button", { name: /^Sign-in:/ })).toBeVisible();
  } finally {
    await model.close();
  }
});
