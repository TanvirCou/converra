import { describe, expect, test } from "bun:test";
import type { OutboundMessageIntent } from "@converra/shared";
import { MetaGraphError } from "../../../services/meta-graph.js";
import { MetaMessengerAdapter } from "./adapter.js";
import {
  classifyMessengerSendFailure,
  MessengerLocalFailure,
  type MessengerOutboundContext,
  MessengerSendTransport,
} from "./transport.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");

function intent(payload: Record<string, unknown>): OutboundMessageIntent {
  return {
    id: "intent-1",
    companyId: "company-1",
    channelAccountId: "account-1",
    conversationId: "conv-1",
    operation: "send",
    idempotencyKey: "key",
    requestFingerprint: "fp",
    attemptKey: "intent-1:1",
    normalizedPayload: payload,
  };
}

function setup(
  options: {
    lastInboundAt?: Date | null;
    responses?: Array<Response | Error>;
  } = {},
) {
  const sent: Array<Record<string, string>> = [];
  const queue = [...(options.responses ?? [])];
  const fetchImpl = (async (_input: URL | string, init?: RequestInit) => {
    sent.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return (
      next ??
      new Response(JSON.stringify({ message_id: `m_out_${sent.length}` }), {
        status: 200,
      })
    );
  }) as typeof fetch;
  const context: MessengerOutboundContext = {
    pageId: "PAGE",
    psid: "PSID",
    pageAccessToken: "page-token",
    lastInboundAt:
      options.lastInboundAt === undefined
        ? new Date(NOW - 60_000)
        : options.lastInboundAt,
  };
  const transport = new MessengerSendTransport(
    {
      resolveOutboundContext: async () => context,
      resolveAttachmentUrl: async () => "https://media.example/p.jpg?sig=1",
    },
    fetchImpl,
    () => NOW,
  );
  return { transport, sent };
}

describe("MessengerSendTransport", () => {
  test("sends text as a 24-hour reply and returns Messenger's message ID", async () => {
    const { transport, sent } = setup();
    const result = await transport.send(
      intent({ messageType: "text", textContent: " Ji, 500 taka " }),
    );
    expect(result).toEqual({
      outcome: "confirmed",
      externalMessageId: "m_out_1",
      externalIdentityScope: "messenger-page:PAGE",
    });
    expect(sent[0]).toMatchObject({
      access_token: "page-token",
      messaging_type: "RESPONSE",
      recipient: JSON.stringify({ id: "PSID" }),
      message: JSON.stringify({ text: "Ji, 500 taka" }),
    });
  });

  test("a photo goes first and its caption follows as text", async () => {
    const { transport, sent } = setup();
    const result = await transport.send(
      intent({
        messageType: "image",
        textContent: "Ei je chhobi",
        attachments: [{ ordinal: 0, storageUri: "media/x.jpg" }],
      }),
    );
    expect(result.outcome).toBe("confirmed");
    expect(result.outcome === "confirmed" && result.externalMessageId).toBe(
      "m_out_1",
    );
    expect(JSON.parse(sent[0]?.message ?? "{}")).toEqual({
      attachment: {
        type: "image",
        payload: {
          url: "https://media.example/p.jpg?sig=1",
          is_reusable: false,
        },
      },
    });
    expect(JSON.parse(sent[1]?.message ?? "{}")).toEqual({
      text: "Ei je chhobi",
    });
  });

  test("past 24 hours, or with no customer message, nothing is sent", async () => {
    for (const last of [new Date(NOW - 25 * 3600_000), null]) {
      const { transport, sent } = setup({ lastInboundAt: last });
      expect(
        await transport.send(
          intent({ messageType: "text", textContent: "hi" }),
        ),
      ).toEqual({
        outcome: "permanent_failure",
        errorCode: "messenger_outside_24h_window",
      });
      expect(sent).toHaveLength(0);
    }
  });

  test("empty text and unsupported types fail before Meta is asked", async () => {
    const { transport, sent } = setup();
    expect(
      await transport.send(intent({ messageType: "text", textContent: "  " })),
    ).toMatchObject({ errorCode: "messenger_empty_message" });
    expect(
      await transport.send(intent({ messageType: "location" })),
    ).toMatchObject({ errorCode: "messenger_message_type_unsupported" });
    expect(
      await transport.send(intent({ messageType: "image", attachments: [] })),
    ).toMatchObject({ errorCode: "messenger_attachment_missing" });
    expect(sent).toHaveLength(0);
  });

  test("a network failure is uncertain, so it is never sent twice", async () => {
    const { transport } = setup({
      responses: [new TypeError("socket hang up")],
    });
    expect(
      await transport.send(intent({ messageType: "text", textContent: "hi" })),
    ).toEqual({
      outcome: "uncertain",
      errorCode: "messenger_send_outcome_unknown",
    });
  });
});

describe("classifyMessengerSendFailure", () => {
  test("maps Meta's errors to what the outbox should do", () => {
    expect(
      classifyMessengerSendFailure(new MetaGraphError("limit", 400, 613)),
    ).toMatchObject({ outcome: "transient_failure", retryAfterMs: 60_000 });
    expect(
      classifyMessengerSendFailure(
        new MetaGraphError("window", 400, 10, 2018278),
      ),
    ).toEqual({
      outcome: "permanent_failure",
      errorCode: "messenger_outside_24h_window",
    });
    expect(
      classifyMessengerSendFailure(new MetaGraphError("gone", 400, 551)),
    ).toMatchObject({ errorCode: "messenger_recipient_unavailable" });
    expect(
      classifyMessengerSendFailure(new MetaGraphError("token", 400, 190)),
    ).toMatchObject({ errorCode: "messenger_page_token_invalid" });
    expect(
      classifyMessengerSendFailure(new MetaGraphError("bad", 400, 100)),
    ).toMatchObject({ outcome: "permanent_failure" });
    expect(
      classifyMessengerSendFailure(new MetaGraphError("down", 503, 2)),
    ).toMatchObject({ outcome: "uncertain" });
    expect(
      classifyMessengerSendFailure(new MessengerLocalFailure("x")),
    ).toMatchObject({ outcome: "uncertain" });
  });
});

describe("MetaMessengerAdapter capabilities", () => {
  const context = {
    companyId: "company-1",
    channelAccountId: "account-1",
    now: new Date(NOW).toISOString(),
  };

  test("the account can send text and media", async () => {
    const caps = await new MetaMessengerAdapter().resolveCapabilities(context);
    expect(
      caps.messageTypes.filter((t) => t.enabled).map((t) => t.type),
    ).toEqual(["text", "image", "video", "audio", "document"]);
    expect(caps.outboundInitiation).toBe(false);
  });

  test("a conversation past 24 hours cannot send, and says why", async () => {
    const adapter = new MetaMessengerAdapter({
      lastInboundAt: async () => new Date(NOW - 30 * 3600_000),
    });
    const caps = await adapter.resolveCapabilities({
      ...context,
      conversationId: "conv-1",
    });
    expect(caps.messageTypes.every((t) => !t.enabled)).toBe(true);
    expect(caps.messageTypes[0]?.unavailableReasonCode).toBe(
      "messenger_outside_24h_window",
    );
    expect(String(caps.constraints.unavailableMessage)).toContain("24 hours");

    const open = new MetaMessengerAdapter({
      lastInboundAt: async () => new Date(NOW - 3600_000),
    });
    const openCaps = await open.resolveCapabilities({
      ...context,
      conversationId: "conv-1",
    });
    expect(openCaps.messageTypes[0]?.enabled).toBe(true);
  });
});
