import {
  parseTelegramThreadTarget,
  telegramBotRequest,
  TelegramLocalFailureError,
  type TelegramOutboundContext,
  type TelegramOutboundTarget,
  type TelegramTransportPorts,
} from "@converra/adapter-telegram";
import {
  getPresignedUrl,
  resolveMediaKeyForCompany,
} from "../../../lib/storage.js";
import {
  ChannelCredentialKeyError,
  readChannelCredential,
} from "../../../services/channel-credential.service.js";
import { getTenantConnection } from "../../../services/tenant.service.js";
import type { TenantDatabase } from "@converra/database";
import type { Kysely } from "kysely";

/**
 * The application half of Telegram outbound sending.
 *
 * The adapter package holds no tenant database or media storage knowledge, so
 * the credential read, the conversation lookup, and media presigning are bound
 * here and injected into the transport by the registry.
 */
export const telegramTransportPorts: TelegramTransportPorts = {
  resolveOutboundContext,
  resolveAttachmentUrl,
};

async function resolveOutboundContext(
  target: TelegramOutboundTarget,
): Promise<TelegramOutboundContext> {
  const tenantDb = await getTenantConnection(target.companyId);
  const [token, conversation] = await Promise.all([
    readBotToken(tenantDb, target),
    tenantDb
      .selectFrom("conversations as conversation")
      .innerJoin(
        "channel_accounts as account",
        "account.id",
        "conversation.channel_account_id",
      )
      .select([
        "conversation.external_thread_id",
        "account.status as account_status",
      ])
      .where("conversation.id", "=", target.conversationId)
      .where("conversation.channel_account_id", "=", target.channelAccountId)
      .where("conversation.archived_at", "is", null)
      .where("account.archived_at", "is", null)
      .executeTakeFirst(),
  ]);
  if (!token) {
    throw new TelegramLocalFailureError("telegram_credential_unavailable");
  }
  if (
    !conversation?.external_thread_id ||
    conversation.account_status !== "connected"
  ) {
    throw new TelegramLocalFailureError("telegram_conversation_unavailable");
  }
  const { chatId, messageThreadId } = parseTelegramThreadTarget(
    conversation.external_thread_id,
  );
  return {
    token,
    chatId,
    messageThreadId,
    externalThreadId: conversation.external_thread_id,
  };
}

/**
 * Show "typing…" on Telegram while the AI writes. There is no "stop": Telegram
 * clears it after 5 seconds or when the reply arrives. Best effort: a failure
 * here must never hold up the reply itself.
 */
export async function setTelegramTyping(
  target: TelegramOutboundTarget,
  isTyping: boolean,
): Promise<void> {
  if (!isTyping) return;
  try {
    const context = await resolveOutboundContext(target);
    await telegramBotRequest(context.token, "sendChatAction", {
      chat_id: context.chatId,
      message_thread_id: context.messageThreadId,
      action: "typing",
    });
  } catch {
    // Typing is cosmetic.
  }
}

/**
 * The bot token, with a missing keyring translated into the adapter's protocol.
 *
 * The adapter classifies by code and knows nothing of this application's error
 * types. Left untranslated, a key the process was started without falls through
 * to "uncertain" - never retried, because Telegram has no idempotency key - so
 * an operator-fixable fault would park the send for ever.
 */
async function readBotToken(
  tenantDb: Kysely<TenantDatabase>,
  target: TelegramOutboundTarget,
): Promise<string | null> {
  try {
    return await readChannelCredential(
      tenantDb,
      target.companyId,
      target.channelAccountId,
      "telegram_bot_token",
    );
  } catch (error) {
    if (error instanceof ChannelCredentialKeyError) {
      throw new TelegramLocalFailureError(
        "telegram_credential_key_unavailable",
      );
    }
    throw error;
  }
}

async function resolveAttachmentUrl(
  companyId: string,
  attachment: Record<string, unknown> | undefined,
): Promise<string> {
  const storageUri =
    attachment && typeof attachment.storageUri === "string"
      ? attachment.storageUri
      : undefined;
  if (!storageUri) {
    throw new TelegramLocalFailureError("telegram_attachment_missing");
  }
  const key = resolveMediaKeyForCompany(storageUri, companyId);
  return getPresignedUrl(key, 10 * 60);
}
