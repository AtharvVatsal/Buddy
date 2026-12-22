import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type DataControls, type ModelCheck, type Settings } from "@buddy/shared";
import { collectedState, makeFakeHistory, offState } from "@/test/fakeHistory";
import { looksRemote, reasoningStatus } from "./aiStatus";
import { dataRows, type DataFacts } from "./dataFlow";
import { isShorter, keepText } from "./retention";

describe("a retention period", () => {
  it("is shorter when it would delete something the saved one keeps", () => {
    expect(isShorter(7, null)).toBe(true); // null keeps everything
    expect(isShorter(7, 30)).toBe(true);
    expect(isShorter(30, 30)).toBe(false);
    expect(isShorter(90, 30)).toBe(false);
    expect(isShorter(null, 30)).toBe(false);
    expect(isShorter(null, null)).toBe(false);
  });
  it("is said in words", () => {
    expect([keepText(1), keepText(30), keepText(null)]).toEqual(["1 day", "30 days", "Until I delete them"]);
  });
});

const model = { ...makeFakeHistory().model, enabled: true, endpoint: "http://127.0.0.1:11434/v1", model: "mistral:latest" };
const all = (on: boolean) => ({ commitMessages: on, filePaths: on, docText: on, noteText: on, codeExcerpts: on });
const controls: DataControls = { cloudAllowed: false, local: all(true), cloud: all(false), excludedPaths: [] };
const settings = (over: { privacy?: Partial<Settings["privacy"]>; agents?: Partial<Settings["agents"]>; indexing?: Partial<Settings["indexing"]> } = {}): Settings => ({
  privacy: { ...DEFAULT_SETTINGS.privacy, ...over.privacy },
  agents: { ...DEFAULT_SETTINGS.agents, ...over.agents },
  indexing: { ...DEFAULT_SETTINGS.indexing, ...over.indexing },
});
const row = (id: string, over: Partial<DataFacts> = {}) => dataRows({ settings: settings(), history: collectedState(), controls, model, ...over }).find((r) => r.id === id)!;

describe("where each kind of data goes", () => {
  it("never says prompts, command text or output are collected, whatever the settings", () => {
    expect(row("prompts")).toMatchObject({ collected: "Never", model: "Never" });
    expect(row("prompts", { settings: "error", controls: "error", model: "error", history: "error" })).toMatchObject({ collected: "Never", model: "Never" });
  });

  it("follows recording and retention for agent activity, which no model gets", () => {
    expect(row("activity")).toMatchObject({ collected: "While a connected agent works", kept: "Until you delete it", agents: "No", model: "Never" });
    expect(row("activity", { settings: settings({ privacy: { recordSessions: false, sessionRetentionDays: 7 } }) })).toMatchObject({ collected: "Paused", kept: "7 days after its last activity" });
  });

  it("says notes also go to connected agents, once reviewed", () => {
    expect(row("notes").agents).toBe("Reviewed ones, at session start and when an agent asks");
    expect(row("notes", { settings: settings({ agents: { sessionBriefing: false } }) }).agents).toBe("Reviewed ones, when an agent asks");
  });

  it("follows each kind's own switches for a model", () => {
    expect(row("commits").model).toBe("Only at an endpoint on this computer");
    expect(row("commits", { controls: { ...controls, local: { ...all(true), commitMessages: false } } }).model).toBe("No: switched off for this project");
    expect(row("commits", { controls: { ...controls, cloudAllowed: true, cloud: { ...all(false), commitMessages: true } } }).model).toBe("At any endpoint you set");
    expect(row("docs", { controls: { ...controls, cloudAllowed: true, cloud: { ...all(false), commitMessages: true } } }).model).toBe("Only at an endpoint on this computer");
    expect(row("names", { controls: { cloudAllowed: true, local: all(false), cloud: all(true), excludedPaths: [] } }).model).toBe("Only at an endpoint on another machine");
    // a cloud switch left on doesn't count while the project doesn't allow cloud
    expect(row("notes", { controls: { cloudAllowed: false, local: all(false), cloud: all(true), excludedPaths: [] } }).model).toBe("No: switched off for this project");
  });

  it("says no model gets anything while AI reasoning is off", () => {
    for (const id of ["notes", "paths", "names", "commits", "docs", "questions"]) expect(row(id, { model: { ...model, enabled: false } }).model, id).toBe("No: AI reasoning is off");
  });

  it("follows history collection for commits", () => {
    expect(row("commits").collected).toBe("From Git, as branches move");
    expect(row("commits", { history: { ...collectedState(), collectionPaused: true } }).collected).toBe("Paused");
    expect(row("commits", { history: offState() })).toMatchObject({ collected: "No: collection is off", kept: "Nothing kept yet" });
    expect(row("commits", { history: { ...collectedState(), enabled: false } })).toMatchObject({ collected: "No: collection is off", kept: "What was read, until you remove the project" });
  });

  it("follows automatic re-indexing for paths and names", () => {
    expect(row("paths").collected).toBe("When files change");
    expect(row("names", { settings: settings({ indexing: { autoReindex: false } }) }).collected).toBe("When you press Re-index");
  });

  it("doesn't guess at a setting it couldn't read", () => {
    expect(row("activity", { settings: "error" })).toMatchObject({ collected: "Couldn't read this setting", kept: "Couldn't read this setting" });
    expect(row("commits", { controls: "error" }).model).toBe("Couldn't read this setting");
    expect(row("commits", { model: "loading" }).model).toBe("Reading…");
    // off is off, whatever the project's switches are
    expect(row("commits", { controls: "error", model: { ...model, enabled: false } }).model).toBe("No: AI reasoning is off");
  });
});

describe("whether AI reasoning is on, and where its requests go", () => {
  const check = (over: Partial<ModelCheck> = {}): ModelCheck => ({ reachable: true, local: true, models: [], modelAvailable: true, outputMode: "json_schema", problems: [], ...over });
  it("doesn't call an endpoint local before it was checked, even at a loopback address", () => {
    const s = reasoningStatus(model, null);
    expect(s).toMatchObject({ state: "On", place: "unchecked" });
    expect(s.text).toMatch(/127\.0\.0\.1:11434.*hasn't checked/);
    expect(s.text).not.toMatch(/is on this computer/);
  });
  it("says where the endpoint is once checked, and what that doesn't prove", () => {
    const s = reasoningStatus(model, check());
    expect(s.place).toBe("local");
    expect(s.text).toMatch(/endpoint is on this computer/);
    expect(s.text).toMatch(/can't see whether .* passes the text on/);
    expect(reasoningStatus(model, check({ local: false })).place).toBe("remote");
  });
  it("doesn't call an address it couldn't resolve another machine as a fact", () => {
    const s = reasoningStatus(model, check({ local: false, reachable: false }));
    expect(s.place).toBe("unconfirmed");
    expect(s.text).toMatch(/couldn't confirm .* treats it as another machine/);
  });
  it("is off, and says what is missing", () => {
    expect(reasoningStatus({ ...model, enabled: false }, check())).toMatchObject({ state: "Off" });
    expect(reasoningStatus({ ...model, enabled: false, endpoint: null }, null).text).toMatch(/Save an endpoint and a model/);
  });
  it("knows the names Ollama gives models that run on its own servers", () => {
    for (const m of ["gpt-oss:120b-cloud", "minimax-m2:cloud"]) expect(looksRemote(m), m).toBe(true);
    for (const m of ["mistral:latest", "cloudy:7b", "qwen2.5:1.5b"]) expect(looksRemote(m), m).toBe(false);
  });
});
