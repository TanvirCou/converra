import { describe, expect, test } from "bun:test";
import { parseBulkOptKeyword } from "./bulk-opt-out.js";

describe("parseBulkOptKeyword", () => {
  test.each([
    "STOP",
    "stop",
    " Stop! ",
    "Unsubscribe",
    "bondho",
    "Bondho koro",
    "বন্ধ",
    "বন্ধ করুন।",
  ])("treats %p as an opt-out", (text) => {
    expect(parseBulkOptKeyword(text)).toBe("opt_out");
  });

  test.each(["START", "start.", "Subscribe", "chalu", "চালু"])(
    "treats %p as an opt-in",
    (text) => {
      expect(parseBulkOptKeyword(text)).toBe("opt_in");
    },
  );

  test.each([
    null,
    undefined,
    "",
    "please stop sending the wrong size",
    "kobe start hobe?",
    "stop stop",
    "dokan bondho kokhon?",
  ])("ignores %p", (text) => {
    expect(parseBulkOptKeyword(text)).toBeNull();
  });
});
