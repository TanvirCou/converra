import { describe, expect, test } from "bun:test";
import { normalizePhone } from "./context.js";

describe("normalizePhone", () => {
  test.each([
    ["+880 1711-223344", "01711223344"],
    ["8801711223344", "01711223344"],
    ["00880 1711 223344", "01711223344"],
    ["+880 (0) 1711 223344", "01711223344"],
    ["01711223344", "01711223344"],
    // Excel stores a phone number as a number and drops the 0.
    ["1711223344", "01711223344"],
    // Not Bangladeshi mobile numbers, or only part of one.
    ["6580001002", "6580001002"],
    ["17112", "17112"],
    ["", ""],
    [null, ""],
  ])("%p becomes %p", (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });
});
