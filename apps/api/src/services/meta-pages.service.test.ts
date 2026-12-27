import { describe, expect, test } from "bun:test";
import { ChannelCredentialCipher } from "./channel-credential.service.js";
import {
  buildLoginDialogUrl,
  downloadMessengerAttachment,
  exchangeLoginCode,
  getMessengerConversationName,
  getMessengerProfile,
  isProfilePermissionError,
  listUserPages,
  MetaGraphError,
  subscribePage,
  unsubscribePage,
} from "./meta-graph.js";
import {
  createOAuthState,
  openPagesTicket,
  sealPagesTicket,
  verifyOAuthState,
} from "./meta-pages.service.js";

const cipher = new ChannelCredentialCipher(
  "v1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
  "v1",
);
const claims = { companyId: "company-a", userId: "user-a" };

interface Call {
  url: URL;
  method: string;
  body: string | null;
}

function fakeFetch(responses: unknown[]): {
  fetch: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const queue = [...responses];
  const impl = (async (input: URL | string, init?: RequestInit) => {
    calls.push({
      url: new URL(String(input)),
      method: init?.method ?? "GET",
      body: init?.body ? String(init.body) : null,
    });
    const next = queue.shift();
    if (next instanceof Response) return next;
    return new Response(JSON.stringify(next), { status: 200 });
  }) as typeof fetch;
  return { fetch: impl, calls };
}

describe("OAuth state", () => {
  test("accepts its own unexpired state for the same user and workspace", () => {
    const state = createOAuthState(claims);
    expect(verifyOAuthState(state, claims)).toBe(true);
  });

  test("rejects another workspace, another user, expiry and tampering", () => {
    const now = Date.now();
    const state = createOAuthState(claims, now);
    expect(verifyOAuthState(state, { ...claims, companyId: "company-b" })).toBe(
      false,
    );
    expect(verifyOAuthState(state, { ...claims, userId: "user-b" })).toBe(
      false,
    );
    expect(verifyOAuthState(state, claims, now + 11 * 60_000)).toBe(false);
    const [payload, signature] = state.split(".");
    const forged = Buffer.from(
      JSON.stringify({ c: "company-b", u: "user-a", e: now + 60_000, n: "x" }),
    ).toString("base64url");
    expect(
      verifyOAuthState(`${forged}.${signature}`, {
        ...claims,
        companyId: "company-b",
      }),
    ).toBe(false);
    expect(verifyOAuthState(`${payload}.`, claims)).toBe(false);
    expect(verifyOAuthState("garbage", claims)).toBe(false);
  });
});

describe("Pages ticket", () => {
  const pages = [
    { id: "111", name: "Shop", accessToken: "page-token-1", pictureUrl: null },
  ];

  test("round-trips, and never shows the token in the sealed form", () => {
    const ticket = sealPagesTicket(pages, claims, cipher);
    expect(ticket).not.toContain("page-token-1");
    expect(openPagesTicket(ticket, claims, cipher)).toEqual([
      { id: "111", name: "Shop", token: "page-token-1", pictureUrl: null },
    ]);
  });

  test("cannot be opened by another user, after expiry, or when altered", () => {
    const now = Date.now();
    const ticket = sealPagesTicket(pages, claims, cipher, now);
    expect(() =>
      openPagesTicket(ticket, { ...claims, userId: "user-b" }, cipher, now),
    ).toThrow("invalid");
    expect(() =>
      openPagesTicket(ticket, claims, cipher, now + 16 * 60_000),
    ).toThrow("expired");
    const parts = ticket.split(".");
    parts[3] = `A${parts[3]?.slice(1)}`;
    expect(() => openPagesTicket(parts.join("."), claims, cipher, now)).toThrow(
      "invalid",
    );
  });
});

describe("Meta Graph client", () => {
  test("login URL asks for the Messenger permissions and carries the state", () => {
    const url = new URL(
      buildLoginDialogUrl({
        appId: "123456",
        redirectUri: "https://app.example/oauth/meta/callback",
        state: "s.t",
      }),
    );
    expect(url.hostname).toBe("www.facebook.com");
    expect(url.searchParams.get("client_id")).toBe("123456");
    expect(url.searchParams.get("state")).toBe("s.t");
    expect(url.searchParams.get("scope")).toContain("pages_messaging");
    expect(url.searchParams.get("scope")).toContain("pages_manage_metadata");
  });

  test("exchanges the code, then upgrades to a long-lived token", async () => {
    const { fetch, calls } = fakeFetch([
      { access_token: "short" },
      { access_token: "long" },
    ]);
    const token = await exchangeLoginCode(
      {
        appId: "123456",
        appSecret: "secret",
        redirectUri: "https://app.example/oauth/meta/callback",
        code: "the-code",
      },
      fetch,
    );
    expect(token).toBe("long");
    expect(calls[0]?.url.searchParams.get("code")).toBe("the-code");
    expect(calls[1]?.url.searchParams.get("grant_type")).toBe(
      "fb_exchange_token",
    );
    expect(calls[1]?.url.searchParams.get("fb_exchange_token")).toBe("short");
  });

  test("lists Pages across pages of results and skips Pages without a token", async () => {
    const { fetch, calls } = fakeFetch([
      {
        data: [
          {
            id: "1",
            name: "One",
            access_token: "t1",
            picture: { data: { url: "https://pic/1" } },
          },
          { id: "2", name: "No token" },
        ],
        paging: { cursors: { after: "cursor-1" }, next: "https://next" },
      },
      { data: [{ id: "3", name: "Three", access_token: "t3" }] },
    ]);
    const pages = await listUserPages("user-token", fetch);
    expect(pages).toEqual([
      { id: "1", name: "One", accessToken: "t1", pictureUrl: "https://pic/1" },
      { id: "3", name: "Three", accessToken: "t3", pictureUrl: null },
    ]);
    expect(calls[1]?.url.searchParams.get("after")).toBe("cursor-1");
  });

  test("subscribes with the token in the body, not the URL", async () => {
    const { fetch, calls } = fakeFetch([{ success: true }]);
    await subscribePage("111", "page-token", fetch);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url.pathname).toBe("/111/subscribed_apps");
    expect(calls[0]?.url.search).toBe("");
    expect(calls[0]?.body).toContain("access_token=page-token");
    expect(calls[0]?.body).toContain("subscribed_fields=messages");
  });

  test("a Graph error becomes a MetaGraphError with Meta's message", async () => {
    const { fetch } = fakeFetch([
      new Response(
        JSON.stringify({ error: { message: "Invalid token", code: 190 } }),
        { status: 400 },
      ),
    ]);
    const failure = await unsubscribePage("111", "bad", fetch).catch((e) => e);
    expect(failure).toBeInstanceOf(MetaGraphError);
    expect(failure.message).toBe("Invalid token");
    expect(failure.code).toBe(190);
  });

  test("attachments download only from Meta's CDN", async () => {
    const { fetch, calls } = fakeFetch([
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    ]);
    const file = await downloadMessengerAttachment(
      "https://scontent.xx.fbcdn.net/v/p.jpg?oh=1",
      fetch,
    );
    expect(Array.from(file.data)).toEqual([1, 2, 3]);
    expect(file.contentType).toBe("image/jpeg");
    for (const bad of [
      "http://scontent.xx.fbcdn.net/p.jpg",
      "https://127.0.0.1/p.jpg",
      "https://fbcdn.net.evil.example/p.jpg",
      "https://evilfbcdn.net/p.jpg",
      "not a url",
    ]) {
      await expect(downloadMessengerAttachment(bad, fetch)).rejects.toThrow(
        "invalid file URL",
      );
    }
    expect(calls).toHaveLength(1);
  });

  test("an attachment over 25 MB is refused", async () => {
    const { fetch } = fakeFetch([
      new Response("x", {
        status: 200,
        headers: { "content-length": String(26 * 1024 * 1024) },
      }),
    ]);
    await expect(
      downloadMessengerAttachment("https://cdn.fbsbx.com/big.mp4", fetch),
    ).rejects.toThrow("exceeds the download limit");
  });

  test("a customer profile brings the name and the picture", async () => {
    const { fetch, calls } = fakeFetch([
      {
        first_name: "Rahim",
        last_name: "Uddin",
        profile_pic: "https://platform-lookaside.fbsbx.com/p.jpg",
      },
    ]);
    expect(await getMessengerProfile("PSID", "page-token", fetch)).toEqual({
      ok: true,
      name: "Rahim Uddin",
      pictureUrl: "https://platform-lookaside.fbsbx.com/p.jpg",
    });
    expect(calls[0]?.url.searchParams.get("fields")).toBe(
      "first_name,last_name,profile_pic",
    );
  });

  test("a missing profile feature is told apart from other refusals", async () => {
    const { fetch } = fakeFetch([
      new Response(
        JSON.stringify({
          error: {
            message: "Unsupported get request.",
            code: 100,
            error_subcode: 33,
          },
        }),
        { status: 400 },
      ),
      new Response(
        JSON.stringify({ error: { message: "No profile", code: 2018218 } }),
        { status: 400 },
      ),
    ]);
    const refused = await getMessengerProfile("PSID", "t", fetch);
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("expected a refusal");
    expect(isProfilePermissionError(refused.error)).toBe(true);
    const other = await getMessengerProfile("PSID", "t", fetch);
    if (other.ok) throw new Error("expected a refusal");
    expect(isProfilePermissionError(other.error)).toBe(false);
  });

  test("the Page's conversation names a customer when the profile is withheld", async () => {
    const { fetch, calls } = fakeFetch([
      {
        data: [
          {
            participants: {
              data: [
                { id: "PAGE", name: "Meghna Shop", email: "page@facebook.com" },
                { id: "PSID", name: "Karim Mia", email: "x@facebook.com" },
              ],
            },
          },
        ],
      },
      { data: [] },
    ]);
    expect(
      await getMessengerConversationName("PAGE", "PSID", "page-token", fetch),
    ).toBe("Karim Mia");
    expect(calls[0]?.url.pathname).toBe("/PAGE/conversations");
    expect(calls[0]?.url.searchParams.get("user_id")).toBe("PSID");
    expect(calls[0]?.url.searchParams.get("platform")).toBe("messenger");
    expect(
      await getMessengerConversationName("PAGE", "PSID", "page-token", fetch),
    ).toBeNull();
  });
});
