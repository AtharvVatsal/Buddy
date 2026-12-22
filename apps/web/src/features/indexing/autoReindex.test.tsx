import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, project, renderApp } from "@/test/fakeApi";

describe("automatic re-indexing", () => {
  it("says the index keeps itself current while files are watched", async () => {
    fakeApi([project]);
    renderApp("/codebase?view=structure");
    expect(await screen.findByText(/Updates by itself when files change/)).toBeInTheDocument();
  });

  it("says when it is switched off, and where to switch it on", async () => {
    fakeApi([project], {}, [], { settings: { privacy: { recordSessions: true, sessionRetentionDays: null }, agents: { sessionBriefing: true }, indexing: { autoReindex: false } } });
    renderApp("/codebase?view=structure");
    const note = (await screen.findByText(/Automatic re-indexing is off/)).closest("p")!;
    expect(within(note).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings#indexing-heading");
  });

  it("is switched off and on in Settings", async () => {
    const user = userEvent.setup();
    const api = fakeApi([project]);
    renderApp("/settings");
    const s = within(await screen.findByRole("region", { name: "Indexing" }));
    const toggle = await s.findByRole("switch", { name: "Re-index when files change" });
    expect(toggle).toBeChecked();
    expect(s.getByText(/Buddy watches each project's folder/)).toBeInTheDocument();
    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(s.getByText(/Off: the index changes only when you press Re-index/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ indexing: { autoReindex: false } });
  });
});
