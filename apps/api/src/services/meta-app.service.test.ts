import { describe, expect, it } from "bun:test";
import {
  checkMetaAppCredentials,
  hashWebhookKey,
  META_APP_ID_PATTERN,
  META_APP_SECRET_PATTERN,
  secretHint,
} from "./meta-app.service.js";

function fakeFetch(
  status: number,
  body: unknown,
  seen: { url?: URL } = {},
): typeof fetch {
  return (async (input: URL | RequestInfo) => {
    seen.url = new URL(String(input));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}

describe("checkMetaAppCredentials", () => {
  it("reports the app name when Meta accepts the id and secret", async () => {
    const seen: { url?: URL } = {};
    const result = await checkMetaAppCredentials(
      "123456789012345",
      "abcdef0123456789abcdef0123456789",
      fakeFetch(200, { name: "Converra Messenger", id: "123456789012345" }, seen),
    );
    expect(result).toEqual({ ok: true, appName: "Converra Messenger" });
    // The secret only goes to Meta's Graph API, as an app access token.
    expect(seen.url?.host).toBe("graph.facebook.com");
    expect(seen.url?.pathname).toBe("/123456789012345");
    expect(seen.url?.searchParams.get("access_token")).toBe(
      "123456789012345|abcdef0123456789abcdef0123456789",
    );
  });

  it("passes on Meta's error message", async () => {
    const result = await checkMetaAppCredentials(
      "123456789012345",
      "wrongwrongwrongwrong",
      fakeFetch(400, { error: { message: "Invalid OAuth access token." } }),
    );
    expect(result).toEqual({ ok: false, error: "Invalid OAuth access token." });
  });

  it("explains when Meta cannot be reached", async () => {
    const failing = (async () => {
      throw new Error("getaddrinfo ENOTFOUND graph.facebook.com");
    }) as unknown as typeof fetch;
    const result = await checkMetaAppCredentials(
      "12345",
      "x".repeat(32),
      failing,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Could not reach Meta");
  });
});

describe("meta app helpers", () => {
  it("validates app ids and secrets", () => {
    expect(META_APP_ID_PATTERN.test("123456789012345")).toBe(true);
    expect(META_APP_ID_PATTERN.test("12ab")).toBe(false);
    expect(
      META_APP_SECRET_PATTERN.test("abcdef0123456789abcdef0123456789"),
    ).toBe(true);
    expect(META_APP_SECRET_PATTERN.test("short")).toBe(false);
    expect(META_APP_SECRET_PATTERN.test("has spaces in it 1234")).toBe(false);
  });

  it("shows only the last four characters of a secret", () => {
    expect(secretHint("abcdef0123456789")).toBe("6789");
  });

  it("hashes webhook keys to 64 hex characters", () => {
    expect(hashWebhookKey("key")).toMatch(/^[0-9a-f]{64}$/);
  });
});
