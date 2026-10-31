import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";


describe("first run", () => {
  it("shows the welcome screen when no project is registered", async () => {
    fakeApi([]);
    renderApp();
    expect(await screen.findByRole("heading", { name: /your projects have history/i })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Project" })).not.toBeInTheDocument();
  });

  it("registers a project through the dialog and lands on its overview", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([]);
    renderApp();

    await user.click(await screen.findByRole("button", { name: /add a project/i }));
    const dialog = await screen.findByRole("dialog", { name: /add a project/i });
    expect(dialog).toBeInTheDocument();

    await user.type(screen.getByLabelText(/project folder/i), "/work/created-app");
    await user.click(screen.getByRole("button", { name: "Add project" }));

    expect(await screen.findByRole("heading", { level: 1, name: "created" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ path: "/work/created-app" });
    expect(await screen.findByText("feat: first thing")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the server's message inside the dialog and keeps it open when registration fails", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    renderApp();

    await user.click(await screen.findByRole("button", { name: /add a project/i }));
    await user.type(await screen.findByLabelText(/project folder/i), "/nope");
    await user.click(screen.getByRole("button", { name: "Add project" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That folder does not exist");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("disables submit until a path is entered", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    renderApp();
    await user.click(await screen.findByRole("button", { name: /add a project/i }));
    expect(await screen.findByRole("button", { name: "Add project" })).toBeDisabled();
  });
});

describe("with a registered project", () => {
  it("shows live repository data and the project in the switcher", async () => {
    fakeApi([project]);
    renderApp("/overview");
    expect(await screen.findByRole("heading", { level: 1, name: "my-app" })).toBeInTheDocument();
    expect(await screen.findByText("1 modified")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(await screen.findByText("Buddy service running")).toBeInTheDocument();
  });

  it("is honest about modules that aren't built yet", async () => {
    fakeApi([project]);
    renderApp("/changes");
    expect(await screen.findByRole("heading", { name: "No changes to analyse" })).toBeInTheDocument();
    expect(screen.getByText(/isn't available yet/i)).toBeInTheDocument();
  });

  it("redirects / to the overview and renders a not-found page for unknown routes", async () => {
    fakeApi([project]);
    const first = renderApp("/");
    expect(await screen.findByRole("heading", { level: 1, name: "my-app" })).toBeInTheDocument();
    first.unmount();

    renderApp("/does-not-exist");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it("warns when the project folder has gone missing", async () => {
    fakeApi([{ ...project, pathStatus: "missing" }]);
    renderApp("/overview");
    expect(await screen.findByRole("alert")).toHaveTextContent(/can no longer be found/i);
  });
});

describe("when the service is down", () => {
  it("explains how to start it and offers a retry", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    renderApp();

    expect(await screen.findByRole("alert")).toHaveTextContent(/can't reach the buddy service/i);
    expect(screen.getByText("pnpm dev")).toBeInTheDocument();

    // Retrying while still down keeps the error visible rather than crashing.
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});
