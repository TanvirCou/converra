/**
 * Turns Messenger Platform webhook payloads into channel-spine events, for
 * Messenger and for Instagram: Meta delivers both in the same shape.
 *
 * Pure: no database, no network. The ingress route verifies the signature,
 * finds the channel account for each Page, and hands each `messaging` item
 * here along with what it already knows (the Page, the customer's name).
 *
 * Identity:
 *  - A customer is a page-scoped ID (PSID): the same person has a different
 *    ID on every Page, so endpoints are scoped to the Page.
 *  - A conversation is one Page talking to one PSID.
 *  - Message IDs (`mid`) are unique per Page.
 *
 * For Instagram, read "Instagram professional account" for "Page" and
 * "Instagram-scoped ID" (IGSID) for "PSID". The two networks use separate
 * scopes, so an ID from one can never be taken for the other's.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  assertNormalizedChannelEvent,
  type ExternalConversationReference,
  type ExternalEndpointReference,
  type NormalizedAttachment,
  type NormalizedChannelEvent,
} from "@converra/shared";
import type { MetaChannel } from "../../../services/meta-graph.js";

export interface MessengerWebhookBody {
  object?: string;
  entry?: MessengerEntry[];
}

export interface MessengerEntry {
  id?: string;
  time?: number;
  messaging?: MessengerMessaging[];
}

interface MessengerAttachment {
  type?: string;
  payload?: { url?: string; sticker_id?: number; title?: string } | null;
}

export interface MessengerMessaging {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    app_id?: number | string;
    attachments?: MessengerAttachment[];
    reply_to?: { mid?: string; story?: { id?: string; url?: string } };
    sticker_id?: number;
    is_deleted?: boolean;
    /** Instagram: a kind of message Meta does not hand to apps. */
    is_unsupported?: boolean;
  };
  postback?: { mid?: string; title?: string; payload?: string };
  reaction?: {
    mid?: string;
    action?: "react" | "unreact";
    emoji?: string;
    reaction?: string;
  };
  delivery?: { mids?: string[]; watermark?: number };
  read?: { watermark?: number };
}

export interface MessengerNormalizationContext {
  companyId: string;
  channelAccountId: string;
  /** Defaults to Messenger. */
  channel?: MetaChannel;
  /** The Page's ID; for Instagram, the professional account's ID. */
  pageId: string;
  receivedAt: string;
  /** The workspace's own Meta app. Echoes of its sends are recorded at send time. */
  ownAppId?: string;
  /** Customer names already known or just looked up, by PSID. */
  names?: ReadonlyMap<string, string>;
}

/** True when `signatureHeader` is Meta's HMAC-SHA256 of the raw body. */
export function verifyMetaSignature(
  rawBody: Uint8Array,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const presented = Buffer.from(signatureHeader.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return (
    presented.length === expected.length && timingSafeEqual(presented, expected)
  );
}

const IDENTITY = {
  messenger: {
    customer: "facebook-psid",
    message: "messenger-page",
    placeholder: "Facebook user · ",
  },
  instagram: {
    customer: "instagram-igsid",
    message: "instagram-account",
    placeholder: "Instagram user · ",
  },
} as const satisfies Record<MetaChannel, Record<string, string>>;

export function psidScope(
  pageId: string,
  channel: MetaChannel = "messenger",
): string {
  return `${IDENTITY[channel].customer}:${pageId}`;
}

export function messageScope(
  pageId: string,
  channel: MetaChannel = "messenger",
): string {
  return `${IDENTITY[channel].message}:${pageId}`;
}

export function conversationFor(
  pageId: string,
  psid: string,
  channel: MetaChannel = "messenger",
): ExternalConversationReference {
  const thread = `${pageId}:${psid}`;
  return {
    externalThreadId: thread,
    clientThreadKey: `${channel}:${thread}`,
    kind: "direct",
  };
}

/**
 * What to call a customer whose name Meta will not give (the app lacks
 * Advanced Access to user profiles, or the account hides it): the last four
 * digits of their page-scoped ID, so two such customers can be told apart.
 * It is a label, not a name: a real name replaces it as soon as one arrives,
 * and the AI never addresses anyone by it.
 */
export function messengerPlaceholderName(
  psid: string,
  channel: MetaChannel = "messenger",
): string {
  return `${IDENTITY[channel].placeholder}${psid.slice(-4)}`;
}

/** True for either network's label. */
export function isMessengerPlaceholderName(
  value: string | null | undefined,
): boolean {
  return Object.values(IDENTITY).some(({ placeholder }) =>
    value?.startsWith(placeholder),
  );
}

function customer(
  pageId: string,
  psid: string,
  name: string | undefined,
  channel: MetaChannel,
): ExternalEndpointReference {
  return {
    externalId: psid,
    identityScope: psidScope(pageId, channel),
    endpointKind: "person",
    // The contact takes its name from here when it is created, falling back
    // to this handle; that is how a nameless customer gets the label.
    addressDisplay: messengerPlaceholderName(psid, channel),
    ...(name ? { displayName: name } : {}),
  };
}

/** The customer in this item: the sender, or the recipient of an echo. */
export function customerPsid(
  item: MessengerMessaging,
  pageId: string,
): string | null {
  const sender = item.sender?.id;
  const recipient = item.recipient?.id;
  if (sender && sender !== pageId) return sender;
  if (recipient && recipient !== pageId) return recipient;
  return null;
}

const ATTACHMENT_KINDS: Record<string, string> = {
  image: "image",
  video: "video",
  audio: "audio",
  file: "document",
};

function normalizeAttachments(
  attachments: MessengerAttachment[] | undefined,
  stickerId: number | undefined,
): { type: string; attachments: NormalizedAttachment[] } | null {
  const usable = (attachments ?? []).filter(
    (item) =>
      item.type &&
      ATTACHMENT_KINDS[item.type] &&
      typeof item.payload?.url === "string" &&
      item.payload.url.startsWith("https://"),
  );
  if (usable.length === 0) return null;
  const isSticker =
    stickerId !== undefined ||
    usable.some((item) => item.payload?.sticker_id !== undefined);
  const firstKind = ATTACHMENT_KINDS[usable[0]?.type ?? ""] ?? "document";
  return {
    type: isSticker ? "sticker" : firstKind,
    attachments: usable.map((item, ordinal) => ({
      ordinal,
      kind: isSticker
        ? "sticker"
        : (ATTACHMENT_KINDS[item.type ?? ""] ?? "document"),
      // The CDN URL is the only handle Messenger gives; the fetch worker
      // downloads it into our own storage before it expires.
      providerAttachmentId: item.payload?.url as string,
      status: "pending" as const,
    })),
  };
}

/**
 * What Instagram customers send besides files. The links are to Meta's CDN
 * and may be a photo or a video, so they are shown rather than downloaded.
 */
const INSTAGRAM_SHARES: Record<string, string> = {
  story_mention: "[Mentioned you in their story]",
  share: "[Shared a post]",
  ig_post: "[Shared a post]",
  reel: "[Shared a reel]",
  ig_reel: "[Shared a reel]",
  ephemeral: "[Disappearing photo or video: open Instagram to see it]",
  like_heart: "❤️",
};

/** The message's words, with the Instagram context a reader would miss. */
function instagramText(
  message: NonNullable<MessengerMessaging["message"]>,
): string | undefined {
  if (message.is_unsupported) {
    return "[Message type not supported: open Instagram to see it]";
  }
  if (message.reply_to?.story) {
    return ["[Replied to your story]", message.text].filter(Boolean).join(" ");
  }
  return message.text;
}

function nonAttachmentText(
  attachments: MessengerAttachment[] | undefined,
  channel: MetaChannel,
): string | undefined {
  const item = attachments?.find(
    (candidate) => candidate.type && !ATTACHMENT_KINDS[candidate.type],
  );
  if (!item) return undefined;
  const shared =
    channel === "instagram" && item.type
      ? INSTAGRAM_SHARES[item.type]
      : undefined;
  if (shared) {
    return item.payload?.url ? `${shared}\n${item.payload.url}` : shared;
  }
  if (item.type === "location") return "📍 Location";
  if (item.type === "fallback" && item.payload?.url) {
    return item.payload.title
      ? `${item.payload.title}\n${item.payload.url}`
      : item.payload.url;
  }
  return `[${item.type}]`;
}

/**
 * Events for one `messaging` item. Returns an empty list for items that carry
 * nothing for the inbox (read watermarks, opt-ins, echoes of our own sends).
 */
export function normalizeMessengerItem(
  item: MessengerMessaging,
  context: MessengerNormalizationContext,
): NormalizedChannelEvent[] {
  const channel = context.channel ?? "messenger";
  const psid = customerPsid(item, context.pageId);
  if (!psid) return [];
  const occurredAt = new Date(
    typeof item.timestamp === "number"
      ? item.timestamp
      : Date.parse(context.receivedAt),
  ).toISOString();
  const conversation = conversationFor(context.pageId, psid, channel);
  const person = customer(
    context.pageId,
    psid,
    context.names?.get(psid),
    channel,
  );
  const identityScope = messageScope(context.pageId, channel);
  const base = {
    contractVersion: 1 as const,
    companyId: context.companyId,
    channelAccountId: context.channelAccountId,
    channel,
    provider: "meta_cloud" as const,
    providerOccurredAt: occurredAt,
    receivedAt: context.receivedAt,
  };
  const reference = (key: string): NormalizedChannelEvent[] => [
    {
      ...base,
      eventId: `${channel}:${key}:endpoint.upsert`,
      kind: "endpoint.upsert",
      payload: { endpoint: person, verificationState: "provider_verified" },
    },
    {
      ...base,
      eventId: `${channel}:${key}:conversation.upsert`,
      kind: "conversation.upsert",
      payload: { conversation },
    },
  ];
  const events: NormalizedChannelEvent[] = [];

  if (item.message?.mid) {
    const message = item.message;
    const mid: string = item.message.mid;
    const isEcho = message.is_echo === true;
    // Our own sends are stored when we send them; their echo would only race
    // that write. Echoes from elsewhere (the Page inbox in Meta Business
    // Suite, the Facebook app) are a teammate replying, and do belong here.
    if (
      isEcho &&
      context.ownAppId &&
      message.app_id !== undefined &&
      String(message.app_id) === context.ownAppId
    ) {
      return [];
    }
    if (channel === "instagram" && message.is_deleted) {
      // The customer unsent it on Instagram, so it goes here as well.
      const deletion: NormalizedChannelEvent = {
        ...base,
        eventId: `instagram:${mid}:message.delete`,
        kind: "message.delete",
        payload: {
          conversation,
          externalMessageId: mid,
          externalIdentityScope: identityScope,
        },
      };
      assertNormalizedChannelEvent(deletion);
      return [deletion];
    }
    const media = normalizeAttachments(message.attachments, message.sticker_id);
    const text =
      (channel === "instagram" ? instagramText(message) : message.text) ??
      nonAttachmentText(message.attachments, channel);
    if (!media && !text) return [];
    events.push(...reference(mid), {
      ...base,
      eventId: `${channel}:${mid}:message.upsert`,
      kind: "message.upsert",
      payload: {
        conversation,
        externalMessageId: mid,
        externalIdentityScope: identityScope,
        direction: isEcho ? "outbound" : "inbound",
        ...(isEcho ? {} : { sender: person }),
        normalizedType: media?.type ?? "text",
        ...(text ? { textContent: text } : {}),
        ...(message.reply_to?.mid
          ? { replyToExternalMessageId: message.reply_to.mid }
          : {}),
        ...(media ? { attachments: media.attachments } : {}),
        ...(isEcho ? { providerMetadata: { echo: true } } : {}),
      },
    });
  } else if (item.postback) {
    // A tapped button reads, in the inbox, as the customer saying its label.
    const id =
      item.postback.mid ?? `postback:${psid}:${item.timestamp ?? occurredAt}`;
    const label = item.postback.title || item.postback.payload;
    if (!label) return [];
    events.push(...reference(id), {
      ...base,
      eventId: `${channel}:${id}:message.upsert`,
      kind: "message.upsert",
      payload: {
        conversation,
        externalMessageId: id,
        externalIdentityScope: identityScope,
        direction: "inbound",
        sender: person,
        normalizedType: "text",
        textContent: label,
        providerMetadata: { postbackPayload: item.postback.payload ?? null },
      },
    });
  } else if (item.reaction?.mid) {
    const reaction = item.reaction;
    const reactionMid: string = item.reaction.mid;
    const emoji = reaction.emoji ?? "";
    const kind =
      reaction.action === "unreact" ? "reaction.delete" : "reaction.upsert";
    if (kind === "reaction.upsert" && !emoji) return [];
    events.push(
      ...reference(`${reactionMid}:${psid}:${item.timestamp ?? ""}`).slice(
        0,
        1,
      ),
      {
        ...base,
        eventId: `${channel}:${reactionMid}:${psid}:${kind}:${item.timestamp ?? ""}`,
        kind,
        payload: {
          conversation,
          messageExternalId: reactionMid,
          messageIdentityScope: identityScope,
          // Messenger allows one reaction per person per message.
          externalReactionId: `${psid}:${reactionMid}`,
          externalEventScope: `${channel}-reaction`,
          reactor: person,
          emoji: emoji || "❤",
        },
      },
    );
  } else if (item.delivery?.mids?.length) {
    for (const mid of item.delivery.mids) {
      events.push({
        ...base,
        eventId: `${channel}:${mid}:delivery.update:delivered`,
        kind: "delivery.update",
        payload: {
          messageExternalId: mid,
          messageIdentityScope: identityScope,
          recipient: person,
          externalEventId: `${mid}:delivered`,
          externalEventScope: `${channel}-delivery`,
          status: "delivered",
        },
      });
    }
  }

  for (const event of events) assertNormalizedChannelEvent(event);
  return events;
}
