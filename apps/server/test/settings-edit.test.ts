import { describe, expect, it } from "vitest";
import {
  applyHooks,
  HOOK_EVENTS,
  HOOK_MARKER,
  HOOK_TIMEOUT_S,
  inspectHooks,
  parseSettings,
  previewBlock,
  removeHooks,
  SettingsShapeError,
  stringifySettings,
  type Settings,
} from "../src/modules/integrations/claude/settings-edit";

const cmd = (event: string) => `node "C:/buddy/packages/hook/${HOOK_MARKER}" ${event}`;
const parse = (text: string): Settings => {
  const r = parseSettings(text);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const handlers = (s: Settings, event: string): any[] => ((s.hooks as any)?.[event] ?? []).flatMap((g: any) => (Array.isArray(g?.hooks) ? g.hooks : []));
const ours = (s: Settings, event: string) => handlers(s, event).filter((h) => String(h.command).includes(HOOK_MARKER));

const USER_HOOK = { type: "command", command: "node my-own-script.js" };
const withUserHooks = (): Settings => ({
  permissions: { allow: ["Read"] },
  hooks: { PostToolUse: [{ matcher: "Bash", hooks: [USER_HOOK] }], PreToolUse: [{ hooks: [{ type: "command", command: "echo pre" }] }] },
  model: "opus",
});

describe("parseSettings", () => {
  it("accepts an empty file, a BOM, and plain JSON objects", () => {
    expect(parseSettings("")).toMatchObject({ ok: true, value: {} });
    expect(parseSettings("   \n")).toMatchObject({ ok: true, value: {} });
    expect(parseSettings('\uFEFF{"a":1}')).toMatchObject({ ok: true, value: { a: 1 } });
    expect(parseSettings('{"a": 1}\n')).toMatchObject({ ok: true, trailingNewline: true });
  });

  it("refuses anything it could not rewrite without losing content", () => {
    for (const bad of ['{ // comment\n "a": 1 }', "{ a: 1 }", '{"a":1,}', "[1,2]", "42", '"str"', "null", '{"a":']) {
      const r = parseSettings(bad);
      expect(r.ok, bad).toBe(false);
      expect(!r.ok && r.error.length).toBeGreaterThan(5);
    }
  });

  it("detects the file's indentation and trailing newline so edits stay minimal", () => {
    expect(parseSettings('{\n  "a": 1\n}\n')).toMatchObject({ indent: 2, trailingNewline: true });
    expect(parseSettings('{\n    "a": 1\n}')).toMatchObject({ indent: 4, trailingNewline: false });
    expect(parseSettings('{\n\t"a": 1\n}\n')).toMatchObject({ indent: "\t" });
    expect(parseSettings('{"a":1}')).toMatchObject({ indent: 2 });
  });

  it("round-trips formatting exactly when nothing changes", () => {
    for (const text of ['{\n  "a": 1,\n  "b": [\n    1\n  ]\n}\n', '{\n    "a": 1\n}', '{\n\t"a": 1\n}\n']) {
      const r = parseSettings(text);
      if (!r.ok) throw new Error(r.error);
      expect(stringifySettings(r.value, r)).toBe(text);
    }
  });
});

describe("applyHooks", () => {
  it("adds one hook per event, with matchers only on tool events", () => {
    const { settings, changes } = applyHooks({}, cmd);
    expect(Object.keys(settings.hooks as object).sort()).toEqual(HOOK_EVENTS.map((e) => e.event).sort());
    for (const { event, matcher } of HOOK_EVENTS) {
      const groups = (settings.hooks as any)[event];
      expect(groups).toHaveLength(1);
      expect(groups[0].matcher).toBe(matcher);
      expect(groups[0].hooks).toEqual([{ type: "command", command: cmd(event), timeout: HOOK_TIMEOUT_S }]);
    }
    expect(changes).toHaveLength(HOOK_EVENTS.length);
    expect(HOOK_EVENTS.filter((e) => e.matcher).map((e) => e.event)).toEqual(["PostToolUse", "PostToolUseFailure"]);
  });

  it("subscribes to exactly the events the hook records — and not to the ones it ignores", () => {
    const events = HOOK_EVENTS.map((e) => e.event);
    expect(events).not.toContain("PreToolUse");
    expect(events).not.toContain("PostToolBatch");
    expect(events).toEqual(expect.arrayContaining(["SessionStart", "SessionEnd", "UserPromptSubmit", "Stop", "PostToolUse", "PostToolUseFailure"]));
  });

  it("changes nothing else, and keeps the user's own hooks for the same events", () => {
    const original = withUserHooks();
    const before = structuredClone(original);
    const { settings } = applyHooks(original, cmd);

    expect(original).toEqual(before); // the input is never mutated
    expect(settings.permissions).toEqual({ allow: ["Read"] });
    expect(settings.model).toBe("opus");
    expect((settings.hooks as any).PreToolUse).toEqual(before.hooks && (before.hooks as any).PreToolUse);
    // the user's PostToolUse group is first and untouched; Buddy's is a separate group after it
    const post = (settings.hooks as any).PostToolUse;
    expect(post).toHaveLength(2);
    expect(post[0]).toEqual({ matcher: "Bash", hooks: [USER_HOOK] });
    expect(post[1].hooks[0].command).toBe(cmd("PostToolUse"));
  });

  it("is idempotent", () => {
    const once = applyHooks({}, cmd).settings;
    const twice = applyHooks(once, cmd);
    expect(twice.changes).toEqual([]);
    expect(twice.settings).toEqual(once);
    for (const { event } of HOOK_EVENTS) expect(ours(twice.settings, event)).toHaveLength(1);
  });

  it("updates Buddy's own entry in place when it has moved, without adding a second one", () => {
    const once = applyHooks({}, cmd).settings;
    const moved = (event: string) => `node "D:/elsewhere/${HOOK_MARKER}" ${event} --port 5000`;
    const { settings, changes } = applyHooks(once, moved);
    expect(changes).toHaveLength(HOOK_EVENTS.length);
    for (const { event } of HOOK_EVENTS) {
      expect(ours(settings, event)).toHaveLength(1);
      expect(ours(settings, event)[0].command).toBe(moved(event));
    }
  });

  it("refuses files whose hooks it does not understand rather than guessing", () => {
    expect(() => applyHooks({ hooks: [] }, cmd)).toThrow(SettingsShapeError);
    expect(() => applyHooks({ hooks: "x" }, cmd)).toThrow(SettingsShapeError);
    expect(() => applyHooks({ hooks: { PostToolUse: { not: "a list" } } }, cmd)).toThrow(SettingsShapeError);
  });

  it("tolerates odd-but-valid groups it should leave alone", () => {
    const odd = { hooks: { Stop: [null, 5, { hooks: "nope" }, { matcher: "x" }] } } as Settings;
    const { settings } = applyHooks(odd, cmd);
    expect((settings.hooks as any).Stop.slice(0, 4)).toEqual((odd.hooks as any).Stop);
    expect(ours(settings, "Stop")).toHaveLength(1);
  });
});

describe("removeHooks", () => {
  it("removes exactly Buddy's hooks and nothing else", () => {
    const withBuddy = applyHooks(withUserHooks(), cmd).settings;
    const { settings, removed } = removeHooks(withBuddy);
    expect(removed).toBe(HOOK_EVENTS.length);
    expect(settings).toEqual(withUserHooks());
  });

  it("restores a pristine file exactly when Buddy was the only thing in it", () => {
    const { settings, removed } = removeHooks(applyHooks({ model: "opus" }, cmd).settings);
    expect(removed).toBe(HOOK_EVENTS.length);
    expect(settings).toEqual({ model: "opus" }); // no leftover empty `hooks`
    expect(removeHooks(applyHooks({}, cmd).settings).settings).toEqual({});
  });

  it("takes only Buddy's handler out of a group the user shares", () => {
    const shared: Settings = { hooks: { Stop: [{ hooks: [USER_HOOK, { type: "command", command: cmd("Stop"), timeout: 10 }] }] } };
    const { settings, removed } = removeHooks(shared);
    expect(removed).toBe(1);
    expect((settings.hooks as any).Stop).toEqual([{ hooks: [USER_HOOK] }]);
  });

  it("does nothing, and says so, when there is nothing to remove", () => {
    expect(removeHooks({})).toEqual({ settings: {}, removed: 0 });
    expect(removeHooks(withUserHooks())).toEqual({ settings: withUserHooks(), removed: 0 });
  });

  it("is idempotent", () => {
    const once = removeHooks(applyHooks({}, cmd).settings).settings;
    expect(removeHooks(once)).toEqual({ settings: once, removed: 0 });
  });

  it("refuses a file whose hooks it does not understand", () => {
    expect(() => removeHooks({ hooks: [] })).toThrow(SettingsShapeError);
  });
});

describe("inspectHooks", () => {
  it("reports the state of the installation", () => {
    expect(inspectHooks({}, cmd)).toBe("missing");
    expect(inspectHooks(withUserHooks(), cmd)).toBe("missing");
    expect(inspectHooks(applyHooks({}, cmd).settings, cmd)).toBe("installed");
    expect(inspectHooks(applyHooks(withUserHooks(), cmd).settings, cmd)).toBe("installed");

    const partial = applyHooks({}, cmd).settings;
    delete (partial.hooks as any).Stop;
    expect(inspectHooks(partial, cmd)).toBe("partial");

    expect(inspectHooks(applyHooks({}, (e) => `node "D:/old/${HOOK_MARKER}" ${e}`).settings, cmd)).toBe("outdated");
    expect(inspectHooks({ hooks: [] }, cmd)).toBe("unreadable");
    expect(inspectHooks({ hooks: { Stop: "x" } }, cmd)).toBe("unreadable");
  });
});

describe("previewBlock", () => {
  it("is valid JSON describing exactly what would be added", () => {
    const block = JSON.parse(previewBlock(cmd));
    expect(Object.keys(block.hooks)).toEqual(HOOK_EVENTS.map((e) => e.event));
    expect(block.hooks.PostToolUse[0]).toMatchObject({ matcher: "*", hooks: [{ type: "command", command: cmd("PostToolUse"), timeout: HOOK_TIMEOUT_S }] });
    // and it matches what applyHooks writes to an empty file
    expect(block).toEqual({ hooks: applyHooks({}, cmd).settings.hooks });
  });
});
