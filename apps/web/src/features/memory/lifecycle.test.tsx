import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, makeMemory, project, renderApp } from "@/test/fakeApi";

const views = async () => within(await screen.findByRole("group", { name: "Views" }));
const notesRegion = () => screen.findByRole("region", { name: "Notes" });

describe("the Pinned view", () => {
  const live = makeMemory({ id: "p-live", title: "Orders go through the store", pinned: true });
  const shelved = makeMemory({ id: "p-shelved", title: "The old export job", pinned: true, status: "archived" });
  const suggested = makeMemory({ id: "p-suggested", title: "Pinned before review", pinned: true, verified: false, sourceAgent: "codex" });
  const plain = makeMemory({ id: "plain", title: "Tabs not spaces" });

  it("counts and lists only reviewed, active pinned notes: the ones the briefing can carry", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [live, shelved, suggested, plain]);
    renderApp("/memory");
    const v = await views();
    const pinned = v.getByRole("button", { name: /^Pinned/ });
    // the summary's own number would be 3 (it counts every status)
    await waitFor(() => expect(pinned).toHaveTextContent(/Pinned\s*1$/));

    await user.click(pinned);
    const list = await notesRegion();
    await waitFor(() => expect(within(list).getByText("Orders go through the store")).toBeInTheDocument());
    expect(within(list).queryByText("The old export job")).not.toBeInTheDocument();
    expect(within(list).queryByText("Pinned before review")).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.includes("status=active") && c.url.includes("verified=true") && c.url.includes("pinned=true"))).toBe(true);
  });

  it("keeps an archived note's pin, and says it only counts if the note is restored", async () => {
    fakeApi([project], {}, [live, shelved]);
    renderApp("/memory?view=archived");
    const list = await notesRegion();
    const row = await within(list).findByRole("button", { name: /The old export job/ });
    expect(row).toHaveTextContent("Archived");
    expect(row).toHaveTextContent("Pinned if restored");
  });

  it("is counted the same way on the Overview", async () => {
    fakeApi([project], {}, [live, shelved, plain]);
    renderApp("/overview");
    const section = await screen.findByRole("region", { name: "Notes" });
    await waitFor(() => expect(section).toHaveTextContent("2 active, 1 pinned"));
  });
});

describe("Waiting for review and archived suggestions", () => {
  const waiting = makeMemory({ id: "s-wait", title: "Prices are integers", verified: false, sourceAgent: "codex" });
  const shelved = makeMemory({ id: "s-shelved", title: "Refunds round half-up", verified: false, sourceAgent: "claude-code", status: "archived" });

  it("leaves archived suggestions out of the review queue and its count", async () => {
    fakeApi([project], {}, [waiting, shelved]);
    renderApp("/memory?review=1");
    const v = await views();
    await waitFor(() => expect(v.getByRole("button", { name: /Waiting for review/ })).toHaveTextContent(/Waiting for review\s*1$/));
    const list = await notesRegion();
    await waitFor(() => expect(within(list).getByText("Prices are integers")).toBeInTheDocument());
    expect(within(list).queryByText("Refunds round half-up")).not.toBeInTheDocument();
  });

  it("keeps an archived suggestion in Archived as not reviewed, and restoring it puts it back in the queue", async () => {
    const user = userEvent.setup();
    const { calls } = fakeApi([project], {}, [waiting, shelved]);
    renderApp("/memory?view=archived");
    const list = await notesRegion();
    const row = await within(list).findByRole("button", { name: /Refunds round half-up/ });
    expect(row).toHaveTextContent("Not reviewed");

    await user.click(row);
    const article = await screen.findByRole("article", { name: /Refunds round half-up/ });
    // no Approve on an archived suggestion: it goes back to the queue first
    expect(within(article).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(within(article).getByText(/Archived before it was reviewed/)).toBeInTheDocument();
    await user.click(within(article).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH" && c.url.endsWith("/s-shelved"))?.body).toEqual({ status: "active" }));

    await user.click((await views()).getByRole("button", { name: /Waiting for review/ }));
    const queue = await notesRegion();
    await waitFor(() => expect(within(queue).getByText("Refunds round half-up")).toBeInTheDocument());
    expect(within(queue).getByText("Prices are integers")).toBeInTheDocument();
  });
});
