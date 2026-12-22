import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";
import { makeFakeHistory, makeInsight, offState, type FakeHistory } from "@/test/fakeHistory";

const open = (history: Partial<FakeHistory> = {}) => {
  const api = fakeApi([project], {}, [], { history: makeFakeHistory(history) });
  renderApp("/settings");
  return api;
};
const reasoning = async () => within(await screen.findByRole("region", { name: "AI reasoning" }));
const projectHistory = async () => within(await screen.findByRole("region", { name: "Project history" }));
const puts = (api: ReturnType<typeof fakeApi>, path: string) => api.calls.filter((c) => c.method === "PUT" && c.url.endsWith(path)).map((c) => c.body);

describe("AI reasoning settings", () => {
  it("say where requests go, and whether that is this machine once the endpoint is checked", async () => {
    const user = userEvent.setup();
    open();
    const r = await reasoning();
    expect(await r.findByText("Off")).toBeInTheDocument();
    expect(r.getByRole("switch", { name: "Use AI reasoning" })).not.toBeChecked();
    await user.click(r.getByRole("button", { name: "Check the endpoint" }));
    expect(await r.findByText(/endpoint is on this computer/)).toBeInTheDocument();
    expect(r.getByText(/qwen2\.5:1\.5b is available/)).toBeInTheDocument();
  });

  it("say what's missing when the check finds a problem, and that cloud rules apply to another machine", async () => {
    const user = userEvent.setup();
    open({ check: { reachable: true, local: false, models: null, modelAvailable: null, outputMode: null, problems: ["The endpoint didn't return JSON for a small test request."] } });
    const r = await reasoning();
    await user.click(await r.findByRole("button", { name: "Check the endpoint" }));
    expect(await r.findByText("The endpoint didn't return JSON for a small test request.")).toBeInTheDocument();
    expect(r.getByText(/another machine/)).toBeInTheDocument();
  });

  it("say what model size gives usable answers, and warn when the name shows a smaller one", async () => {
    const user = userEvent.setup();
    open({ model: { ...makeFakeHistory().model, model: "mistral:latest" } });
    const r = await reasoning();
    expect(await r.findByText("Use a model of about 7B parameters or more. On a computer without a graphics card, each answer then takes a minute or two.")).toBeInTheDocument();
    expect(r.queryByRole("note")).toBeNull();
    const model = r.getByRole("combobox", { name: "Model" });
    await user.clear(model);
    await user.type(model, "qwen2.5:1.5b");
    expect(r.getByRole("note")).toHaveTextContent("qwen2.5:1.5b looks like a 1.5B model. In Buddy's tests, models that small made up reasons and labelled guesses as documented; a 7B model was right far more often.");
    await user.clear(model);
    await user.type(model, "llama3.1:8b");
    expect(r.queryByRole("note")).toBeNull();
  });

  it("save the endpoint and model, and never show the API key again", async () => {
    const user = userEvent.setup();
    const api = open();
    const r = await reasoning();
    const endpoint = await r.findByRole("textbox", { name: "Endpoint" });
    await user.clear(endpoint);
    await user.type(endpoint, "http://10.0.0.5:8080/v1");
    const model = r.getByRole("combobox", { name: "Model" });
    await user.clear(model);
    await user.type(model, "mistral:latest");
    await user.type(r.getByLabelText("API key"), "sk-secret-123");
    await user.click(r.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts(api, "/model-provider")).toEqual([{ endpoint: "http://10.0.0.5:8080/v1", model: "mistral:latest", timeoutSeconds: 120, contextTokens: 4096, apiKey: "sk-secret-123" }]));
    expect(await r.findByText("A key is set.")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("sk-secret-123")).toBeNull();
    await user.click(r.getByRole("button", { name: "Remove the key" }));
    await waitFor(() => expect(puts(api, "/model-provider").at(-1)).toEqual({ apiKey: null }));
  });

  it("switch AI reasoning on, and show why when it can't be", async () => {
    const user = userEvent.setup();
    const api = open();
    const r = await reasoning();
    const toggle = await r.findByRole("switch", { name: "Use AI reasoning" });
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(api.agents.history.model.enabled).toBe(true);
  });
});

describe("project history settings", () => {
  it("collect the open project's history, and pause it", async () => {
    const user = userEvent.setup();
    const api = open({ state: offState() });
    const h = await projectHistory();
    const collect = await h.findByRole("switch", { name: "Collect this project's history" });
    expect(collect).not.toBeChecked();
    await user.click(collect);
    await waitFor(() => expect(collect).toBeChecked());
    await user.click(await h.findByRole("switch", { name: "Pause collection" }));
    await waitFor(() => expect(puts(api, "/intelligence")).toEqual([{ enabled: true }, { collectionPaused: true }]));
  });

  it("send everything to this computer's model, and nothing to a cloud one until the project allows it", async () => {
    const user = userEvent.setup();
    const api = open();
    const h = await projectHistory();
    expect(await h.findByRole("checkbox", { name: "Commit messages, to an endpoint on this computer" })).toBeChecked();
    const cloud = h.getByRole("checkbox", { name: "Commit messages, to an endpoint on another machine" });
    expect(cloud).not.toBeChecked();
    expect(cloud).toBeDisabled();
    await user.click(h.getByRole("switch", { name: "Allow sending to another machine" }));
    await waitFor(() => expect(cloud).toBeEnabled());
    await user.click(cloud);
    await waitFor(() => expect(cloud).toBeChecked());
    expect(puts(api, "/data-controls")).toEqual([{ cloudAllowed: true }, { cloud: { commitMessages: true } }]);
  });

  it("save paths that are never sent, one per line", async () => {
    const user = userEvent.setup();
    const api = open();
    const h = await projectHistory();
    await user.type(await h.findByRole("textbox", { name: "Never send these paths" }), "secret/{enter}*.pem");
    await user.click(h.getByRole("button", { name: "Save paths" }));
    await waitFor(() => expect(puts(api, "/data-controls")).toEqual([{ excludedPaths: ["secret/", "*.pem"] }]));
  });

  it("delete every conversation only after confirmation", async () => {
    const user = userEvent.setup();
    const api = open({ conversations: [{ id: "c1", title: "Why Stripe?", createdAt: "2026-12-17T10:00:00.000Z", updatedAt: "2026-12-17T10:00:00.000Z", turns: [{ id: "t1", question: "Why Stripe?", askedAt: "2026-12-17T10:00:00.000Z", answer: makeInsight() }] }] });
    const h = await projectHistory();
    await user.click(await h.findByRole("button", { name: /delete conversations…/i }));
    const dialog = await screen.findByRole("dialog", { name: "Delete every conversation?" });
    expect(dialog).toHaveTextContent("The project's history and its explanation are not affected");
    await user.click(within(dialog).getByRole("button", { name: "Delete conversations" }));
    await waitFor(() => expect(api.agents.history.conversations).toEqual([]));
  });
});

describe("what the settings say about where text goes", () => {
  const on = { ...makeFakeHistory().model, enabled: true };
  it("doesn't call the endpoint local until it was checked", async () => {
    const user = userEvent.setup();
    open({ model: on });
    const r = await reasoning();
    expect(await r.findByText("On")).toBeInTheDocument();
    expect(r.getByText(/hasn't checked in this visit whether that is this computer/)).toBeInTheDocument();
    expect(r.queryByText(/endpoint is on this computer/)).toBeNull();
    await user.click(r.getByRole("button", { name: "Check the endpoint" }));
    expect(await r.findByText(/endpoint is on this computer.*can't see whether/)).toBeInTheDocument();
  });

  it("warns that a cloud model behind a local server doesn't run here", async () => {
    open({ model: { ...on, model: "gpt-oss:120b-cloud" } });
    expect(await (await reasoning()).findByText(/gpt-oss:120b-cloud looks like a model that runs on Ollama's servers/)).toBeInTheDocument();
  });

  it("names both places the model is used, and what code excerpts are", async () => {
    open();
    expect(await (await reasoning()).findByText(/History page.*architecture views on Codebase/)).toBeInTheDocument();
    expect(await (await projectHistory()).findByText(/names of definitions and packages, not the code/)).toBeInTheDocument();
  });

  it("marks edits that aren't saved, and can discard them", async () => {
    const user = userEvent.setup();
    const api = open();
    const r = await reasoning();
    const model = await r.findByRole("combobox", { name: "Model" });
    const before = (model as HTMLInputElement).value;
    expect(r.queryByText("Not saved yet.")).toBeNull();
    await user.type(model, "x");
    expect(r.getByText("Not saved yet.")).toBeInTheDocument();
    await user.click(r.getByRole("button", { name: "Discard" }));
    expect(model).toHaveValue(before);
    expect(puts(api, "/model-provider")).toEqual([]);
  });
});
