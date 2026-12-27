import { describe, expect, test } from "bun:test";
import type { OutboundMessageIntent } from "@converra/shared";
import {
  buildLoginDialogUrl,
  ensureInstagramWebhook,
  getInstagramProfile,
  listUserPages,
  MetaGraphError,
} from "../../../services/meta-graph.js";
import {
  createOAuthState,
  oauthStateChannel,
  verifyOAuthState,
} from "../../../services/meta-pages.service.js";
import { instagramCapabilities, MetaMessengerAdapter } from "./adapter.js";
import {
  isMessengerPlaceholderName,
  type MessengerMessaging,
  messengerPlaceholderName,
  normalizeMessengerItem,
} from "./normalize.js";
import {
  classifyMessengerSendFailure,
  MessengerSendTransport,
  splitInstagramText,
} from "./transport.js";

const IG = "17841400000000001";
const CUSTOMER = "9876543210001601";

function normalize(message: MessengerMessaging["message"], echo = false) {
  return normalizeMessengerItem(
    {
      sender: { id: echo ? IG : CUSTOMER },
      recipient: { id: echo ? CUSTOMER : IG },
      timestamp: 1_790_000_000_000,
      message,
    },
    {
      companyId: "company-1",
      channelAccountId: "account-1",
      channel: "instagram",
      pageId: IG,
      receivedAt: "2026-12-24T00:00:00.000Z",
    },
  );
}

function textOf(message: MessengerMessaging["message"]) {
  const event = normalize(message).find((e) => e.kind === "message.upsert");
  return event?.kind === "message.upsert"
    ? event.payload.textContent
    : undefined;
}

describe("Instagram events", () => {
  test("carry Instagram's own channel, scopes and label", () => {
    const events = normalize({ mid: "ig1", text: "Dam koto?" });
    expect(events.map((e) => e.kind)).toEqual([
      "endpoint.upsert",
      "conversation.upsert",
      "message.upsert",
    ]);
    expect(new Set(events.map((e) => e.channel))).toEqual(
      new Set(["instagram"]),
    );
    const message = events[2];
    if (message?.kind !== "message.upsert") throw new Error("no message");
    expect(message.eventId).toBe("instagram:ig1:message.upsert");
    expect(message.payload.externalIdentityScope).toBe(
      `instagram-account:${IG}`,
    );
    expect(message.payload.sender).toMatchObject({
      identityScope: `instagram-igsid:${IG}`,
      addressDisplay: "Instagram user · 1601",
    });
    expect(
      isMessengerPlaceholderName(
        messengerPlaceholderName(CUSTOMER, "instagram"),
      ),
    ).toBe(true);
  });

  test("shares, story replies and unsupported messages stay readable", () => {
    expect(
      textOf({
        mid: "a",
        text: "price?",
        reply_to: { story: { id: "s", url: "https://x" } },
      }),
    ).toBe("[Replied to your story] price?");
    expect(
      textOf({
        mid: "b",
        attachments: [
          { type: "ig_reel", payload: { url: "https://cdn/reel" } },
        ],
      }),
    ).toBe("[Shared a reel]\nhttps://cdn/reel");
    expect(textOf({ mid: "c", is_unsupported: true })).toContain(
      "not supported",
    );
    expect(
      textOf({ mid: "d", attachments: [{ type: "ephemeral" }] }),
    ).toContain("Disappearing");
  });

  test("a message the customer unsent is deleted", () => {
    expect(normalize({ mid: "gone", is_deleted: true })).toMatchObject([
      { kind: "message.delete", payload: { externalMessageId: "gone" } },
    ]);
  });
});

describe("splitInstagramText", () => {
  test("leaves a short text alone", () => {
    expect(splitInstagramText(" Ji, ache ")).toEqual(["Ji, ache"]);
  });

  test("keeps every part under 1000 bytes and loses nothing", () => {
    const text = "আপনার অর্ডারটি আগামীকাল পৌঁছে যাবে। ধন্যবাদ ভাইয়া! ".repeat(40).trim();
    const parts = splitInstagramText(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(1000);
      expect(part).not.toContain("\ufffd");
    }
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(
      text.replace(/\s+/g, " "),
    );
    // Cut after a sentence, not inside one.
    expect(parts[0]).toMatch(/[।!]$/);
  });

  test("cuts a text without spaces, and never inside an emoji", () => {
    expect(splitInstagramText("x".repeat(2500)).map((p) => p.length)).toEqual([
      1000, 1000, 500,
    ]);
    const family = "👨‍👩‍👧‍👦";
    for (const part of splitInstagramText(family.repeat(100))) {
      expect(part.replaceAll(family, "")).toBe("");
    }
  });
});

function intent(payload: Record<string, unknown>): OutboundMessageIntent {
  return {
    id: "i",
    companyId: "c",
    channelAccountId: "a",
    conversationId: "v",
    operation: "send",
    idempotencyKey: "k",
    requestFingerprint: "f",
    attemptKey: "i:1",
    normalizedPayload: payload,
  };
}

function transport(responses: Response[] = []) {
  const sent: Array<{ path: string; body: Record<string, string> }> = [];
  const instance = new MessengerSendTransport(
    {
      resolveOutboundContext: async () => ({
        channel: "instagram",
        instagramAccountId: IG,
        pageId: "PAGE",
        psid: CUSTOMER,
        pageAccessToken: "token",
        lastInboundAt: new Date(),
      }),
      resolveAttachmentUrl: async () => "https://media.example/p.jpg",
    },
    (async (input: URL | string, init?: RequestInit) => {
      sent.push({
        path: new URL(String(input)).pathname,
        body: Object.fromEntries(new URLSearchParams(String(init?.body))),
      });
      return (
        responses.shift() ?? Response.json({ message_id: `m${sent.length}` })
      );
    }) as typeof fetch,
  );
  return { instance, sent };
}

describe("Sending on Instagram", () => {
  test("goes through the linked Page, scoped to the Instagram account", async () => {
    const { instance, sent } = transport();
    expect(
      await instance.send(intent({ messageType: "text", textContent: "Hi" })),
    ).toEqual({
      outcome: "confirmed",
      externalMessageId: "m1",
      externalIdentityScope: `instagram-account:${IG}`,
    });
    expect(sent[0]?.path).toBe("/PAGE/messages");
    expect(sent[0]?.body.messaging_type).toBeUndefined();
  });

  test("a long text is sent in order, as several messages", async () => {
    const { instance, sent } = transport();
    const result = await instance.send(
      intent({ messageType: "text", textContent: "word ".repeat(300) }),
    );
    expect(result).toMatchObject({ externalMessageId: "m1" });
    expect(sent.length).toBe(2);
  });

  test("a later part that Meta throttled is tried once more", async () => {
    const { instance, sent } = transport([
      Response.json({ message_id: "first" }),
      Response.json({ error: { message: "slow", code: 613 } }, { status: 400 }),
    ]);
    const result = await instance.send(
      intent({ messageType: "text", textContent: "word ".repeat(300) }),
    );
    expect(result).toMatchObject({ outcome: "confirmed" });
    expect(sent.length).toBe(3);
    expect(sent[2]?.body.message).toBe(sent[1]?.body.message as string);
  });

  test("Instagram's closed-window answer is understood", () => {
    expect(
      classifyMessengerSendFailure(new MetaGraphError("x", 400, 10, 2534022)),
    ).toEqual({
      outcome: "permanent_failure",
      errorCode: "messenger_outside_24h_window",
    });
  });

  test("the adapter answers as Instagram", async () => {
    const adapter = new MetaMessengerAdapter({}, "instagram");
    expect(adapter.channel).toBe("instagram");
    const image = instagramCapabilities().messageTypes.find(
      (type) => type.type === "image",
    );
    expect(image?.attachment?.maxBytes).toBe(8 * 1024 * 1024);
    expect(
      instagramCapabilities({ replyWindowClosed: true }).constraints
        .unavailableMessage,
    ).toContain("Instagram");
  });
});

describe("Instagram login", () => {
  test("asks for the Instagram permissions, and Messenger's does not", () => {
    const scope = (channel?: "instagram") =>
      new URL(
        buildLoginDialogUrl({
          appId: "1",
          redirectUri: "https://a.example",
          state: "s",
          channel,
        }),
      ).searchParams.get("scope");
    expect(scope("instagram")).toContain("instagram_manage_messages");
    expect(scope()).not.toContain("instagram");
  });

  test("the signed state remembers the network", () => {
    const claims = { companyId: "c", userId: "u" };
    const state = createOAuthState(claims, Date.now(), "instagram");
    expect(verifyOAuthState(state, claims)).toBe(true);
    expect(oauthStateChannel(state)).toBe("instagram");
    expect(oauthStateChannel(createOAuthState(claims))).toBe("messenger");
  });

  test("reads the Instagram account of each Page", async () => {
    const pages = await listUserPages(
      "t",
      (async () =>
        Response.json({
          data: [
            {
              id: "1",
              name: "Shop",
              access_token: "p",
              instagram_business_account: { id: IG, username: "shop" },
            },
            { id: "2", name: "No IG", access_token: "q" },
          ],
        })) as unknown as typeof fetch,
      true,
    );
    expect(pages.map((page) => page.instagram?.username ?? null)).toEqual([
      "shop",
      null,
    ]);
  });

  test("a customer without a name is known by their username", async () => {
    expect(
      await getInstagramProfile("1", "t", (async () =>
        Response.json({
          username: "rahim.bd",
        })) as unknown as typeof fetch),
    ).toEqual({ ok: true, name: "rahim.bd", pictureUrl: null });
  });
});

describe("ensureInstagramWebhook", () => {
  const input = {
    appId: "1",
    appSecret: "s",
    callbackUrl: "https://api.example/hook",
    verifyToken: "v",
  };
  async function run(existing: unknown[]) {
    const posts: URLSearchParams[] = [];
    const outcome = await ensureInstagramWebhook(input, (async (
      _url: URL,
      init?: RequestInit,
    ) => {
      if (init?.method === "POST") {
        posts.push(new URLSearchParams(String(init.body)));
        return Response.json({ success: true });
      }
      return Response.json({ data: existing });
    }) as unknown as typeof fetch);
    return { outcome, posts };
  }

  test("creates it when missing, leaving Messenger's alone", async () => {
    const { outcome, posts } = await run([
      { object: "page", callback_url: input.callbackUrl },
    ]);
    expect(outcome).toBe("ready");
    expect(posts[0]?.get("object")).toBe("instagram");
    expect(posts[0]?.get("fields")).toContain("messages");
  });

  test("adds missing fields and keeps the ones already chosen", async () => {
    const { posts } = await run([
      {
        object: "instagram",
        callback_url: input.callbackUrl,
        active: true,
        fields: [{ name: "comments" }],
      },
    ]);
    expect(posts[0]?.get("fields")?.split(",")).toEqual([
      "comments",
      "messages",
      "messaging_postbacks",
      "message_reactions",
    ]);
  });

  test("never takes over a webhook that points elsewhere", async () => {
    const { outcome, posts } = await run([
      {
        object: "instagram",
        callback_url: "https://other.example",
        active: true,
      },
    ]);
    expect(outcome).toBe("elsewhere");
    expect(posts).toHaveLength(0);
  });
});
