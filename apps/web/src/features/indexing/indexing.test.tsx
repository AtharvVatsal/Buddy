import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { completedRun, fakeApi, project, renderApp, summary } from "@/test/fakeApi";

const emptySummary = { ...summary, fileCount: 0, totalLines: 0, totalBytes: 0, testFileCount: 0, languages: [], topFolders: [], notableFiles: [], indexedAt: null };

describe("codebase index on the overview", () => {
  it("shows real counts and the language share once indexed", async () => {
    fakeApi([project]);
    renderApp("/overview");
    expect(await screen.findByText("1,284")).toBeInTheDocument();
    expect(screen.getByText("96,402")).toBeInTheDocument();
    expect(screen.getByText("5.0 MB")).toBeInTheDocument();
    expect(screen.getByText("31")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /language share by lines: typescript 62%, python 21%, css 17%/i })).toBeInTheDocument();
  });

  it("offers to index a project that has never been indexed, and shows progress after starting", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], { run: null });
    renderApp("/overview");

    expect(await screen.findByRole("heading", { name: "Not indexed yet" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Index this project" }));

    const bar = await screen.findByRole("progressbar", { name: /indexing progress/i });
    expect(bar).toHaveAttribute("aria-valuenow", "10");
    expect(bar).toHaveAttribute("aria-valuemax", "40");
    expect(screen.getByText("Reading 10 of 40 files")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/projects/p1/index")).toBe(true);
  });

  it("follows a running index to completion without a reload", async () => {
    const { idx } = fakeApi([project], {
      run: { ...completedRun, status: "running", phase: "scanning", finishedAt: null, filesProcessed: 300, filesTotal: 1284 },
      summary: emptySummary,
    });
    renderApp("/overview");
    expect(await screen.findByText("Reading 300 of 1,284 files")).toBeInTheDocument();

    idx.run = completedRun;
    idx.summary = summary;
    expect(await screen.findByText("96,402", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows a failed run's reason, keeps the previous index visible and lets the user retry", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], { run: { ...completedRun, status: "failed", error: "The project folder could not be found." } });
    renderApp("/overview");

    expect(await screen.findByText("Indexing didn't finish")).toBeInTheDocument();
    expect(screen.getByText("The project folder could not be found.")).toBeInTheDocument();
    expect(screen.getByText("1,284")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/index"))).toHaveLength(1);
  });

  it("re-indexes on request and disables the button while running", async () => {
    const user = userEvent.setup();
    fakeApi([project]);
    renderApp("/overview");
    await user.click(await screen.findByRole("button", { name: /re-index/i }));
    expect(await screen.findByRole("progressbar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /re-index/i })).toBeDisabled();
  });

  it("is upfront about skipped secrets and partial indexes", async () => {
    fakeApi([project], { run: { ...completedRun, excludedSecrets: 3, truncated: true } });
    renderApp("/overview");
    expect(await screen.findByText(/3 files that look like secrets .* were skipped and never read/i)).toBeInTheDocument();
    expect(screen.getByText(/the index is partial/i)).toBeInTheDocument();
  });

  it("explains an empty project instead of showing zeros", async () => {
    fakeApi([project], { summary: emptySummary });
    renderApp("/overview");
    expect(await screen.findByText(/no files found/i)).toBeInTheDocument();
  });

  it("explains when the index service call fails", async () => {
    fakeApi([project]);
    const real = globalThis.fetch;
    globalThis.fetch = ((url: string, init?: RequestInit) =>
      url.endsWith("/index") && (init?.method ?? "GET") === "GET"
        ? Promise.resolve(new Response(JSON.stringify({ error: { code: "internal_error", message: "x" } }), { status: 500 }))
        : real(url, init)) as typeof fetch;
    renderApp("/overview");
    expect(await screen.findByText("Couldn't load the index")).toBeInTheDocument();
  });
});

describe("codebase page", () => {
  it("breaks the project down by language, folder and notable file", async () => {
    fakeApi([project]);
    renderApp("/codebase?view=structure");

    expect(await screen.findByRole("heading", { level: 1, name: "Codebase" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: /languages by lines/i });
    expect(within(table).getByRole("row", { name: /typescript 800 60,000 62%/i })).toBeInTheDocument();
    expect(within(table).getByRole("row", { name: /python 100 20,000 21%/i })).toBeInTheDocument();
    expect(screen.getByText("src/")).toBeInTheDocument();
    expect(screen.getByText("README.md")).toBeInTheDocument();
    expect(screen.getByText("Node.js manifest")).toBeInTheDocument();
  });

  it("shares the never-indexed state with the overview", async () => {
    fakeApi([project], { run: null });
    renderApp("/codebase?view=structure");
    expect(await screen.findByRole("heading", { name: "Not indexed yet" })).toBeInTheDocument();
  });
});
