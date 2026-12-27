import { describe, expect, test } from "bun:test";
import { signConnectionAdmissionRequest } from "./connection-admission-signature.js";

describe("connection admission request signing", () => {
  test("matches the private control-plane contract", () => {
    expect(
      signConnectionAdmissionRequest(
        "test-secret",
        "1770000000",
        '{"companyId":"x"}',
      ),
    ).toBe(
      "757037bfae53f730c21da51e71caeabfa9c3ee579eb93e666ab1428923c948cc",
    );
  });
});
