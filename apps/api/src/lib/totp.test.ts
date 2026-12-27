import { expect, test } from "bun:test";
import { createTotpSecret, matchTotpStep, totpCode } from "./totp.js";

// "12345678901234567890" in base32: the key of the RFC 6238 test vectors.
const KEY = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test.each([
  [59, "287082"],
  [1111111109, "081804"],
  [1234567890, "005924"],
  [20000000000, "353130"],
])("matches the RFC vector at %i seconds", (seconds, code) => {
  expect(totpCode(KEY, Math.floor(seconds / 30))).toBe(code);
});

test("accepts one step of drift and nothing further", () => {
  const secret = createTotpSecret();
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  const now = 1_700_000_000_000;
  const step = Math.floor(now / 30_000);
  expect(matchTotpStep(secret, totpCode(secret, step - 1), now)).toBe(step - 1);
  expect(matchTotpStep(secret, totpCode(secret, step + 1), now)).toBe(step + 1);
  expect(matchTotpStep(KEY, totpCode(KEY, step + 5), now)).toBeNull();
  expect(matchTotpStep(secret, "abc", now)).toBeNull();
});
