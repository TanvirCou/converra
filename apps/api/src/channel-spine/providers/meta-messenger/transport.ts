import type {
  OutboundMessageIntent,
  ProviderSendResult,
} from "@converra/shared";
import { createLogger } from "../../../lib/logger.js";
import {
  type MessengerOutboundMessage,
  type MetaChannel,
  MetaGraphError,
  sendMessengerMessage,
} from "../../../services/meta-graph.js";
import { messageScope } from "./normalize.js";

const logger = createLogger("MetaSend");

/** Meta only accepts a reply within 24 hours of the customer's last message. */
export const MESSENGER_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Failures known before Meta is asked, so certainly nothing was sent. */
export class MessengerLocalFailure extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "MessengerLocalFailure";
  }
}

export interface MessengerOutboundContext {
  /** Defaults to Messenger. */
  channel?: MetaChannel;
  /** The Page that sends; for Instagram, the Page the account is linked to. */
  pageId: string;
  /** The Instagram account's own ID, which scopes its message IDs. */
  instagramAccountId?: string;
  psid: string;
  pageAccessToken: string;
  /** When the customer last wrote; null when they never have. */
  lastInboundAt: Date | null;
}

export interface MessengerTransportPorts {
  resolveOutboundContext(target: {
    companyId: string;
    channelAccountId: string;
    conversationId: string;
  }): Promise<MessengerOutboundContext>;
  resolveAttachmentUrl(
    companyId: string,
    attachment: Record<string, unknown>,
  ): Promise<string>;
}

const ATTACHMENT_TYPES: Record<string, "image" | "video" | "audio" | "file"> = {
  image: "image",
  video: "video",
  audio: "audio",
  voice: "audio",
  document: "file",
};

export function withinReplyWindow(
  lastInboundAt: Date | null,
  now = Date.now(),
): boolean {
  return (
    lastInboundAt !== null &&
    now - lastInboundAt.getTime() < MESSENGER_REPLY_WINDOW_MS
  );
}

/** Instagram's limit counts UTF-8 bytes, so Bangla fits about 330 letters. */
export const INSTAGRAM_TEXT_MAX_BYTES = 1000;

/**
 * Cut a text into messages Instagram accepts, at a paragraph, sentence or
 * word where there is one, and never inside a character.
 */
export function splitInstagramText(
  text: string,
  maxBytes = INSTAGRAM_TEXT_MAX_BYTES,
): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (Buffer.byteLength(rest, "utf8") > maxBytes) {
    let bytes = 0;
    let end = 0;
    for (const { segment } of GRAPHEMES.segment(rest)) {
      const size = Buffer.byteLength(segment, "utf8");
      if (bytes + size > maxBytes) break;
      bytes += size;
      end += segment.length;
    }
    // One "character" larger than the limit: cut by code point instead.
    if (end === 0) end = String.fromCodePoint(rest.codePointAt(0) ?? 0).length;
    const window = rest.slice(0, end);
    // A break in the first half would leave a needlessly short message.
    const cut = [/\n(?=[^\n]*$)/, /[।.!?](?=\s[^।.!?]*$)/, /\s(?=\S*$)/]
      .map((pattern) => window.search(pattern) + 1)
      .find((index) => index > end / 2);
    parts.push(rest.slice(0, cut ?? end).trim());
    rest = rest.slice(cut ?? end).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const LATER_PART_RETRY_MS = 1_500;

export class MessengerSendTransport {
  constructor(
    private readonly ports: MessengerTransportPorts,
    // Read at call time, not construction: the registry is built at import.
    private readonly fetchImpl?: typeof fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async send(intent: OutboundMessageIntent): Promise<ProviderSendResult> {
    let context: MessengerOutboundContext;
    let messages: MessengerOutboundMessage[];
    try {
      context = await this.ports.resolveOutboundContext(intent);
      if (!withinReplyWindow(context.lastInboundAt, this.now())) {
        throw new MessengerLocalFailure("messenger_outside_24h_window");
      }
      messages = await this.buildMessages(intent, context.channel);
    } catch (error) {
      if (error instanceof MessengerLocalFailure) {
        return { outcome: "permanent_failure", errorCode: error.code };
      }
      throw error;
    }

    const deliver = (message: MessengerOutboundMessage) =>
      sendMessengerMessage(
        {
          pageId: context.pageId,
          pageAccessToken: context.pageAccessToken,
          psid: context.psid,
          message,
          channel: context.channel,
        },
        this.fetchImpl ?? fetch,
      );
    let firstId: string | undefined;
    for (const [index, message] of messages.entries()) {
      try {
        const id = await deliver(message);
        firstId ??= id;
      } catch (error) {
        const failure = classifyMessengerSendFailure(error);
        if (index === 0 || !firstId) return failure;
        // Once the first part is out, the message exists for the customer and
        // cannot be sent again whole. A part Meta certainly did not take gets
        // one more try; otherwise the rest is dropped and logged.
        if (failure.outcome === "transient_failure") {
          await new Promise((resolve) =>
            setTimeout(resolve, LATER_PART_RETRY_MS),
          );
          try {
            await deliver(message);
            continue;
          } catch {
            // Logged below.
          }
        }
        logger.warn(
          {
            companyId: intent.companyId,
            conversationId: intent.conversationId,
            part: index + 1,
            parts: messages.length,
            errorCode: failure.errorCode,
          },
          "Part of a reply could not be sent",
        );
        break;
      }
    }
    return {
      outcome: "confirmed",
      externalMessageId: firstId,
      externalIdentityScope: messageScope(
        context.instagramAccountId ?? context.pageId,
        context.channel,
      ),
    };
  }

  private async buildMessages(
    intent: OutboundMessageIntent,
    channel: MetaChannel = "messenger",
  ): Promise<MessengerOutboundMessage[]> {
    const asTexts = (value: string) =>
      (channel === "instagram" ? splitInstagramText(value) : [value]).map(
        (part) => ({ text: part }),
      );
    const payload = intent.normalizedPayload;
    const type =
      typeof payload.messageType === "string" ? payload.messageType : "text";
    const text =
      typeof payload.textContent === "string" ? payload.textContent.trim() : "";
    if (type === "text") {
      if (!text) throw new MessengerLocalFailure("messenger_empty_message");
      return asTexts(text);
    }
    const attachmentType = ATTACHMENT_TYPES[type];
    if (!attachmentType) {
      throw new MessengerLocalFailure("messenger_message_type_unsupported");
    }
    const first = Array.isArray(payload.attachments)
      ? (payload.attachments[0] as Record<string, unknown> | undefined)
      : undefined;
    if (!first) throw new MessengerLocalFailure("messenger_attachment_missing");
    const url = await this.ports.resolveAttachmentUrl(intent.companyId, first);
    // Neither network has captions; the caption follows as its own message.
    return [
      {
        attachment: {
          type: attachmentType,
          payload:
            channel === "instagram" ? { url } : { url, is_reusable: false },
        },
      },
      ...(text ? asTexts(text) : []),
    ];
  }
}

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);

/**
 * What a failed send means. Messenger has no idempotency key, so anything
 * that may have happened after Meta accepted the message is "uncertain" and
 * never retried automatically - a duplicate reply is worse than a held one.
 */
export function classifyMessengerSendFailure(
  error: unknown,
): Extract<
  ProviderSendResult,
  { outcome: "transient_failure" | "permanent_failure" | "uncertain" }
> {
  if (!(error instanceof MetaGraphError)) {
    return {
      outcome: "uncertain",
      errorCode: "messenger_send_outcome_unknown",
    };
  }
  if (error.code !== undefined && RATE_LIMIT_CODES.has(error.code)) {
    return {
      outcome: "transient_failure",
      errorCode: "messenger_rate_limited",
      retryAfterMs: 60_000,
    };
  }
  // 2018278 is Messenger's answer, 2534022 Instagram's.
  if (
    error.code === 10 &&
    (error.subcode === 2018278 || error.subcode === 2534022)
  ) {
    return {
      outcome: "permanent_failure",
      errorCode: "messenger_outside_24h_window",
    };
  }
  if (error.code === 551) {
    return {
      outcome: "permanent_failure",
      errorCode: "messenger_recipient_unavailable",
    };
  }
  if (error.code === 190) {
    return {
      outcome: "permanent_failure",
      errorCode: "messenger_page_token_invalid",
    };
  }
  if (error.status >= 400 && error.status < 500) {
    return {
      outcome: "permanent_failure",
      errorCode: "messenger_request_rejected",
    };
  }
  return { outcome: "uncertain", errorCode: "messenger_send_outcome_unknown" };
}
