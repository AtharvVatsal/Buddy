import { describe, expect, it, vi } from "vitest";
import { ApiClientError } from "./api";
import { OutcomeUnknownError, saveAndConfirm, saveErrorText } from "./outcome";

const network = new ApiClientError("network", "Can't reach the Buddy service.");
const refused = new ApiClientError("validation_error", "Give an http:// address", 400);
type S = { on: boolean; paths?: string[]; nested?: { a: boolean; b: boolean } };
const run = (attempt: Partial<S> | Record<string, unknown>, send: () => Promise<S>, read: () => Promise<S>) => saveAndConfirm(attempt, send, read);

describe("a save whose answer may be lost", () => {
  it("is what the server answered, without reading again", async () => {
    const read = vi.fn();
    expect(await run({ on: true }, async () => ({ on: true }), read)).toEqual({ on: true });
    expect(read).not.toHaveBeenCalled();
  });

  it("succeeded when what is saved holds it, though the answer never came", async () => {
    expect(await run({ on: false }, () => Promise.reject(network), async () => ({ on: false }))).toEqual({ on: false });
    expect(await run({ nested: { a: true } }, () => Promise.reject(network), async () => ({ on: true, nested: { a: true, b: false } }))).toMatchObject({ nested: { a: true } });
    // the server drops repeats, and their order doesn't matter
    expect(await run({ paths: ["b", "a", "a"] }, () => Promise.reject(network), async () => ({ on: true, paths: ["a", "b"] }))).toBeTruthy();
  });

  it("failed when what is saved doesn't", async () => {
    await expect(run({ on: false }, () => Promise.reject(network), async () => ({ on: true }))).rejects.toBe(network);
    await expect(run({ paths: ["a"] }, () => Promise.reject(network), async () => ({ on: true, paths: ["a", "b"] }))).rejects.toBe(network);
  });

  it("isn't known when that can't be read, or doesn't say", async () => {
    await expect(run({ on: false }, () => Promise.reject(network), () => Promise.reject(network))).rejects.toBeInstanceOf(OutcomeUnknownError);
    // a key is never sent back, so what is saved can't show whether a new one was taken
    await expect(run({ apiKey: "k", on: true }, () => Promise.reject(network), async () => ({ on: true }))).rejects.toBeInstanceOf(OutcomeUnknownError);
  });

  it("failed for certain when it was refused, without reading again", async () => {
    const read = vi.fn();
    await expect(run({ on: false }, () => Promise.reject(refused), read)).rejects.toBe(refused);
    expect(read).not.toHaveBeenCalled();
  });

  it("is said in words that fit", () => {
    expect(saveErrorText(refused)).toBe("Give an http:// address");
    expect(saveErrorText(network)).toBe("That didn't save. Try again.");
    expect(saveErrorText(new ApiClientError("internal_error", "boom", 500))).toBe("That didn't save. Try again.");
    expect(saveErrorText(new OutcomeUnknownError())).toMatch(/isn't known whether that was saved/);
  });
});
