import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("keeps a type-scale size next to a text colour: they are different properties", () => {
    for (const size of ["display", "title", "lead", "section", "body", "ui", "meta", "micro"]) {
      expect(cn(`text-${size}`, "text-fg")).toBe(`text-${size} text-fg`);
    }
  });

  it("still lets a later size or colour replace an earlier one", () => {
    expect(cn("text-meta", "text-ui")).toBe("text-ui");
    expect(cn("text-muted", "text-fg")).toBe("text-fg");
  });
});
