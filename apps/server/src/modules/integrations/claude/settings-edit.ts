import type { HooksState } from "@buddy/shared";

/** Every hook command Buddy writes contains this, which is how its entries are told apart from the user's own. */
export const HOOK_MARKER = "buddy-hook.mjs";

/** `matcher` is only meaningful for tool events. */
export const HOOK_EVENTS: { event: string; matcher?: string }[] = [
  { event: "SessionStart" },
  { event: "UserPromptSubmit" },
  { event: "PostToolUse", matcher: "*" },
  { event: "PostToolUseFailure", matcher: "*" },
  { event: "Stop" },
  { event: "SessionEnd" },
];

/** Seconds Claude Code may wait for the hook. The hook itself gives up after ~1.5 s; this is a backstop. */
export const HOOK_TIMEOUT_S = 10;

export type Settings = Record<string, unknown>;
export type ParseResult = { ok: true; value: Settings; indent: string | number; trailingNewline: boolean } | { ok: false; error: string };

/**
 * Parses a settings file. Anything that is not a plain JSON object is refused: Buddy never rewrites a file
 * it cannot fully understand, because rewriting would drop comments or other content.
 */
export function parseSettings(text: string): ParseResult {
  const body = text.replace(/^﻿/, "");
  if (body.trim() === "") return { ok: true, value: {}, indent: 2, trailingNewline: true };
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (err) {
    return { ok: false, error: `not valid JSON (${err instanceof Error ? err.message : "parse error"})` };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "the top level is not a JSON object" };
  const m = /^([ \t]+)"/m.exec(body);
  return { ok: true, value: value as Settings, indent: m ? (m[1]!.startsWith("\t") ? "\t" : m[1]!.length) : 2, trailingNewline: body.endsWith("\n") };
}

export function stringifySettings(value: Settings, style: { indent: string | number; trailingNewline: boolean }): string {
  return JSON.stringify(value, null, style.indent) + (style.trailingNewline ? "\n" : "");
}

interface HookHandler {
  type?: unknown;
  command?: unknown;
  [k: string]: unknown;
}
interface HookGroup {
  matcher?: unknown;
  hooks?: unknown;
  [k: string]: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isOurs = (h: unknown): boolean => isObject(h) && typeof h.command === "string" && h.command.includes(HOOK_MARKER);

export class SettingsShapeError extends Error {}

/** Returns the `hooks` object, or throws if the file uses it in a way Buddy does not understand. */
function hooksOf(settings: Settings, create: boolean): Record<string, unknown> | undefined {
  const hooks = settings.hooks;
  if (hooks === undefined) {
    if (!create) return undefined;
    return (settings.hooks = {}) as Record<string, unknown>;
  }
  if (!isObject(hooks)) throw new SettingsShapeError('"hooks" is not an object');
  return hooks;
}

function groupsOf(hooks: Record<string, unknown>, event: string, create: boolean): HookGroup[] | undefined {
  const groups = hooks[event];
  if (groups === undefined) {
    if (!create) return undefined;
    return (hooks[event] = []) as HookGroup[];
  }
  if (!Array.isArray(groups)) throw new SettingsShapeError(`hooks.${event} is not a list`);
  return groups as HookGroup[];
}

/**
 * Adds Buddy's hooks, touching nothing else. Each event gets its own new group so Buddy's entry can be
 * removed without disturbing the user's groups for the same event. If Buddy's entry already exists it is
 * updated in place (e.g. after the repository moved).
 */
export function applyHooks(settings: Settings, commandFor: (event: string) => string): { settings: Settings; changes: string[] } {
  const next = structuredClone(settings);
  const hooks = hooksOf(next, true)!;
  const changes: string[] = [];

  for (const { event, matcher } of HOOK_EVENTS) {
    const command = commandFor(event);
    const groups = groupsOf(hooks, event, true)!;

    let found = false;
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) continue;
      for (const handler of group.hooks as HookHandler[]) {
        if (!isOurs(handler)) continue;
        found = true;
        if (handler.command !== command || handler.timeout !== HOOK_TIMEOUT_S) {
          handler.command = command;
          handler.timeout = HOOK_TIMEOUT_S;
          changes.push(`Update the Buddy ${event} hook`);
        }
      }
    }
    if (!found) {
      groups.push({ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_S }] });
      changes.push(`Add a ${event} hook`);
    }
  }
  return { settings: next, changes };
}

/** Removes only Buddy's hook handlers, tidying up groups, events and `hooks` that become empty. */
export function removeHooks(settings: Settings): { settings: Settings; removed: number } {
  const next = structuredClone(settings);
  const hooks = hooksOf(next, false);
  if (!hooks) return { settings: next, removed: 0 };

  let removed = 0;
  for (const event of Object.keys(hooks)) {
    const groups = groupsOf(hooks, event, false)!;
    const kept: HookGroup[] = [];
    for (const group of groups) {
      if (isObject(group) && Array.isArray(group.hooks)) {
        const before = group.hooks.length;
        group.hooks = (group.hooks as unknown[]).filter((h) => !isOurs(h));
        removed += before - (group.hooks as unknown[]).length;
        if ((group.hooks as unknown[]).length === 0 && before > 0) continue; // the group only held Buddy's handler
      }
      kept.push(group);
    }
    if (kept.length > 0) hooks[event] = kept;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length === 0) delete next.hooks;
  return { settings: next, removed };
}

/** What state are Buddy's hooks in? `commandFor` is the command Buddy would write today. */
export function inspectHooks(settings: Settings, commandFor: (event: string) => string): HooksState {
  let hooks: Record<string, unknown> | undefined;
  try {
    hooks = hooksOf(settings, false);
  } catch {
    return "unreadable";
  }
  let present = 0;
  let current = 0;
  for (const { event } of HOOK_EVENTS) {
    let groups: HookGroup[] | undefined;
    try {
      groups = hooks ? groupsOf(hooks, event, false) : undefined;
    } catch {
      return "unreadable";
    }
    const ours = (groups ?? []).flatMap((g) => (isObject(g) && Array.isArray(g.hooks) ? (g.hooks as HookHandler[]).filter(isOurs) : []));
    if (ours.length === 0) continue;
    present++;
    if (ours.some((h) => h.command === commandFor(event))) current++;
  }
  if (present === 0) return "missing";
  if (present < HOOK_EVENTS.length) return "partial";
  return current === HOOK_EVENTS.length ? "installed" : "outdated";
}

/** The hooks Buddy would add, as text for the preview. */
export function previewBlock(commandFor: (event: string) => string): string {
  const block: Record<string, unknown[]> = {};
  for (const { event, matcher } of HOOK_EVENTS) {
    block[event] = [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: commandFor(event), timeout: HOOK_TIMEOUT_S }] }];
  }
  return JSON.stringify({ hooks: block }, null, 2);
}
