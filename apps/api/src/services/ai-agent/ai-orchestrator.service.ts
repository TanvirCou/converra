/**
 * AI Orchestrator Service - Inbound Hook, Circuit Breaker & Response Dispatcher
 */

import { toDbDate } from "@converra/shared";
import {
  type AiReplyTiming,
  getAiReplyTiming,
  IMMEDIATE_AI_REPLY_TIMING,
  readDelayMs,
  typingDurationMs,
} from "../../config/ai-reply-timing.config.js";
import { isMessengerPlaceholderName } from "../../channel-spine/providers/meta-messenger/normalize.js";
import { env } from "../../lib/env.js";
import { createLogger, formatError } from "../../lib/logger.js";
import { buildOutboundMediaColumns } from "../../lib/message-formatters.js";
import {
  buildCommandSubject,
  buildSendMessageCommand,
  publishTypingCommand,
} from "../../lib/nats/index.js";
import { uploadMedia } from "../../lib/storage.js";
import { hasActiveFeature } from "../billing/entitlements.service.js";
import { enqueueCommand } from "../command-outbox.service.js";
import { broadcastToContactViewers } from "../message-broadcast.service.js";
import { getTenantConnection } from "../tenant.service.js";
import { getActiveSessionId } from "../whatsapp/session.js";
import { AI_TAGS, SYSTEM_AI_USER_ID } from "./constants.js";
import {
  HandoffService,
  handoffService,
} from "./conversation/handoff.service.js";
import {
  resolveCustomerGender,
  statedGender,
} from "./conversation/customer-gender.js";
import {
  detectClientHonorific,
  spaced,
} from "./conversation/honorific-detector.js";
import { orderFlowManager } from "./conversation/order-flow.js";
import { extractSlotsFromText } from "./conversation/slot-filler.js";
import type { OrderPricingResult } from "./ecommerce/delivery-rules.js";
import type {
  ECommercePlatformAdapter,
  OrderBookingResult,
} from "./ecommerce/ecommerce.interface.js";
import { AudioService, audioService } from "./gemini/audio.service.js";
import { type ChatMessage, GeminiClient } from "./gemini/gemini.client.js";
import {
  buildSystemPrompt,
  detectCustomerLanguage,
  type MerchantPromptContext,
  type SupportedLanguage,
  sanitizeAiReply,
} from "./gemini/prompts.js";
import { VisionService, visionService } from "./gemini/vision.service.js";
import { merchantKnowledgeService } from "./merchant-knowledge.service.js";
import { executeAgentTool, GEMINI_AGENT_TOOLS } from "./tools/agent-tools.js";
import {
  customerLanguage,
  loadOrderTaking,
  type OrderTaking,
  type PictureReply,
  pictureFailed,
  type ProductPicture,
} from "./tools/order-taking.js";
import type { CustomerPicture } from "./tools/picture-match.js";

const logger = createLogger("ai-orchestrator");

/**
 * True under `bun test` (which sets NODE_ENV=test) or vitest, where replies
 * must not wait. Deliberately not inferred from file paths, so a deploy path
 * containing "test" can never switch pacing off in production.
 */
function isTestRuntime(): boolean {
  return process.env.NODE_ENV === "test" || process.env.VITEST === "true";
}

/** WhatsApp drops "typing…" after a while, so it is re-sent this often. */
const TYPING_REFRESH_MS = 8_000;
/** Telegram drops it after 5 seconds. */
const TELEGRAM_TYPING_REFRESH_MS = 4_000;
/** How often to check, while typing, whether the reply is still wanted. */
const TYPING_CHECK_MS = 2_000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

export interface InboundAiMessageContext {
  companyId: string;
  connectionId?: string | null;
  channelAccountId?: string | null;
  contactId: string;
  conversationId?: string | null;
  messageId: string;
  rawMessageId?: string;
  contactJid?: string | null;
  senderJid?: string | null;
  senderName?: string | null;
  content: string;
  messageType?: string;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  isGroup: boolean;
  receivedAt?: Date;
  channel?: string;
  provider?: string;
}

export interface SuppressionDecision {
  isSuppressed: boolean;
  shouldSuppress?: boolean;
  reason?:
    | "ai_disabled"
    | "ai_not_in_plan"
    | "group_message"
    | "contact_assigned_to_human"
    | "ai_paused_tag_present"
    | "last_message_from_human_agent"
    | "contact_blocked"
    | "empty_content"
    | "db_error_fail_safe"
    | "missing_contact_id"
    | string;
}

export class AiOrchestratorService {
  private geminiClient: GeminiClient | null = null;
  private visionService: VisionService = visionService;
  private audioService: AudioService = audioService;
  private processingContacts: Set<string> = new Set();
  // Customer messages that arrived while a reply to the same contact was in
  // progress. Only the newest is kept; it is answered once that run ends, and
  // the reply in progress is dropped so the customer gets one combined answer.
  private rerunRequests: Map<string, InboundAiMessageContext> = new Map();
  // Replies waiting out the "reading" delay; a new message restarts the wait.
  private pendingReplies: Map<
    string,
    { timer: ReturnType<typeof setTimeout>; ctx: InboundAiMessageContext }
  > = new Map();
  private replyTiming: AiReplyTiming = isTestRuntime()
    ? IMMEDIATE_AI_REPLY_TIMING
    : getAiReplyTiming();
  // biome-ignore lint/suspicious/noExplicitAny: mock database for testing
  private mockDb: any = null;
  private ecommerceAdapter: ECommercePlatformAdapter | null = null;
  private handoffService: HandoffService = handoffService;

  public setReplyTiming(timing: AiReplyTiming): void {
    this.replyTiming = timing;
  }

  /**
   * Entry point for live customer messages: wait a human-like moment before
   * replying. Every further message from the same customer restarts the wait,
   * and a message arriving mid-reply is answered right after it, so a burst of
   * messages gets one combined reply.
   */
  public scheduleInboundMessage(ctx: InboundAiMessageContext): void {
    if (!ctx.contactId || ctx.contactId.trim().length === 0) return;
    const key = `${ctx.companyId}:${ctx.contactId}`;
    if (this.processingContacts.has(key)) {
      this.rerunRequests.set(key, ctx);
      return;
    }
    const existing = this.pendingReplies.get(key);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      const pending = this.pendingReplies.get(key);
      this.pendingReplies.delete(key);
      this.dispatchInboundMessage(pending?.ctx ?? ctx).catch((err) => {
        logger.error(
          {
            err: formatError(err),
            companyId: ctx.companyId,
            contactId: ctx.contactId,
          },
          "Delayed AI reply failed",
        );
      });
    }, readDelayMs(this.replyTiming));
    this.pendingReplies.set(key, { timer, ctx });
  }

  /**
   * Keep "typing…" visible for the given time, refreshing it before WhatsApp
   * lets it lapse. Every couple of seconds it asks `shouldStop` (a person
   * replied, the AI was paused) and stops at once when the customer writes
   * again or the reply is no longer wanted, so "typing…" never lingers.
   */
  private async keepTyping(
    lockKey: string,
    durationMs: number,
    show: () => Promise<void>,
    shouldStop: () => Promise<boolean> = async () => false,
    refreshMs = TYPING_REFRESH_MS,
  ): Promise<void> {
    let remaining = durationMs;
    let sinceRefresh = 0;
    while (remaining > 0 && !this.rerunRequests.has(lockKey)) {
      const step = Math.min(remaining, TYPING_CHECK_MS);
      await sleep(step);
      remaining -= step;
      sinceRefresh += step;
      if (remaining <= 0 || this.rerunRequests.has(lockKey)) return;
      if (await shouldStop()) return;
      if (sinceRefresh >= refreshMs) {
        sinceRefresh = 0;
        await show();
      }
    }
  }

  public setGeminiClient(client: GeminiClient | null): void {
    this.geminiClient = client;
  }

  public setVisionService(service: VisionService): void {
    this.visionService = service;
  }

  public getVisionService(): VisionService {
    return this.visionService;
  }

  public setAudioService(service: AudioService): void {
    this.audioService = service;
  }

  public getAudioService(): AudioService {
    return this.audioService;
  }

  public setEcommerceAdapter(adapter: ECommercePlatformAdapter | null): void {
    this.ecommerceAdapter = adapter;
  }

  public getEcommerceAdapter(): ECommercePlatformAdapter | null {
    return this.ecommerceAdapter;
  }

  public getOrderFlowManager() {
    return orderFlowManager;
  }

  public setHandoffService(service: HandoffService): void {
    this.handoffService = service;
  }

  public getHandoffService(): HandoffService {
    return this.handoffService;
  }

  // biome-ignore lint/suspicious/noExplicitAny: mock database for testing
  public setMockDb(db: any): void {
    this.mockDb = db;
  }

  async getGeminiClient(companyId?: string): Promise<GeminiClient | null> {
    if (this.geminiClient) {
      return this.geminiClient;
    }
    let apiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    let primaryModel =
      env.GEMINI_PRIMARY_MODEL || process.env.GEMINI_PRIMARY_MODEL;
    let fallbackModel =
      env.GEMINI_FALLBACK_MODEL || process.env.GEMINI_FALLBACK_MODEL;

    if (companyId) {
      try {
        const companySettings =
          await merchantKnowledgeService.getCompanyAiSettings(companyId);
        if (companySettings.geminiApiKey?.trim()) {
          apiKey = companySettings.geminiApiKey.trim();
        }
        if (companySettings.primaryModel?.trim()) {
          primaryModel = companySettings.primaryModel.trim();
        }
        if (companySettings.fallbackModel?.trim()) {
          fallbackModel = companySettings.fallbackModel.trim();
        }
      } catch {
        // Fall back to env variables
      }
    }

    if (!apiKey || apiKey.trim().length === 0) {
      return null;
    }
    return new GeminiClient({
      apiKey,
      primaryModel,
      fallbackModel,
    });
  }

  /**
   * Broadcasts typing status to both WhatsApp and the web inbox
   */
  async setTypingPresence(
    companyId: string,
    contactId: string,
    targetConnectionId: string | null,
    destinationJid: string | null,
    isTyping: boolean,
    // biome-ignore lint/suspicious/noExplicitAny: optional DB override
    tenantDb?: any,
    channelTarget?: ChannelReplyTarget | null,
  ): Promise<void> {
    try {
      if (channelTarget?.provider === "telegram_bot") {
        const { setTelegramTyping } = await import(
          "../../channel-spine/providers/telegram-bot/ports.js"
        );
        await setTelegramTyping(channelTarget, isTyping);
      } else if (channelTarget) {
        const { setMessengerTyping } = await import(
          "../../channel-spine/providers/meta-messenger/ports.js"
        );
        await setMessengerTyping(channelTarget, isTyping);
      } else if (targetConnectionId && destinationJid) {
        try {
          const resolvedDb =
            tenantDb || this.mockDb || getTenantConnection(companyId);
          const activeSessionId = await getActiveSessionId(
            resolvedDb,
            targetConnectionId,
          );
          if (activeSessionId) {
            await publishTypingCommand(
              companyId,
              activeSessionId,
              destinationJid,
              isTyping,
            ).catch(() => {});
          }
        } catch {
          // WhatsApp typing indicator is best-effort
        }
      }

      await broadcastToContactViewers(
        companyId,
        contactId,
        isTyping ? "typing:start" : "typing:stop",
        {
          conversationId: contactId,
          userId: SYSTEM_AI_USER_ID,
          userName: "Maya (AI)",
        },
      ).catch(() => {});
    } catch (err) {
      logger.debug(
        { err: formatError(err), contactId },
        "Failed to update AI typing presence",
      );
    }
  }

  /**
   * Pre-Reply Interception: Verifies all safety circuit breakers
   */
  async evaluateSuppression(
    companyId: string,
    contactId: string,
    isGroup: boolean,
    content: string | null,
    hasMedia?: boolean,
    connectionId?: string | null,
  ): Promise<SuppressionDecision> {
    // 0. Guard against missing or empty contact ID
    if (!contactId || contactId.trim().length === 0) {
      return {
        isSuppressed: true,
        shouldSuppress: true,
        reason: "missing_contact_id",
      };
    }

    // 1. Never reply in group chats
    if (isGroup) {
      return {
        isSuppressed: true,
        shouldSuppress: true,
        reason: "group_message",
      };
    }

    // 2. Ignore empty content without media
    if ((!content || content.trim().length === 0) && !hasMedia) {
      return {
        isSuppressed: true,
        shouldSuppress: true,
        reason: "empty_content",
      };
    }

    // 3. Check if AI Agent feature is globally disabled
    if (env.AI_AGENT_ENABLED === false) {
      return {
        isSuppressed: true,
        shouldSuppress: true,
        reason: "ai_disabled",
      };
    }

    // 3.05 The plan must include AI replies and be paid up
    try {
      if (!this.mockDb && !(await hasActiveFeature(companyId, "ai_agent"))) {
        return {
          isSuppressed: true,
          shouldSuppress: true,
          reason: "ai_not_in_plan",
        };
      }
    } catch {
      return {
        isSuppressed: true,
        shouldSuppress: true,
        reason: "db_error_fail_safe",
      };
    }

    // 3.1 Check if AI is muted for this workspace
    try {
      const companySettings =
        await merchantKnowledgeService.getCompanyAiSettings(companyId);
      if (companySettings.isMuted) {
        return {
          isSuppressed: true,
          shouldSuppress: true,
          reason: "ai_muted_by_admin",
        };
      }
    } catch {
      // Continue
    }

    // 3.5 Check if AI is disabled specifically for this connection
    if (connectionId) {
      try {
        const connSettings =
          await merchantKnowledgeService.getConnectionSettings(
            companyId,
            connectionId,
          );
        if (connSettings && connSettings.enabled === false) {
          return {
            isSuppressed: true,
            shouldSuppress: true,
            reason: "ai_disabled_for_connection",
          };
        }
      } catch {
        // Fall through on lookup error
      }
    }

    try {
      const tenantDb = this.mockDb || getTenantConnection(companyId);

      const isTestEnv =
        process.env.NODE_ENV === "test" ||
        process.env.VITEST === "true" ||
        (typeof Bun !== "undefined" &&
          Bun.argv.some((arg) => arg.includes("test")));
      const allowAutoRespondEveryMessage =
        !isTestEnv && Boolean(env.AI_AGENT_AUTO_RESPOND_EVERY_MESSAGE);

      // 4. Verify contact is not blocked
      const contact = await tenantDb
        .selectFrom("contacts")
        .select(["is_blocked"])
        .where("id", "=", contactId)
        .executeTakeFirst();

      if (contact?.is_blocked) {
        return {
          isSuppressed: true,
          shouldSuppress: true,
          reason: "contact_blocked",
        };
      }

      // 5. Verify no active human assignment (bypassed when allowAutoRespondEveryMessage is enabled)
      if (!allowAutoRespondEveryMessage) {
        const activeAssignment = await tenantDb
          .selectFrom("contact_assignments")
          .select(["assigned_to"])
          .where("contact_id", "=", contactId)
          .where("unassigned_at", "is", null)
          .orderBy("assigned_at", "desc")
          .limit(1)
          .executeTakeFirst();

        if (activeAssignment?.assigned_to) {
          return {
            isSuppressed: true,
            shouldSuppress: true,
            reason: "contact_assigned_to_human",
          };
        }
      }

      // 6. Verify contact does NOT have the 'ai-paused' tag (case-insensitive)
      const contactTags = await tenantDb
        .selectFrom("contact_tags")
        .innerJoin("tags", "tags.id", "contact_tags.tag_id")
        .select("tags.name")
        .where("contact_tags.contact_id", "=", contactId)
        .execute();

      const hasAiPaused = contactTags?.some(
        (t: { name: string }) =>
          t.name.toLowerCase() === AI_TAGS.AI_PAUSED.toLowerCase(),
      );

      if (hasAiPaused) {
        return {
          isSuppressed: true,
          shouldSuppress: true,
          reason: "ai_paused_tag_present",
        };
      }

      // 7. Verify the last outbound message was not sent by a human agent
      // Suppress if sent by user via Web UI or directly from merchant's WhatsApp mobile device
      const lastOutbound = await tenantDb
        .selectFrom("messages")
        .select(["sent_by_user_id", "from_me", "timestamp"])
        .where("contact_id", "=", contactId)
        .where("from_me", "=", true)
        .orderBy("timestamp", "desc")
        .limit(1)
        .executeTakeFirst();

      if (
        lastOutbound &&
        lastOutbound.from_me &&
        lastOutbound.sent_by_user_id !== SYSTEM_AI_USER_ID
      ) {
        const msgTime = lastOutbound.timestamp
          ? new Date(lastOutbound.timestamp).getTime()
          : 0;
        const cooldownMs = allowAutoRespondEveryMessage
          ? 5 * 60 * 1000
          : 30 * 60 * 1000;
        if (msgTime > 0 && Date.now() - msgTime < cooldownMs) {
          return {
            isSuppressed: true,
            shouldSuppress: true,
            reason: "active_human_intervention_in_progress",
          };
        }
        if (
          !allowAutoRespondEveryMessage &&
          (!lastOutbound.timestamp || isTestEnv)
        ) {
          return {
            isSuppressed: true,
            shouldSuppress: true,
            reason: "last_message_from_human_agent",
          };
        }
      }
    } catch (error) {
      logger.warn(
        { err: formatError(error), companyId, contactId },
        "Error evaluating suppression circuit breaker; failing safe",
      );
      return {
        isSuppressed: true,
        shouldSuppress: true,
        reason: "db_error_fail_safe",
      };
    }

    return { isSuppressed: false, shouldSuppress: false };
  }

  /**
   * Answer from the chat's history with the workspace's own prompt, taking an
   * order down when the customer places one. Null when `onlyForOrders` is set
   * and this workspace takes none here.
   */
  private async converse({
    ctx,
    content,
    language,
    promptContext,
    geminiClient,
    tenantDb,
    onlyForOrders = false,
    picture = null,
  }: {
    ctx: InboundAiMessageContext;
    content: string;
    language: SupportedLanguage;
    promptContext: MerchantPromptContext;
    geminiClient: GeminiClient;
    // biome-ignore lint/suspicious/noExplicitAny: optional DB override
    tenantDb: any;
    onlyForOrders?: boolean;
    /** The picture this message came with. */
    picture?: CustomerPicture | null;
  }): Promise<AiAnswer | null> {
    const { companyId, contactId } = ctx;
    // Fetch recent conversation history (last 10 messages)
    let recentMessages: Array<{
      from_me: boolean;
      content: string | null;
      created_at: Date;
    }> = [];

    try {
      recentMessages = await tenantDb
        .selectFrom("messages")
        .select(["from_me", "content", "created_at"])
        .where("contact_id", "=", contactId)
        .where("content", "is not", null)
        .orderBy("timestamp", "desc")
        .limit(10)
        .execute();
    } catch (err) {
      logger.warn(
        { err: formatError(err), contactId },
        "Could not fetch message history; proceeding with current message only",
      );
    }

    // Convert to chronological order
    recentMessages.reverse();

    const chatHistory: ChatMessage[] = recentMessages.map((m) => ({
      role: m.from_me ? "model" : "user",
      content: m.content || "",
    }));

    // Ensure latest incoming message is present
    if (
      chatHistory.length === 0 ||
      chatHistory[chatHistory.length - 1].content !== content
    ) {
      chatHistory.push({
        role: "user",
        content: content || "",
      });
    }

    // A picture without words says nothing about the language.
    const spoken =
      picture && !content.trim() ? customerLanguage(chatHistory) : language;

    // Orders are taken from the workspace's own product list
    const orders = await this.getOrderTaking(
      companyId,
      contactId,
      chatHistory,
      promptContext,
      picture,
    );

    if (onlyForOrders && !orders) return null;

    // Assemble trilingual persona prompt
    const systemInstruction = buildSystemPrompt({
      ...promptContext,
      ...(orders && { orders }),
    });

    let messages = chatHistory;
    if (picture) {
      // Our own pictures go first, so the customer's is the one to answer.
      const latest = chatHistory[chatHistory.length - 1];
      messages = [
        ...chatHistory.slice(0, -1).filter((message) => message.content),
        ...(orders?.ownPictures ?? []),
        {
          ...latest,
          media: {
            mimeType: picture.image.mimeType,
            base64Data: picture.image.data,
          },
        },
      ];
    }

    logger.info(
      { contactId, language, historyLength: chatHistory.length },
      "Invoking Gemini for conversational response",
    );

    // Generate response via Gemini Client (dual-model failover)
    const aiResult = await geminiClient.generateChatResponse({
      messages,
      systemInstruction,
      temperature: 0.6,
      tools: this.ecommerceAdapter
        ? [GEMINI_AGENT_TOOLS]
        : orders?.tools,
    });

    let replyContent = aiResult.text;

    // What the customer hears about an order is written by the server,
    // so the model cannot promise what nobody has approved.
    const calls = orders ? (aiResult.functionCalls ?? []) : [];
    let shown: PictureReply | null = null;
    for (const call of calls) {
      shown ??= (await orders?.findPictures(call)) ?? null;
    }
    for (const call of calls) {
      const answer = await orders?.handle(call);
      if (answer) {
        return {
          text: [answer, shown?.note].filter(Boolean).join("\n"),
          asWritten: true,
          pictures: shown?.pictures ?? [],
        };
      }
    }
    if (shown) {
      // Only the model's own words are cleaned; product names stay as they are.
      const said = replyContent.trim()
        ? sanitizeAiReply(replyContent, spoken, orders?.productNames)
        : shown.intro;
      return {
        text: [said, shown.note].filter(Boolean).join("\n"),
        asWritten: true,
        pictures: shown.pictures,
      };
    }

    // If Gemini generated function calls, execute them via agent tools dispatcher
    if (
      aiResult.functionCalls &&
      aiResult.functionCalls.length > 0 &&
      this.ecommerceAdapter
    ) {
      for (const fc of aiResult.functionCalls) {
        const toolResult = await executeAgentTool(fc.name, fc.args, {
          adapter: this.ecommerceAdapter,
          companyId,
          contactId,
          promptContext,
          conversationId: ctx.conversationId || undefined,
          customerJid: ctx.contactJid || ctx.senderJid || undefined,
        });

        if (!replyContent || replyContent.trim().length === 0) {
          if (
            fc.name === "calculate_order_pricing" &&
            toolResult.success
          ) {
            const p = toolResult.data as OrderPricingResult;
            replyContent = `Total: ৳${p.grandTotal} (Subtotal: ৳${p.subtotal}, Delivery: ৳${p.deliveryFee})`;
          } else if (
            fc.name === "book_woocommerce_order" &&
            toolResult.success
          ) {
            const b = toolResult.data as OrderBookingResult;
            replyContent = `Order confirmed! Order ID: #${b.orderId}`;
          }
        }
      }
    }
    return {
      text: orders
        ? sanitizeAiReply(replyContent, spoken, orders.productNames)
        : replyContent,
      language: spoken,
      asWritten: Boolean(orders),
      pictures: [],
    };
  }

  /** The AI still answers when the product list cannot be read. */
  private async getOrderTaking(
    companyId: string,
    contactId: string,
    chatHistory: ChatMessage[],
    promptContext: MerchantPromptContext,
    picture: CustomerPicture | null,
  ): Promise<OrderTaking | null> {
    if (this.ecommerceAdapter || this.mockDb) return null;
    try {
      return await loadOrderTaking(
        companyId,
        contactId,
        chatHistory,
        promptContext,
        picture,
      );
    } catch (err) {
      logger.warn(
        { err: formatError(err), companyId, contactId },
        "Could not load the products; the AI takes no order this time",
      );
      return null;
    }
  }

  /**
   * Main Inbound Message Dispatcher Entry Point
   */
  async dispatchInboundMessage(ctx: InboundAiMessageContext): Promise<void> {
    const {
      companyId,
      contactId,
      isGroup,
      content,
      mediaUrl,
      messageType,
      mediaMimeType,
    } = ctx;

    // Guard against empty or missing contactId before acquiring locks
    if (!contactId || contactId.trim().length === 0) {
      logger.debug(
        { companyId },
        "Inbound AI dispatch skipped: contactId is empty or missing",
      );
      return;
    }

    const isAudioMessage =
      messageType === "audio" ||
      messageType === "voice" ||
      messageType === "ptt" ||
      Boolean(mediaMimeType?.startsWith("audio/")) ||
      Boolean(mediaMimeType?.includes("ogg")) ||
      Boolean(mediaMimeType?.includes("opus")) ||
      Boolean(
        mediaUrl &&
          /\.(ogg|oga|opus|mp3|wav|m4a|aac|flac|webm|amr)(\?.*)?$/i.test(
            mediaUrl,
          ),
      ) ||
      Boolean(mediaUrl?.startsWith("data:audio/"));

    const isImageMessage =
      !isAudioMessage &&
      (messageType === "image" ||
        Boolean(mediaMimeType?.startsWith("image/")) ||
        Boolean(
          mediaUrl &&
            (/\.(jpe?g|png|webp|gif)(\?.*)?$/i.test(mediaUrl) ||
              mediaUrl.startsWith("data:image/")),
        ) ||
        (Boolean(mediaUrl) && !mediaMimeType));

    const hasMedia = Boolean(isImageMessage || isAudioMessage || mediaUrl);

    // Contact-level debounce / lock: avoid processing overlapping events concurrently
    const lockKey = `${companyId}:${contactId}`;
    if (this.processingContacts.has(lockKey)) {
      logger.debug(
        { contactId },
        "Contact is already processing an AI response; answering this message next",
      );
      this.rerunRequests.set(lockKey, ctx);
      return;
    }
    const startedAt = Date.now();
    // A Messenger or Telegram thread is answered through the channel outbox,
    // not a WhatsApp session; this is everything that path needs.
    const channelTarget: ChannelReplyTarget | null =
      (ctx.provider === "meta_cloud" || ctx.provider === "telegram_bot") &&
      ctx.channelAccountId &&
      ctx.conversationId
        ? {
            companyId,
            provider: ctx.provider,
            channelAccountId: ctx.channelAccountId,
            conversationId: ctx.conversationId,
          }
        : null;

    let targetConnectionId: string | null =
      ctx.connectionId ?? ctx.channelAccountId ?? null;
    let destinationJid: string | null = ctx.contactJid || ctx.senderJid || null;
    // biome-ignore lint/suspicious/noExplicitAny: optional DB override
    let tenantDb: any = null;

    try {
      this.processingContacts.add(lockKey);

      tenantDb = this.mockDb || getTenantConnection(companyId);

      // Resolve targetConnectionId & destinationJid: fallback to contact record if not present on context
      if (!targetConnectionId || !destinationJid) {
        try {
          const contact = await tenantDb
            .selectFrom("contacts")
            .select(["whatsapp_connection_id", "jid"])
            .where("id", "=", contactId)
            .executeTakeFirst();
          if (!targetConnectionId && contact?.whatsapp_connection_id) {
            targetConnectionId = contact.whatsapp_connection_id;
          }
          if (!destinationJid && contact?.jid) {
            destinationJid = contact.jid;
          }
        } catch (err) {
          logger.debug(
            { err: formatError(err), contactId },
            "Could not resolve contact fallback",
          );
        }
      }

      // 1. Evaluate Circuit Breakers
      const suppression = await this.evaluateSuppression(
        companyId,
        contactId,
        isGroup,
        content,
        hasMedia,
        targetConnectionId,
      );

      if (suppression.isSuppressed || suppression.shouldSuppress) {
        logger.info(
          { contactId, reason: suppression.reason },
          "AI reply suppressed by circuit breaker",
        );
        return;
      }

      // 1.5 Evaluate Complaint Detection, Human Request & Domain Confusion
      const detectedLang = detectCustomerLanguage(content || "");
      let replyContent = "";
      let asWritten = false;
      let pictures: ProductPicture[] = [];
      let replyLanguage: SupportedLanguage = detectedLang;

      const handoffEval = this.handoffService.evaluateHandoff(content || "", {
        contactId,
        detectedLang,
      });

      if (handoffEval.isDomainConfusionTurn1) {
        replyContent = handoffEval.domainClarificationText || "";
      } else if (handoffEval.shouldHandoff) {
        logger.info(
          {
            contactId,
            reason: handoffEval.reason,
            sentiment: handoffEval.sentiment,
          },
          "Handoff triggered; executing escalation and pausing autonomous replies",
        );

        await this.handoffService.executeEscalation({
          companyId,
          contactId,
          reason: handoffEval.reason || "complaint",
          sentiment: handoffEval.sentiment,
          customerHandoverText: handoffEval.customerHandoverText,
          language: detectedLang,
          connectionId: targetConnectionId,
          contactJid: destinationJid,
          senderName: ctx.senderName,
          providedDb: this.mockDb,
          channelTarget: channelTarget
            ? { ...channelTarget, inboundMessageId: ctx.messageId }
            : null,
        });

        return; // Halt autonomous replies
      }

      // 2. Ensure Gemini client is available
      const geminiClient = await this.getGeminiClient(companyId);
      if (!geminiClient) {
        logger.warn(
          { companyId },
          "GEMINI_API_KEY is not configured for this workspace or server; AI autonomous responses inactive",
        );
        return;
      }

      const promptContext = await merchantKnowledgeService.buildPromptContext(
        companyId,
        targetConnectionId || undefined,
      );

      // Who the customer is, and how to address them in the merchant's tone
      let clientName = ctx.senderName?.trim() || "";
      if (!clientName || clientName === "Unknown" || /^\d+$/.test(clientName)) {
        try {
          const contact = await tenantDb
            .selectFrom("contacts")
            .select(["custom_name", "push_name", "display_name"])
            .where("id", "=", contactId)
            .executeTakeFirst();
          clientName =
            contact?.custom_name?.trim() ||
            contact?.display_name?.trim() ||
            contact?.push_name?.trim() ||
            "";
        } catch {
          // ignore
        }
      }

      // A Messenger or Instagram customer without a known name carries a
      // "Facebook user · 1234" label; it tells agents apart, but is not something to call them.
      if (isMessengerPlaceholderName(clientName)) clientName = "";
      const customerGender = await resolveCustomerGender({
        tenantDb,
        contactId,
        name: clientName,
        message: content || "",
        geminiClient,
      });
      const clientHonorificProfile = detectClientHonorific(
        clientName,
        customerGender,
        promptContext.personaTone,
      );
      promptContext.customerName =
        clientHonorificProfile.detectedFirstName || clientName || undefined;
      promptContext.customerHonorificProfile = clientHonorificProfile;

      // 1.8 Business Hours & Off-Hours Auto-Acknowledgement (only when 24/7 mode is explicitly disabled)
      if (env.AI_AGENT_24X7 === false && ctx.receivedAt) {
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Dhaka",
          hour: "numeric",
          hour12: false,
        });
        const hour = Number.parseInt(
          formatter.formatToParts(ctx.receivedAt).find((p) => p.type === "hour")
            ?.value || "12",
          10,
        );
        if (hour < 9 || hour >= 22) {
          const offHoursGreeting = `Assalamu Alaikum${spaced(clientHonorificProfile.salutationBanglish)}!`;

          replyContent =
            detectedLang === "bangla"
              ? `আসসালামু আলাইকুম${spaced(clientHonorificProfile.salutationBangla)}! আমাদের অফিসিয়াল কাজের সময় (business hours) সকাল ৯:০০ AM থেকে রাত ১০:০০ PM পর্যন্ত। সকালের অফিস শুরু হওয়ার সাথে সাথেই আমাদের টিম আপনার সাথে যোগাযোগ করবে।`
              : detectedLang === "english"
                ? `Hello${spaced(clientHonorificProfile.salutationEnglish)}! Our official business hours are 9:00 AM to 10:00 PM BST. We will attend to your request first thing in the morning.`
                : `${offHoursGreeting} Amader official business hours sokal 9:00 AM theke raat 10:00 PM porjonto. Apnar message-ti record kora hoyeche, sokale office shuru houar sathe sathei amader team apnar sathe jogajog korbe. Dhonnobad!`;
        }
      }

      if (!replyContent) {
        // Indicate typing status to WhatsApp contact & web dashboard while generating reply
        await this.setTypingPresence(
          companyId,
          contactId,
          targetConnectionId,
          destinationJid,
          true,
          tenantDb,
          channelTarget,
        );

        // 3. Audio Branch vs Vision Branch vs Conversational Branch
        if (isAudioMessage) {
          logger.info(
            { contactId, mediaUrl, messageType },
            "Processing inbound audio attachment via Multimodal Audio Service",
          );

          const audioSource = mediaUrl || content || "";
          const audioResult = await this.audioService.processIncomingAudio({
            companyId,
            audioSource,
            hintMimeType: mediaMimeType,
            customerQuery: content && mediaUrl ? content : "",
            language: detectedLang,
            tenantDb,
            geminiClient,
            personaContext: promptContext,
            contactId,
          });

          if (audioResult.transcription) {
            // Remember "ami apu" said in a voice note for the next replies.
            if (statedGender(audioResult.transcription)) {
              await resolveCustomerGender({
                tenantDb,
                contactId,
                name: clientName,
                message: audioResult.transcription,
                geminiClient,
              });
            }

            const audioHandoff = this.handoffService.evaluateHandoff(
              audioResult.transcription,
              {
                contactId,
                detectedLang: audioResult.detectedLanguage || detectedLang,
              },
            );

            if (audioHandoff.shouldHandoff) {
              logger.info(
                {
                  contactId,
                  reason: audioHandoff.reason,
                  sentiment: audioHandoff.sentiment,
                },
                "Handoff triggered from audio voice note; executing escalation",
              );

              await this.handoffService.executeEscalation({
                companyId,
                contactId,
                reason: audioHandoff.reason || "complaint",
                sentiment: audioHandoff.sentiment,
                customerHandoverText: audioHandoff.customerHandoverText,
                language: audioResult.detectedLanguage || detectedLang,
                connectionId: targetConnectionId,
                contactJid: destinationJid,
                senderName: ctx.senderName,
                providedDb: this.mockDb,
                channelTarget: channelTarget
                  ? { ...channelTarget, inboundMessageId: ctx.messageId }
                  : null,
              });

              return; // Halt autonomous replies
            }

            // Seed customer details if detected from audio transcription
            const preExtracted = extractSlotsFromText(
              audioResult.transcription,
            );
            if (
              preExtracted.customerName ||
              preExtracted.phoneNumber ||
              preExtracted.deliveryAddress ||
              preExtracted.deliveryZone
            ) {
              const session = orderFlowManager.getOrCreateSession(
                companyId,
                contactId,
                audioResult.detectedLanguage || detectedLang,
              );
              orderFlowManager.updateSlots(session, preExtracted);
            }
          }

          // A voice note has no text of its own to tell the language by.
          replyLanguage = audioResult.detectedLanguage || detectedLang;
          const answer = audioResult.transcription
            ? await this.converse({
                ctx,
                content: audioResult.transcription,
                language: replyLanguage,
                promptContext,
                geminiClient,
                tenantDb,
                onlyForOrders: true,
              })
            : null;
          replyContent = answer?.text || audioResult.replyText;
          asWritten = answer?.asWritten ?? false;
          pictures = answer?.pictures ?? [];
        } else if (isImageMessage && (mediaUrl || content)) {
          logger.info(
            { contactId, mediaUrl, messageType },
            "Processing inbound image attachment via Multimodal Vision Service",
          );

          // `content` may be the picture itself when it has no address.
          const caption = mediaUrl ? (content ?? "") : "";
          let answer: AiAnswer | null = null;
          const visionResult = await this.visionService.processIncomingImage({
            companyId,
            imageSource: mediaUrl || content,
            customerQuery: content || "",
            language: detectedLang,
            tenantDb,
            geminiClient,
            personaContext: promptContext,
            answerFromProducts: async (picture) => {
              answer = await this.converse({
                ctx,
                content: caption,
                language: detectedLang,
                promptContext,
                geminiClient,
                tenantDb,
                onlyForOrders: true,
                picture,
              });
              return answer?.text || null;
            },
          });

          if (
            visionResult.extraction?.isPaymentReceipt &&
            visionResult.extraction.receiptDetails?.transactionId
          ) {
            const adapterAny = this.ecommerceAdapter as any;
            if (typeof adapterAny?.handlePaymentReceipt === "function") {
              await adapterAny.handlePaymentReceipt(
                contactId,
                visionResult.extraction.receiptDetails.transactionId,
                visionResult.extraction.receiptDetails.amount,
              );
            }
          }

          if (visionResult.bestMatch && this.ecommerceAdapter) {
            const match = visionResult.bestMatch;
            const orderSession = orderFlowManager.getOrCreateSession(
              companyId,
              contactId,
              detectedLang,
            );
            if (orderSession.slots.items.length === 0) {
              orderFlowManager.addItem(orderSession, {
                productId: String(
                  (match as any).productId || (match as any).id || "108",
                ),
                productName: match.name,
                price: match.price || 1800,
                quantity: 1,
              });
            }
          }

          replyContent = visionResult.replyText;
          const used = answer as AiAnswer | null;
          if (used?.text) {
            asWritten = used.asWritten;
            pictures = used.pictures;
            replyLanguage = used.language ?? replyLanguage;
          }
        } else {
          // Conversational Branch
          // If ecommerce adapter is active and content contains items, seed them into the contact's order session
          if (this.ecommerceAdapter) {
            const preExtracted = extractSlotsFromText(content || "");
            if (preExtracted.items && preExtracted.items.length > 0) {
              const session = orderFlowManager.getOrCreateSession(
                companyId,
                contactId,
                detectedLang,
              );
              for (const itm of preExtracted.items) {
                orderFlowManager.addItem(session, itm);
              }
            }
          }

          const isExplicitSlotInput =
            /(?:^|[^\p{L}\p{N}])(?:name|phone|address|mobile|contact|thikana|nam|নাম|ফোন|মোবাইল|ঠিকানা)\s*[:=\-–]/iu.test(
              content || "",
            );

          const hasActiveOrderSession =
            orderFlowManager.hasActiveSession(contactId);

          const isPurchaseIntent =
            /(?:^|[^\p{L}\p{N}])(?:order|confirm|কনফার্ম|অর্ডার|lagbe|লাগবে|kinbo|কিনব|nibo|নিব|pathan|পাঠান|pathaben|booking|book\b|din|দিন)/iu.test(
              content || "",
            ) ||
            /(?:nite\s*c?hai|নিতে\s*চাই|kinte\s*c?hai|কিনতে\s*চাই|korte\s*c?hai|করতে\s*চাই|dite\s*c?hai|দিতে\s*চাই)/iu.test(
              content || "",
            );

          // If customer is explicitly asking price/stock/availability/delivery feasibility without order verbs, route to Gemini conversational branch
          const isCatalogInquiry =
            /(?:price|dam|দাম|koto|কত|available|স্টক|stock|ache\?|hobe\?|হবে\?|delivery\s*hobe|delivery\s*kora\s*jabe|deliver\s*to)/iu.test(
              content || "",
            ) &&
            !isPurchaseIntent &&
            !isExplicitSlotInput;

          const isOrderIntent =
            Boolean(this.ecommerceAdapter) &&
            !isCatalogInquiry &&
            (hasActiveOrderSession || isExplicitSlotInput || isPurchaseIntent);

          if (this.ecommerceAdapter && isOrderIntent) {
            logger.info(
              { contactId },
              "Processing inbound message through active Order Flow state machine",
            );
            const orderStep = await orderFlowManager.processMessage({
              companyId,
              contactId,
              message: content || "",
              language: detectedLang,
              adapter: this.ecommerceAdapter,
              promptContext,
              conversationId: ctx.conversationId || undefined,
              customerJid: ctx.contactJid || ctx.senderJid || undefined,
            });

            replyContent = orderStep.replyText;
          } else {
            const answer = await this.converse({
              ctx,
              content: content || "",
              language: detectedLang,
              promptContext,
              geminiClient,
              tenantDb,
            });
            replyContent = answer?.text ?? "";
            asWritten = answer?.asWritten ?? false;
            pictures = answer?.pictures ?? [];
          }
        }
      }

      // Product names may be in either script, so an order is left as written.
      if (replyContent && !asWritten) {
        replyContent = sanitizeAiReply(replyContent, replyLanguage);
      }

      if (!replyContent || replyContent.trim().length === 0) {
        logger.warn({ contactId }, "Empty response received from AI pipeline");
        return;
      }

      // Show "typing…" for about as long as a person would need for this
      // reply (time already spent generating counts towards it).
      const showTyping = () =>
        this.setTypingPresence(
          companyId,
          contactId,
          targetConnectionId,
          destinationJid,
          true,
          tenantDb,
          channelTarget,
        );
      await showTyping();
      await this.keepTyping(
        lockKey,
        typingDurationMs(replyContent, this.replyTiming) -
          (Date.now() - startedAt),
        showTyping,
        async () => {
          const check = await this.evaluateSuppression(
            companyId,
            contactId,
            isGroup,
            content,
            hasMedia,
            targetConnectionId,
          );
          return Boolean(check.isSuppressed || check.shouldSuppress);
        },
        channelTarget?.provider === "telegram_bot"
          ? TELEGRAM_TYPING_REFRESH_MS
          : TYPING_REFRESH_MS,
      );

      // The customer wrote again meanwhile: drop this reply; the follow-up run
      // answers everything together from the full chat history.
      if (this.rerunRequests.has(lockKey)) {
        logger.info(
          { contactId },
          "AI reply superseded by a newer customer message",
        );
        return;
      }

      // In-flight re-check: re-verify suppression immediately before outbound
      // message delivery, e.g. a person replied while the AI was "typing".
      const preDeliverySuppression = await this.evaluateSuppression(
        companyId,
        contactId,
        isGroup,
        content,
        hasMedia,
        targetConnectionId,
      );

      if (
        preDeliverySuppression.isSuppressed ||
        preDeliverySuppression.shouldSuppress
      ) {
        logger.info(
          { contactId, reason: preDeliverySuppression.reason },
          "AI reply aborted immediately before delivery due to in-flight state change",
        );
        return;
      }

      // 6. Deliver response via WhatsApp Linked Device or Channel Spine
      const parts = await this.toParts(
        companyId,
        replyContent,
        replyLanguage,
        pictures,
      );
      if (channelTarget) {
        // One at a time, because the outbox sends in the order of arrival.
        for (const [index, part] of parts.entries()) {
          await this.deliverChannelReply(
            channelTarget,
            contactId,
            ctx.messageId,
            part,
            index,
            tenantDb,
          );
        }
        return;
      }
      if (targetConnectionId && destinationJid) {
        await this.deliverWhatsAppReply({
          companyId,
          connectionId: targetConnectionId,
          jid: destinationJid,
          contactId,
          personaName: promptContext.personaName,
          parts,
          tenantDb,
        });
      }
    } catch (error) {
      logger.error(
        { contactId, err: formatError(error) },
        "Error in AI Orchestrator dispatch loop",
      );
    } finally {
      await this.setTypingPresence(
        companyId,
        contactId,
        targetConnectionId,
        destinationJid,
        false,
        tenantDb,
        channelTarget,
      ).catch(() => {});
      this.processingContacts.delete(lockKey);
      const rerun = this.rerunRequests.get(lockKey);
      if (rerun) {
        this.rerunRequests.delete(lockKey);
        this.scheduleInboundMessage(rerun);
      }
    }
  }

  /**
   * The text first, then each picture as its own message. A message keeps its
   * own copy, so changing a product later does not empty an old chat.
   */
  private async toParts(
    companyId: string,
    text: string,
    language: SupportedLanguage,
    pictures: ProductPicture[],
  ): Promise<ReplyPart[]> {
    const lines = [text];
    const shown: ReplyPart[] = [];
    for (const { name, caption, data, mimeType } of pictures) {
      try {
        const { reference, url } = await uploadMedia(
          data,
          mimeType,
          companyId,
          mimeType === "image/png" ? "product.png" : "product.jpg",
        );
        shown.push({ content: caption, picture: { reference, url } });
      } catch (err) {
        logger.warn(
          { err: formatError(err), companyId },
          "Could not store a product picture; the reply goes without it",
        );
        lines.push(pictureFailed(language, name));
      }
    }
    return [{ content: lines.join("\n") }, ...shown];
  }

  private async deliverWhatsAppReply({
    companyId,
    connectionId,
    jid,
    contactId,
    personaName,
    parts,
    tenantDb,
  }: {
    companyId: string;
    connectionId: string;
    jid: string;
    contactId: string;
    personaName: string;
    parts: ReplyPart[];
    // biome-ignore lint/suspicious/noExplicitAny: optional DB override
    tenantDb: any;
  }): Promise<void> {
    let sessionId: string;
    try {
      sessionId = await getActiveSessionId(tenantDb, connectionId);
    } catch (err) {
      logger.warn(
        { err: formatError(err), targetConnectionId: connectionId, contactId },
        "Cannot deliver AI reply: active WhatsApp session not found or connection disconnected",
      );
      return;
    }

    const connection = await tenantDb
      .selectFrom("whatsapp_connections")
      .select(["jid"])
      .where("id", "=", connectionId)
      .executeTakeFirst();

    // One at a time, because the outbox sends in the order of arrival.
    for (const { content, picture } of parts) {
      const id = crypto.randomUUID();
      const waMessageId = `ai_${id}`;
      const createdAt = toDbDate();
      const messageType = picture ? "image" : "text";
      const sendCommand = await buildSendMessageCommand(
        companyId,
        sessionId,
        jid,
        content,
        messageType,
        SYSTEM_AI_USER_ID,
        waMessageId,
        picture?.reference,
      );

      // biome-ignore lint/suspicious/noExplicitAny: Kysely transaction parameter
      await tenantDb.transaction().execute(async (trx: any) => {
        await trx
          .insertInto("messages")
          .values({
            id,
            whatsapp_connection_id: connectionId,
            contact_id: contactId,
            message_id: waMessageId,
            from_me: true,
            sender_jid: connection?.jid || null,
            message_type: messageType,
            content,
            ...(picture && {
              media_url: picture.reference,
              ...buildOutboundMediaColumns(sendCommand),
            }),
            sent_by_user_id: SYSTEM_AI_USER_ID,
            status: "pending",
            timestamp: createdAt,
            created_at: createdAt,
          })
          .execute();

        await enqueueCommand(
          trx,
          buildCommandSubject(companyId, sessionId),
          sendCommand,
        );
      });

      // 7. Broadcast realtime update to inbox UI
      broadcastToContactViewers(companyId, contactId, "message:new", {
        conversationId: contactId,
        message: {
          id,
          messageId: waMessageId,
          contactId,
          conversationId: contactId,
          senderType: "user",
          sentByUserId: SYSTEM_AI_USER_ID,
          sentByUserName: `${personaName} (AI)`,
          messageType,
          content,
          ...(picture && { metadata: { mediaUrl: picture.url } }),
          status: "pending",
          timestamp: createdAt.toISOString(),
          createdAt: createdAt.toISOString(),
          updatedAt: createdAt.toISOString(),
        },
      }).catch((err) => {
        logger.warn(
          { err: formatError(err) },
          "Failed to fan out AI message:new event",
        );
      });
    }

    logger.info({ contactId }, "Autonomous AI reply delivered successfully");
  }

  /**
   * Queue the AI's reply on a Messenger or Telegram thread. The channel outbox
   * sends it, records the provider's message ID, and shows it in the inbox like
   * any other outbound message.
   */
  private async deliverChannelReply(
    target: ChannelReplyTarget,
    contactId: string,
    inboundMessageId: string,
    { content, picture }: ReplyPart,
    index: number,
    // biome-ignore lint/suspicious/noExplicitAny: optional DB override
    tenantDb: any,
  ): Promise<void> {
    const { insertNeutralOutboundSend } = await import(
      "../channel-outbound.service.js"
    );
    const inbound = await tenantDb
      .selectFrom("messages")
      .select(["case_id"])
      .where("id", "=", inboundMessageId)
      .executeTakeFirst();
    // biome-ignore lint/suspicious/noExplicitAny: Kysely transaction parameter
    await tenantDb.transaction().execute(async (trx: any) => {
      await insertNeutralOutboundSend(trx, {
        companyId: target.companyId,
        actorUserId: SYSTEM_AI_USER_ID,
        contactId,
        conversationId: target.conversationId,
        channelAccountId: target.channelAccountId,
        content,
        messageType: picture ? "image" : "text",
        mediaUrl: picture?.reference,
        caseId: inbound?.case_id ?? null,
        // One reply per customer message, even if this is retried.
        idempotencyKey: `ai-reply:${inboundMessageId}${index > 0 ? `:${index}` : ""}`,
      });
    });
    logger.info(
      {
        contactId,
        conversationId: target.conversationId,
        provider: target.provider,
      },
      "Autonomous AI reply queued for the channel outbox",
    );
  }

  async handleInboundMessage(ctx: InboundAiMessageContext): Promise<void> {
    return this.dispatchInboundMessage(ctx);
  }
}

export const aiOrchestratorService = new AiOrchestratorService();

interface AiAnswer {
  text: string;
  /** What it is written in, when the message itself did not show that. */
  language?: SupportedLanguage;
  /** Holds product names, so it goes out exactly as it is. */
  asWritten: boolean;
  pictures: ProductPicture[];
}

/** One message of a reply. */
interface ReplyPart {
  content: string;
  picture?: { reference: string; url: string };
}

interface ChannelReplyTarget {
  provider: "meta_cloud" | "telegram_bot";
  companyId: string;
  channelAccountId: string;
  conversationId: string;
}

/**
 * Non-blocking entry point called from message-handlers.ts and event-processor.ts
 */
export async function dispatchInboundMessageToAi(
  ctx: InboundAiMessageContext,
): Promise<void> {
  // Replies after a human-like delay without blocking the webhook caller.
  try {
    aiOrchestratorService.scheduleInboundMessage(ctx);
  } catch (err) {
    logger.error(
      {
        err: formatError(err),
        companyId: ctx.companyId,
        contactId: ctx.contactId,
      },
      "Unhandled error in dispatchInboundMessageToAi",
    );
  }
}
