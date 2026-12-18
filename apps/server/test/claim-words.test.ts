import { describe, expect, it } from "vitest";
import { keyWords, wordCoverage } from "../src/modules/intelligence/claim-words";

describe("the key words of a claim", () => {
  it("keeps the words that carry meaning, stemmed, and drops evidence ids and common words", () => {
    expect(keyWords("The README explicitly states that Buddy stores notes in SQLite (E3).", [])).toEqual(["buddy", "stores", "notes", "sqlite"]);
  });

  it("ignores the project's own name, which every piece of evidence would otherwise have to repeat", () => {
    expect(keyWords("keeper.raw culls photos with ONNX models", ["keeper.raw"])).toEqual(["culls", "photos", "onnx", "models"]);
    expect(keyWords("Django has a test suite", ["django"])).toEqual(["test", "suite"]);
  });

  it("reads numbers without their digit groups and spells months out", () => {
    expect(keyWords("53,292 commits since Oct 2005", [])).toEqual(["53292", "october", "2005"]);
  });

  it("keeps a short commit id, a dated version and an error code whole", () => {
    expect(keyWords("Commit 9bf5610 fixed E231 in 2017-02-01 (E12)", [])).toEqual(["9bf5610", "fixed", "e231", "2017-02-01"]);
  });
});

describe("how much of a claim its evidence mentions", () => {
  it("is the share of the claim's key words found in the evidence, with the ones it doesn't mention", () => {
    const out = wordCoverage("Payments use Stripe and PayPal.", ["feat: add Stripe payments"], []);
    expect(out.share).toBeCloseTo(2 / 3);
    expect(out.missing).toEqual(["paypal"]);
  });

  it("finds a date written in words in an ISO date of the evidence", () => {
    expect(wordCoverage("Version 1.0 was released on October 31, 2026.", ["commit abc1234 · 2026-10-31", "release version 1.0"], []).share).toBe(1);
    expect(wordCoverage("Work stopped in December 2026.", ["commit abc1234 · 2026-10-31"], []).missing).toEqual(["work", "stopped", "december"]);
  });

  it("matches different forms of the same word", () => {
    expect(wordCoverage("The changes were released.", ["Change the release script"], []).share).toBe(1);
    expect(wordCoverage("It copies files.", ["copy the file"], []).share).toBe(1);
    expect(wordCoverage("Stripe was chosen and written up.", ["Chose Stripe; write it up"], []).share).toBe(1);
    expect(wordCoverage("Version 1.0 was tagged.", ["version tag v1.0"], []).share).toBe(1);
  });

  it("counts a claim with no key words as fully mentioned: there's nothing to check", () => {
    expect(wordCoverage("It is the one.", ["anything"], [])).toEqual({ share: 1, missing: [] });
  });
});
