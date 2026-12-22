import { describe, expect, it } from "vitest";
import type { AnalysisStatus, IndexRun } from "@buddy/shared";
import { diagramNote, isRead, readingSteps, type ReadingInput, type ReadingStep } from "./setup";

const run = (over: Partial<IndexRun> = {}): IndexRun => ({
  id: "r1", projectId: "p1", status: "completed", trigger: "auto", phase: null, startedAt: "2026-12-21T10:00:00.000Z", finishedAt: "2026-12-21T10:00:05.000Z",
  filesTotal: 458, filesProcessed: 458, filesAdded: 458, filesUpdated: 0, filesRemoved: 0, filesUnchanged: 0, excludedSecrets: 0, excludedOther: 0, truncated: false, error: null, ...over,
});
const analysis = (over: Partial<AnalysisStatus> = {}): AnalysisStatus => ({ status: "completed", phase: null, startedAt: "2026-12-21T10:00:06.000Z", finishedAt: "2026-12-21T10:00:09.000Z", filesTotal: 120, filesParsed: 120, filesUnchanged: 0, filesFailed: 0, error: null, ...over });
const fresh: ReadingInput = { run: run({ status: "running", phase: "scanning", finishedAt: null, filesProcessed: 212 }), fileCount: 0, analysis: null };
const byKey = (input: ReadingInput) => Object.fromEntries(readingSteps(input).map((s) => [s.key, s])) as Record<ReadingStep["key"], ReadingStep>;
const none = { generating: false, failure: null, blocked: null };

describe("what Buddy does when a project is added", () => {
  it("is two indexing steps: the files, then the code", () => {
    expect(readingSteps(fresh).map((s) => s.title)).toEqual(["Reading the files", "Reading the code"]);
  });

  it("counts the files as they are read, and says secret-looking ones are only counted", () => {
    const s = byKey(fresh);
    expect(s.files).toMatchObject({ state: "running", detail: "212 of 458 so far. Secret-looking files are skipped and only counted." });
    expect(s.code).toMatchObject({ state: "todo", detail: expect.stringMatching(/Starts when the files are read/) });
  });

  it("offers to index a project that never was, and to retry a run that failed", () => {
    expect(byKey({ ...fresh, run: null }).files).toMatchObject({ state: "todo", action: { kind: "index", label: "Index this project" } });
    expect(byKey({ ...fresh, run: run({ status: "failed", error: "The folder can't be read." }) }).files).toMatchObject({ state: "failed", detail: "The folder can't be read.", action: { kind: "index", label: "Try again" } });
  });

  it("marks finished steps done with what they found", () => {
    const s = byKey({ run: run({ excludedSecrets: 2 }), fileCount: 456, analysis: analysis() });
    expect(s.files).toMatchObject({ state: "done", detail: "456 files. 2 secret-looking files were skipped and never read." });
    expect(s.code).toMatchObject({ state: "done", detail: "120 source files read for imports and symbols." });
  });

  it("is finished only when both steps are done", () => {
    expect(isRead(readingSteps({ run: run(), fileCount: 456, analysis: analysis() }))).toBe(true);
    expect(isRead(readingSteps({ run: run(), fileCount: 456, analysis: analysis({ status: "running", finishedAt: null }) }))).toBe(false);
    expect(isRead(readingSteps({ run: run(), fileCount: 456, analysis: analysis({ status: "failed", error: "x" }) }))).toBe(false);
    expect(isRead(readingSteps({ ...fresh, run: null }))).toBe(false);
  });
});

describe("the architecture map, when there isn't one", () => {
  it("is offered as optional, not as a step the project is missing", () => {
    expect(diagramNote(none)).toEqual({
      title: "No architecture map yet",
      detail: "Optional. A model you set up can draw one from the index; the rest of the Overview doesn't need it.",
      action: { label: "Make one", to: "/codebase" },
      tone: "quiet",
    });
  });

  it("gives the reason one can't be made yet, and where to see how", () => {
    expect(diagramNote({ ...none, blocked: "Turn on AI reasoning in Settings to have a model propose one." })).toEqual({
      title: "No architecture map yet",
      detail: "Optional. Turn on AI reasoning in Settings to have a model propose one.",
      action: { label: "See how", to: "/codebase" },
      tone: "quiet",
    });
  });

  it("says when a model is drawing one, and when the last attempt failed", () => {
    expect(diagramNote({ ...none, generating: true })).toMatchObject({ title: "A model is drawing the architecture map", action: null, tone: "quiet" });
    expect(diagramNote({ ...none, failure: "The model didn't answer." })).toMatchObject({ title: "The last attempt to draw the map failed", detail: "The model didn't answer.", action: { label: "Try again", to: "/codebase" }, tone: "danger" });
  });
});
