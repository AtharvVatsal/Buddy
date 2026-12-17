import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { completedRun, fakeApi, makeAnalysis, makeCodeSummary, makeFileDetail, project, renderApp } from "@/test/fakeApi";

/** The Codebase page needs an index before it shows anything; these tests start from a completed one. */
const open = async (agentState = {}) => {
  const api = fakeApi([project], { run: completedRun }, [], agentState);
  renderApp("/codebase?view=structure");
  return api;
};
const section = async () => within(await screen.findByRole("region", { name: /code structure/i }));

describe("code structure on the Codebase page", () => {
  it("summarises what was read, in plain counts, and says what was left out", async () => {
    await open();
    const s = await section();
    expect(await s.findByText(/24 files \(TypeScript, Python\), 130 definitions/)).toBeInTheDocument();
    expect(s.getByText(/60 imports between project files, 29 from outside packages/)).toBeInTheDocument();
    expect(s.getByText(/1 import that could not be matched to a file/)).toBeInTheDocument();
    expect(s.getByText(/3 test links inferred from file names/)).toBeInTheDocument();
    expect(s.getByText(/2 source files in other languages are not part of this map/)).toBeInTheDocument();
  });

  it("flags files that were too large or had syntax errors", async () => {
    await open({ code: makeCodeSummary({ skipped: { tooLarge: 1, unreadable: 1, syntaxErrors: 2 }, unsupportedCodeFiles: 0 }) });
    const s = await section();
    expect(await s.findByText(/2 files couldn't be read \(too large or unreadable\)/)).toBeInTheDocument();
    expect(s.getByText(/2 files had syntax errors and may be incomplete/)).toBeInTheDocument();
  });

  it("draws the module graph and lets the keyboard or the mouse pick a module", async () => {
    const user = userEvent.setup();
    await open();
    const s = await section();
    const web = await s.findByRole("button", { name: /apps\/web: 8 source files, depends on 1 modules, used by 0/ });
    expect(s.getByRole("group", { name: "Module dependency graph" })).toBeInTheDocument();
    expect(s.getByText(/Select a module to see what it depends on/)).toBeInTheDocument();

    await user.click(web);
    expect(web).toHaveAttribute("aria-pressed", "true");
    const panel = s.getByRole("complementary", { name: "Module details" });
    expect(within(panel).getByRole("heading", { name: "apps/web" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "packages/shared" })).toBeInTheDocument();
    expect(within(panel).getByText("12 imports")).toBeInTheDocument();
    expect(within(panel).getByText("react")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "packages/shared" })); // follow a dependency
    expect(within(s.getByRole("complementary", { name: "Module details" })).getByRole("heading", { name: "packages/shared" })).toBeInTheDocument();

    const shared = s.getByRole("button", { name: /packages\/shared: 8 source files/ });
    shared.focus();
    await user.keyboard("{Enter}"); // toggles the selection off
    expect(s.getByText(/Select a module to see what it depends on/)).toBeInTheDocument();
  });

  it("says when there is nothing to map", async () => {
    await open({ modules: { modules: [{ name: "(root)", files: 2, codeFiles: 0, lines: 10, symbols: 0, testFiles: 0, dependsOn: [], usedBy: [], packages: [] }], truncated: false } });
    expect(await (await section()).findByText(/No analysed source files, so there is nothing to map yet/)).toBeInTheDocument();
  });
});

describe("analysis states", () => {
  it("offers to read the code when it never has been", async () => {
    await open({ code: makeCodeSummary({ analysis: null }) });
    const s = await section();
    expect(await s.findByText("The code hasn't been read yet")).toBeInTheDocument();
    expect(s.getByRole("button", { name: "Analyse code" })).toBeEnabled();
  });

  it("shows progress while it runs and then the result, without a reload", async () => {
    const api = await open({ code: makeCodeSummary({ analysis: makeAnalysis({ status: "running", phase: "parsing", finishedAt: null, filesTotal: 100, filesParsed: 30, filesUnchanged: 10 }) }) });
    const s = await section();
    expect(await s.findByText("Reading code… 40 of 100 files")).toBeInTheDocument();
    expect(s.getByRole("button", { name: "Analyse again" })).toBeDisabled();
    api.agents.code = makeCodeSummary();
    expect(await s.findByText(/24 files \(TypeScript, Python\)/, undefined, { timeout: 4000 })).toBeInTheDocument();
  });

  it("names the linking phase", async () => {
    await open({ code: makeCodeSummary({ analysis: makeAnalysis({ status: "running", phase: "linking", finishedAt: null }) }) });
    expect(await (await section()).findByText("Connecting imports to files…")).toBeInTheDocument();
  });

  it("explains a failed analysis and lets the developer retry", async () => {
    const user = userEvent.setup();
    const api = await open({ code: makeCodeSummary({ analysis: makeAnalysis({ status: "failed", finishedAt: "2026-10-31T09:00:01.000Z", error: "Analysis was interrupted because Buddy stopped." }) }) });
    const s = await section();
    expect(await s.findByRole("alert")).toHaveTextContent("The code analysis stopped");
    expect(s.getByText("Analysis was interrupted because Buddy stopped.")).toBeInTheDocument();
    await user.click(s.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "POST" && c.url.endsWith("/codebase/analyze"))).toBe(true));
  });

  it("starts an analysis on request", async () => {
    const user = userEvent.setup();
    const api = await open();
    const s = await section();
    await user.click(await s.findByRole("button", { name: "Analyse again" }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === "POST" && c.url.endsWith("/codebase/analyze"))).toHaveLength(1));
    expect(await s.findByText(/Reading code…/)).toBeInTheDocument();
  });
});

describe("finding a definition and inspecting a file", () => {
  const symbols = [
    { path: "src/auth.ts", name: "login", kind: "function" as const, line: 10, endLine: 30, exported: true, container: null },
    { path: "src/auth.ts", name: "refresh", kind: "method" as const, line: 50, endLine: 60, exported: false, container: "Session" },
  ];

  it("searches by part of a name once there are two characters, and says when nothing matches", async () => {
    const user = userEvent.setup();
    await open({ symbols });
    const s = await section();
    const box = await s.findByRole("textbox", { name: "Function, class or type name" });
    await user.type(box, "l");
    expect(s.queryByText(/src\/auth\.ts:10/)).not.toBeInTheDocument(); // one letter is too vague to search
    await user.type(box, "o");
    expect(await s.findByText("src/auth.ts:10")).toBeInTheDocument();
    expect(s.getByText("function")).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, "refr");
    expect(await s.findByText("Session.refresh")).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, "zzzz");
    expect(await s.findByText(/Nothing named like “zzzz” in the analysed code/)).toBeInTheDocument();
  });

  it("opens a file from a search result: definitions, imports, who uses it, and tests — each marked detected or inferred", async () => {
    const user = userEvent.setup();
    await open({ symbols });
    const s = await section();
    await user.type(await s.findByRole("textbox", { name: "Function, class or type name" }), "login");
    await user.click(await s.findByRole("button", { name: /login/ }));

    const dialog = await screen.findByRole("dialog", { name: "src/auth.ts" });
    expect(await within(dialog).findByText("TypeScript, 120 lines")).toBeInTheDocument();
    expect(within(dialog).getByText("Session.refresh")).toBeInTheDocument();
    expect(within(dialog).getByText("src/token.ts")).toBeInTheDocument();
    expect(within(dialog).getByText("zod")).toBeInTheDocument();
    expect(within(dialog).getByText("Imports Buddy could not match to a file (1)")).toBeInTheDocument();
    expect(within(dialog).getByText("./gone")).toBeInTheDocument();
    expect(within(dialog).getByText("src/routes.ts")).toBeInTheDocument();
    const tags = within(dialog).getAllByText(/^(detected|inferred)$/).map((t) => t.textContent);
    expect(tags).toEqual(expect.arrayContaining(["detected", "inferred"]));
    expect(within(dialog).getByText(/same folder and matching name/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("explains files it could not read, instead of showing empty lists as if they were facts", async () => {
    const user = userEvent.setup();
    await open({
      symbols,
      files: { "src/auth.ts": makeFileDetail({ state: "too_large", symbols: [], imports: [], usedBy: [], relatedTests: [] }) },
    });
    const s = await section();
    await user.type(await s.findByRole("textbox", { name: "Function, class or type name" }), "login");
    await user.click(await s.findByRole("button", { name: /login/ }));
    const dialog = await screen.findByRole("dialog", { name: "src/auth.ts" });
    expect(await within(dialog).findByText("This file is too large to read into the graph.")).toBeInTheDocument();
  });

  it("copes with a file that disappeared", async () => {
    const user = userEvent.setup();
    await open({ symbols, files: {} });
    const s = await section();
    await user.type(await s.findByRole("textbox", { name: "Function, class or type name" }), "login");
    await user.click(await s.findByRole("button", { name: /login/ }));
    expect(await within(await screen.findByRole("dialog")).findByRole("alert")).toHaveTextContent("Couldn't load this file");
  });
});
