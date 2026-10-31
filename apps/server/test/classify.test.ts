import { describe, expect, it } from "vitest";
import { countLines } from "../src/modules/indexing/analyze";
import { classify, notableLabel } from "../src/modules/indexing/classify";
import { isInSkippedDir, isSecretPath, isWalkSkippedDir } from "../src/modules/indexing/exclusions";

describe("isSecretPath", () => {
  it.each([
    ".env", ".env.local", ".env.production", "config/.env", "ENV/.ENV",
    "server.pem", "keys/private.key", "cert.p12", "store.jks",
    "id_rsa", "id_ed25519", "home/.ssh/config", ".aws/credentials",
    ".npmrc", ".netrc", "credentials.json", "deploy/service-account-prod.json",
    "infra/terraform.tfstate", "app/secrets.yaml", "terraform.tfvars",
  ])("flags %s", (path) => {
    expect(isSecretPath(path)).toBe(true);
  });

  it.each([
    ".env.example", ".env.sample", ".env.template", "id_rsa.pub", "src/environment.ts", "docs/keys.md",
    "src/credentials-form.tsx", "README.md", "src/secrets.ts", "monkey.ts", "package.json", "src/env.ts",
  ])("does not flag %s", (path) => {
    expect(isSecretPath(path)).toBe(false);
  });
});

describe("skipped folders", () => {
  it("always skips vendored/VCS folders at any depth", () => {
    expect(isInSkippedDir("node_modules/a/index.js")).toBe(true);
    expect(isInSkippedDir("packages/x/node_modules/a.js")).toBe(true);
    expect(isInSkippedDir("src/node_modules_notes.md")).toBe(false);
    expect(isInSkippedDir("src/index.ts")).toBe(false);
  });

  it("skips build output only when walking a non-git folder", () => {
    expect(isWalkSkippedDir("dist")).toBe(true);
    expect(isWalkSkippedDir("node_modules")).toBe(true);
    expect(isWalkSkippedDir("bin")).toBe(false);
    expect(isWalkSkippedDir("src")).toBe(false);
    expect(isInSkippedDir("dist/bundle.js")).toBe(false); // git decides via .gitignore
  });
});

describe("classify", () => {
  it("recognises languages and kinds by extension and filename", () => {
    expect(classify("src/a.ts")).toEqual({ language: "TypeScript", kind: "code", isTest: false });
    expect(classify("src/a.TSX")).toMatchObject({ language: "TypeScript" });
    expect(classify("styles/site.scss")).toMatchObject({ language: "SCSS", kind: "markup" });
    expect(classify("data/x.json")).toMatchObject({ language: "JSON", kind: "data" });
    expect(classify("ci.yml")).toMatchObject({ language: "YAML", kind: "config" });
    expect(classify("docs/guide.md")).toMatchObject({ language: "Markdown", kind: "docs" });
    expect(classify("Dockerfile")).toMatchObject({ language: "Dockerfile", kind: "config" });
    expect(classify("sub/Makefile")).toMatchObject({ language: "Makefile" });
  });

  it("marks binaries and unknown files", () => {
    expect(classify("img/logo.PNG")).toEqual({ language: null, kind: "binary", isTest: false });
    expect(classify("notes")).toEqual({ language: null, kind: "other", isTest: false });
    expect(classify(".gitignore")).toMatchObject({ kind: "other" });
  });

  it("detects test files by folder and by name, without false positives", () => {
    for (const p of ["tests/a.ts", "src/__tests__/a.ts", "a.test.ts", "a.spec.js", "pkg/a_test.go", "tests/test_a.py", "test_a.py", "src/FooTests.cs"]) {
      expect(classify(p).isTest, p).toBe(true);
    }
    for (const p of ["src/latest/a.ts", "src/contest.ts", "src/attest.py", "docs/testing-notes.md"]) {
      expect(classify(p).isTest, p).toBe(false);
    }
  });
});

describe("notableLabel", () => {
  it("labels well-known root files and CI workflows", () => {
    expect(notableLabel("README.md")).toBe("Readme");
    expect(notableLabel("package.json")).toBe("Node.js manifest");
    expect(notableLabel("pyproject.toml")).toBe("Python manifest");
    expect(notableLabel("Dockerfile")).toBe("Docker");
    expect(notableLabel("docker-compose.yml")).toBe("Docker");
    expect(notableLabel(".github/workflows/ci.yml")).toBe("CI workflow");
    expect(notableLabel("CLAUDE.md")).toBe("Agent instructions");
    expect(notableLabel(".env.example")).toBe("Environment template");
  });

  it("ignores nested files and unknown names", () => {
    expect(notableLabel("packages/a/package.json")).toBeNull();
    expect(notableLabel("src/index.ts")).toBeNull();
    expect(notableLabel(".github/CODEOWNERS")).toBeNull();
  });
});

describe("countLines", () => {
  it("counts like an editor", () => {
    expect(countLines(Buffer.from(""))).toBe(0);
    expect(countLines(Buffer.from("a"))).toBe(1);
    expect(countLines(Buffer.from("a\n"))).toBe(1);
    expect(countLines(Buffer.from("a\nb"))).toBe(2);
    expect(countLines(Buffer.from("a\n\n"))).toBe(2);
    expect(countLines(Buffer.from("a\r\nb\r\n"))).toBe(2);
  });
});
