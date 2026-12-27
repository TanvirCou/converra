import type {
  CapabilityContext,
  ChannelActionIntent,
  ChannelAdapter,
  OutboundMessageIntent,
  ProviderActionResult,
  ProviderIngress,
  ProviderSendResult,
  ResolvedCapabilities,
} from "@converra/shared";
import type { MetaChannel } from "../../../services/meta-graph.js";
import { type MessengerSendTransport, withinReplyWindow } from "./transport.js";

export interface MetaMessengerAdapterDependencies {
  transport?: MessengerSendTransport;
  /** When the customer in a conversation last wrote; for the 24-hour rule. */
  lastInboundAt?: (context: {
    companyId: string;
    conversationId: string;
  }) => Promise<Date | null>;
}

/**
 * Messenger through a Facebook Page and the workspace's own Meta app, and
 * Instagram through the Page an account is linked to: the same API, with
 * Instagram's own limits.
 *
 * Inbound events do not pass through `verifyAndNormalizeIngress`: one Meta
 * webhook carries every Page of the app, so the ingress route has a Meta
 * branch that verifies the app signature and routes each entry to its Page's
 * account.
 */
export class MetaMessengerAdapter implements ChannelAdapter {
  readonly provider = "meta_cloud" as const;

  constructor(
    private readonly dependencies: MetaMessengerAdapterDependencies = {},
    readonly channel: MetaChannel = "messenger",
  ) {}

  async verifyAndNormalizeIngress(_input: ProviderIngress): Promise<never> {
    throw new Error("Messenger webhooks are handled by the Meta ingress route");
  }

  async resolveCapabilities(
    context: CapabilityContext,
  ): Promise<ResolvedCapabilities> {
    const capabilities =
      this.channel === "instagram"
        ? instagramCapabilities
        : messengerCapabilities;
    // Asked about one conversation, answer for it: past 24 hours since the
    // customer's last message, Meta refuses every reply.
    if (context.conversationId && this.dependencies.lastInboundAt) {
      const last = await this.dependencies.lastInboundAt({
        companyId: context.companyId,
        conversationId: context.conversationId,
      });
      if (!withinReplyWindow(last, Date.parse(context.now) || Date.now())) {
        return capabilities({ replyWindowClosed: true });
      }
    }
    return capabilities();
  }

  async send(intent: OutboundMessageIntent): Promise<ProviderSendResult> {
    if (!this.dependencies.transport) {
      return { outcome: "permanent_failure", errorCode: "adapter_not_wired" };
    }
    return this.dependencies.transport.send(intent);
  }

  async perform(_action: ChannelActionIntent): Promise<ProviderActionResult> {
    return {
      outcome: "unsupported",
      errorCode: `${this.channel}_action_unsupported`,
    };
  }
}

export const MESSENGER_WINDOW_CLOSED = {
  code: "messenger_outside_24h_window",
  message:
    "More than 24 hours have passed since this customer's last message. Messenger only allows replies within 24 hours; the customer has to write again first.",
};

const ATTACHMENT = { maxCount: 1, maxBytes: 25 * 1024 * 1024 };

export function messengerCapabilities(
  options: { replyWindowClosed?: boolean } = {},
): ResolvedCapabilities {
  const open = !options.replyWindowClosed;
  const closed = open
    ? {}
    : { unavailableReasonCode: MESSENGER_WINDOW_CLOSED.code };
  return {
    typing: true,
    readReceipts: false,
    reactions: false,
    messageEditing: false,
    messageDeletion: false,
    templates: false,
    groups: false,
    multipleRecipients: false,
    outboundInitiation: false,
    scheduledMessages: false,
    messageTypes: [
      { type: "text", enabled: open, maxTextLength: 2000, ...closed },
      {
        type: "image",
        enabled: open,
        caption: { enabled: true, maxLength: 2000 },
        attachment: ATTACHMENT,
        ...closed,
      },
      {
        type: "video",
        enabled: open,
        caption: { enabled: true, maxLength: 2000 },
        attachment: ATTACHMENT,
        ...closed,
      },
      { type: "audio", enabled: open, attachment: ATTACHMENT, ...closed },
      {
        type: "document",
        enabled: open,
        caption: { enabled: true, maxLength: 2000 },
        attachment: ATTACHMENT,
        ...closed,
      },
    ],
    actions: {
      reply: false,
      quote: false,
      forward: false,
      retry: true,
      starLocally: true,
      deleteLocally: true,
      deleteForEveryone: false,
      groupMentions: false,
      remoteHistory: false,
    },
    attachment: { enabled: open, ...ATTACHMENT },
    constraints: {
      webhookAuthentication: "x_hub_signature_256",
      replyWindowHours: 24,
      ...(open ? {} : { unavailableMessage: MESSENGER_WINDOW_CLOSED.message }),
    },
    unavailableReasons: {
      reactions: {
        code: "messenger_reactions_unsupported",
        message: "Pages cannot react to messages through the Send API",
      },
      outboundInitiation: {
        code: "messenger_customer_must_start",
        message: "A Page can only message people who messaged it first",
      },
    },
    version: "meta-messenger:v1",
  };
}

const MB = 1024 * 1024;
const INSTAGRAM_IMAGE = { maxCount: 1, maxBytes: 8 * MB };

/** File types Instagram takes, by kind of message. */
const INSTAGRAM_FILE_EXTENSIONS: Record<string, string[]> = {
  image: ["png", "jpg", "jpeg", "gif"],
  video: ["mp4", "ogg", "avi", "mov", "webm"],
  audio: ["aac", "m4a", "wav", "mp4"],
  document: ["pdf"],
};

/** Messenger's abilities with Instagram's limits and wording. */
export function instagramCapabilities(
  options: { replyWindowClosed?: boolean } = {},
): ResolvedCapabilities {
  const base = messengerCapabilities(options);
  return {
    ...base,
    // Text over Instagram's 1000 bytes is sent as several messages.
    messageTypes: base.messageTypes.map((descriptor) =>
      descriptor.type === "image"
        ? { ...descriptor, attachment: INSTAGRAM_IMAGE }
        : descriptor,
    ),
    constraints: {
      ...base.constraints,
      acceptedFileExtensions: INSTAGRAM_FILE_EXTENSIONS,
      ...(options.replyWindowClosed
        ? {
            unavailableMessage:
              "More than 24 hours have passed since this customer's last message. Instagram only allows replies within 24 hours; the customer has to write again first.",
          }
        : {}),
    },
    unavailableReasons: {
      reactions: {
        code: "instagram_reactions_unsupported",
        message: "Reacting to Instagram messages is not supported here",
      },
      outboundInitiation: {
        code: "instagram_customer_must_start",
        message:
          "An Instagram account can only message people who messaged it first",
      },
    },
    version: "meta-instagram:v1",
  };
}
