import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultDataDir, loadConfig } from "../src/config";

describe("defaultDataDir", () => {
  it("follows OS conventions", () => {
    expect(defaultDataDir("win32", { APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "C:\\Users\\a")).toBe(
      join("C:\\Users\\a\\AppData\\Roaming", "Buddy"),
    );
    expect(defaultDataDir("darwin", {}, "/Users/a")).toBe(join("/Users/a", "Library", "Application Support", "Buddy"));
    expect(defaultDataDir("linux", { XDG_DATA_HOME: "/x" }, "/home/a")).toBe(join("/x", "buddy"));
    expect(defaultDataDir("linux", {}, "/home/a")).toBe(join("/home/a", ".local", "share", "buddy"));
  });
});

describe("loadConfig", () => {
  it("uses safe defaults", () => {
    const c = loadConfig({ BUDDY_DATA_DIR: "/tmp/buddy-x" });
    expect(c.host).toBe("127.0.0.1");
    expect(c.port).toBe(47321);
    expect(c.trustedPorts).toEqual([]);
  });

  it("parses ports and rejects invalid ones", () => {
    expect(loadConfig({ BUDDY_PORT: "5000", BUDDY_TRUSTED_PORTS: "5173, 4173" }).trustedPorts).toEqual([5173, 4173]);
    expect(() => loadConfig({ BUDDY_PORT: "abc" })).toThrow(/BUDDY_PORT/);
    expect(() => loadConfig({ BUDDY_PORT: "70000" })).toThrow(/BUDDY_PORT/);
  });
});

describe("the command line agrees with the server about where data lives", () => {
  it("for every platform and environment", async () => {
    const { defaultDataDir: cliDefault } = await import("../../../packages/cli/src/context");
    for (const platform of ["win32", "darwin", "linux"] as const) {
      for (const env of [{}, { APPDATA: "C:\Users\a\AppData\Roaming" }, { XDG_DATA_HOME: "/x" }]) {
        expect(cliDefault(platform, env, "/home/a"), `${platform} ${JSON.stringify(env)}`).toBe(defaultDataDir(platform, env, "/home/a"));
      }
    }
  });
});
