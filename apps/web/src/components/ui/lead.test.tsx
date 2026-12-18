import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Lead } from "./lead";
import { LoadingNote } from "./loading-note";

describe("Lead", () => {
  it("is a region named by its title, with the title as a level-2 heading and its label above", () => {
    render(<Lead id="x" label="Needs you" title="2 suggested notes await your review" />);
    expect(screen.getByRole("region", { name: "2 suggested notes await your review" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "2 suggested notes await your review" })).toBeInTheDocument();
    expect(screen.getByText("Needs you")).toBeInTheDocument();
  });

  it("shows its explanation and its actions", () => {
    render(
      <Lead id="y" label="Failing" title="1 test failed" tone="danger" actions={<button type="button">Open changes</button>}>
        <p>The last run failed in auth.test.ts.</p>
      </Lead>,
    );
    expect(screen.getByText("The last run failed in auth.test.ts.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open changes" })).toBeInTheDocument();
  });
});

describe("LoadingNote", () => {
  it("says what is loading without claiming a live region", () => {
    render(<LoadingNote>Loading the timeline…</LoadingNote>);
    expect(screen.getByText("Loading the timeline…")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
