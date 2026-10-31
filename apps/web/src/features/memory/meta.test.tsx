import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MEMORY_CATEGORIES } from "@buddy/shared";
import { Highlighted } from "./Highlighted";
import { CATEGORY_META, CATEGORY_ORDER, parseRelatedFiles } from "./meta";

describe("parseRelatedFiles", () => {
  it("accepts one path per line and commas, trimming and dropping blanks", () => {
    expect(parseRelatedFiles("src/a.ts\n  src/b.ts  \n\n,src/c.ts, ")).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
    expect(parseRelatedFiles("")).toEqual([]);
  });
});

describe("category metadata", () => {
  it("covers every category the API knows, each with a distinct colour", () => {
    expect([...CATEGORY_ORDER].sort()).toEqual([...MEMORY_CATEGORIES].sort());
    expect(new Set(CATEGORY_ORDER.map((c) => CATEGORY_META[c].color)).size).toBe(CATEGORY_ORDER.length);
  });
});

describe("Highlighted", () => {
  it("wraps marked ranges in <mark> and keeps the rest as plain text", () => {
    const { container } = render(<p><Highlighted text={"Use \u0002JWT\u0003 for \u0002sessions\u0003."} /></p>);
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["JWT", "sessions"]);
    expect(container.textContent).toBe("Use JWT for sessions.");
  });

  it("never turns text into markup", () => {
    const { container } = render(<p><Highlighted text={'\u0002<b>bold</b>\u0003 <script>alert(1)</script> <img src=x onerror=alert(1)>'} /></p>);
    expect(container.querySelector("b, script, img")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });

  it("tolerates an unterminated marker", () => {
    const { container } = render(<p><Highlighted text={"cut \u0002off"} /></p>);
    expect(container.textContent).toBe("cut off");
  });

  it("renders plain text unchanged", () => {
    const { container } = render(<p><Highlighted text="nothing special" /></p>);
    expect(container.textContent).toBe("nothing special");
    expect(container.querySelector("mark")).toBeNull();
  });
});
