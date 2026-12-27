import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  isMessengerPlaceholderName,
  type MessengerMessaging,
  messengerPlaceholderName,
  normalizeMessengerItem,
  verifyMetaSignature,
} from "./normalize.js";

const context = {
  companyId: "company-1",
  channelAccountId: "account-1",
  pageId: "PAGE",
  receivedAt: "2026-12-22T10:00:00.000Z",
  ownAppId: "555",
  names: new Map([["PSID", "Rahim Uddin"]]),
};

const kinds = (items: MessengerMessaging) =>
  normalizeMessengerItem(items, context).map((event) => event.kind);

describe("verifyMetaSignature", () => {
  const body = new TextEncoder().encode('{"object":"page"}');
  const good = `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`;

  test("accepts Meta's signature of the exact body", () => {
    expect(verifyMetaSignature(body, good, "app-secret")).toBe(true);
  });

  test("rejects a wrong secret, a changed body, and a missing or malformed header", () => {
    expect(verifyMetaSignature(body, good, "other-secret")).toBe(false);
    expect(
      verifyMetaSignature(new TextEncoder().encode("{}"), good, "app-secret"),
    ).toBe(false);
    expect(verifyMetaSignature(body, undefined, "app-secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha1=abc", "app-secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=zz", "app-secret")).toBe(false);
  });
});

describe("normalizeMessengerItem", () => {
  test("a customer's text becomes endpoint, conversation and inbound message", () => {
    const events = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        timestamp: 1_766_400_000_000,
        message: { mid: "m_1", text: "Dam koto?" },
      },
      context,
    );
    expect(events.map((event) => event.kind)).toEqual([
      "endpoint.upsert",
      "conversation.upsert",
      "message.upsert",
    ]);
    const message = events[2];
    if (message?.kind !== "message.upsert") throw new Error("no message");
    expect(message.channel).toBe("messenger");
    expect(message.provider).toBe("meta_cloud");
    expect(message.providerOccurredAt).toBe(
      new Date(1_766_400_000_000).toISOString(),
    );
    expect(message.payload).toMatchObject({
      externalMessageId: "m_1",
      externalIdentityScope: "messenger-page:PAGE",
      direction: "inbound",
      normalizedType: "text",
      textContent: "Dam koto?",
      sender: {
        externalId: "PSID",
        identityScope: "facebook-psid:PAGE",
        displayName: "Rahim Uddin",
      },
      conversation: {
        externalThreadId: "PAGE:PSID",
        clientThreadKey: "messenger:PAGE:PSID",
        kind: "direct",
      },
    });
  });

  test("photos keep Meta's URL for the fetch worker", () => {
    const events = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        timestamp: 1,
        message: {
          mid: "m_2",
          attachments: [
            {
              type: "image",
              payload: { url: "https://scontent.xx.fbcdn.net/a.jpg" },
            },
            {
              type: "image",
              payload: { url: "https://scontent.xx.fbcdn.net/b.jpg" },
            },
          ],
        },
      },
      context,
    );
    const message = events.at(-1);
    if (message?.kind !== "message.upsert") throw new Error("no message");
    expect(message.payload.normalizedType).toBe("image");
    expect(message.payload.attachments).toEqual([
      {
        ordinal: 0,
        kind: "image",
        providerAttachmentId: "https://scontent.xx.fbcdn.net/a.jpg",
        status: "pending",
      },
      {
        ordinal: 1,
        kind: "image",
        providerAttachmentId: "https://scontent.xx.fbcdn.net/b.jpg",
        status: "pending",
      },
    ]);
  });

  test("a sticker and a voice note are typed as such", () => {
    const sticker = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        message: {
          mid: "m_3",
          sticker_id: 369239263222822,
          attachments: [
            {
              type: "image",
              payload: {
                url: "https://scontent.xx.fbcdn.net/like.png",
                sticker_id: 369239263222822,
              },
            },
          ],
        },
      },
      context,
    ).at(-1);
    const voice = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        message: {
          mid: "m_4",
          attachments: [
            { type: "audio", payload: { url: "https://cdn.fbsbx.com/v.mp4" } },
          ],
        },
      },
      context,
    ).at(-1);
    expect(
      sticker?.kind === "message.upsert" && sticker.payload.normalizedType,
    ).toBe("sticker");
    expect(
      voice?.kind === "message.upsert" && voice.payload.normalizedType,
    ).toBe("audio");
  });

  test("a reply from the Page inbox is an outbound message in the customer's thread", () => {
    const events = normalizeMessengerItem(
      {
        sender: { id: "PAGE" },
        recipient: { id: "PSID" },
        message: {
          mid: "m_5",
          text: "Ji, 500 taka",
          is_echo: true,
          app_id: 263902037430900,
        },
      },
      context,
    );
    const message = events.at(-1);
    if (message?.kind !== "message.upsert") throw new Error("no message");
    expect(message.payload.direction).toBe("outbound");
    expect(message.payload.sender).toBeUndefined();
    expect(message.payload.conversation.externalThreadId).toBe("PAGE:PSID");
  });

  test("an echo of this workspace's own send is skipped", () => {
    expect(
      kinds({
        sender: { id: "PAGE" },
        recipient: { id: "PSID" },
        message: { mid: "m_6", text: "sent by us", is_echo: true, app_id: 555 },
      }),
    ).toEqual([]);
  });

  test("a tapped button reads as the customer saying its label", () => {
    const message = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        timestamp: 7,
        postback: { mid: "m_7", title: "Order now", payload: "ORDER" },
      },
      context,
    ).at(-1);
    if (message?.kind !== "message.upsert") throw new Error("no message");
    expect(message.payload.textContent).toBe("Order now");
    expect(message.payload.direction).toBe("inbound");
  });

  test("reactions add and remove one reaction per person per message", () => {
    const add = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        timestamp: 8,
        reaction: {
          mid: "m_1",
          action: "react",
          emoji: "😍",
          reaction: "love",
        },
      },
      context,
    ).at(-1);
    const remove = normalizeMessengerItem(
      {
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        timestamp: 9,
        reaction: { mid: "m_1", action: "unreact" },
      },
      context,
    ).at(-1);
    expect(add?.kind).toBe("reaction.upsert");
    expect(remove?.kind).toBe("reaction.delete");
    if (add?.kind !== "reaction.upsert" || remove?.kind !== "reaction.delete") {
      throw new Error("no reaction");
    }
    expect(add.payload.externalReactionId).toBe(
      remove.payload.externalReactionId,
    );
    expect(add.payload.emoji).toBe("😍");
  });

  test("delivery reports one update per message; read watermarks and empty items are ignored", () => {
    expect(
      kinds({
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        delivery: { mids: ["m_a", "m_b"], watermark: 1 },
      }),
    ).toEqual(["delivery.update", "delivery.update"]);
    expect(
      kinds({
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        read: { watermark: 1 },
      }),
    ).toEqual([]);
    expect(
      kinds({ sender: { id: "PAGE" }, recipient: { id: "PAGE" } }),
    ).toEqual([]);
  });

  test("an attachment URL that is not https is not trusted", () => {
    expect(
      kinds({
        sender: { id: "PSID" },
        recipient: { id: "PAGE" },
        message: {
          mid: "m_8",
          attachments: [
            { type: "image", payload: { url: "http://127.0.0.1/x" } },
          ],
        },
      }),
    ).toEqual([]);
  });
});

describe("nameless customers", () => {
  test("get a label from the last four digits of their ID", () => {
    expect(messengerPlaceholderName("29631038849891601")).toBe(
      "Facebook user · 1601",
    );
    expect(isMessengerPlaceholderName("Facebook user · 1601")).toBe(true);
    expect(isMessengerPlaceholderName("Rahim Uddin")).toBe(false);
    expect(isMessengerPlaceholderName(null)).toBe(false);
  });

  test("the label travels as the endpoint's handle, never as its name", () => {
    const events = normalizeMessengerItem(
      {
        sender: { id: "NONAME1601" },
        recipient: { id: "PAGE" },
        message: { mid: "m_x", text: "hi" },
      },
      context,
    );
    const endpoint = events[0];
    if (endpoint?.kind !== "endpoint.upsert") throw new Error("no endpoint");
    expect(endpoint.payload.endpoint.displayName).toBeUndefined();
    expect(endpoint.payload.endpoint.addressDisplay).toBe(
      "Facebook user · 1601",
    );
  });
});
