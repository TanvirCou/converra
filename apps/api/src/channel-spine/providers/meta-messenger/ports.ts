import type { TenantDatabase } from "@converra/database";
import type { Kysely } from "kysely";
import {
  getPresignedUrl,
  resolveMediaKeyForCompany,
} from "../../../lib/storage.js";
import { ChannelCredentialKeyError } from "../../../services/channel-credential.service.js";
import { sendMessengerSenderAction } from "../../../services/meta-graph.js";
import {
  graphPageId,
  INSTAGRAM_CHANNEL,
  readPageToken,
} from "../../../services/meta-pages.service.js";
import { getTenantConnection } from "../../../services/tenant.service.js";
import {
  MessengerLocalFailure,
  type MessengerOutboundContext,
  type MessengerTransportPorts,
  withinReplyWindow,
} from "./transport.js";

/** When the customer in this conversation last wrote, or null. */
export async function lastInboundAt(
  tenantDb: Kysely<TenantDatabase>,
  conversationId: string,
): Promise<Date | null> {
  const row = await tenantDb
    .selectFrom("messages")
    .select((eb) => eb.fn.max("timestamp").as("last"))
    .where("conversation_id", "=", conversationId)
    .where("direction", "=", "inbound")
    .executeTakeFirst();
  return row?.last ? new Date(row.last) : null;
}

/**
 * Where a Messenger or Instagram conversation's replies go: its Page, the customer's
 * page-scoped ID, and the Page token. Bound here so the transport holds no
 * database or credential knowledge.
 */
export async function resolveMessengerOutboundContext(target: {
  companyId: string;
  channelAccountId: string;
  conversationId: string;
}): Promise<MessengerOutboundContext> {
  const tenantDb = await getTenantConnection(target.companyId);
  const conversation = await tenantDb
    .selectFrom("conversations as conversation")
    .innerJoin(
      "channel_accounts as account",
      "account.id",
      "conversation.channel_account_id",
    )
    .select([
      "conversation.external_thread_id",
      "account.channel",
      "account.external_account_id",
      "account.provider_metadata",
      "account.status as account_status",
    ])
    .where("conversation.id", "=", target.conversationId)
    .where("conversation.channel_account_id", "=", target.channelAccountId)
    .where("conversation.archived_at", "is", null)
    .where("account.archived_at", "is", null)
    .executeTakeFirst();
  if (!conversation || conversation.account_status !== "connected") {
    throw new MessengerLocalFailure("messenger_conversation_unavailable");
  }
  const accountId = conversation.external_account_id;
  const pageId = graphPageId(conversation);
  const [threadAccount, psid] = (conversation.external_thread_id ?? "").split(
    ":",
  );
  if (!accountId || !pageId || threadAccount !== accountId || !psid) {
    throw new MessengerLocalFailure("messenger_conversation_invalid");
  }
  let pageAccessToken: string | null;
  try {
    pageAccessToken = await readPageToken(
      tenantDb,
      target.companyId,
      target.channelAccountId,
    );
  } catch (error) {
    if (error instanceof ChannelCredentialKeyError) {
      throw new MessengerLocalFailure("messenger_credential_key_unavailable");
    }
    throw error;
  }
  if (!pageAccessToken) {
    throw new MessengerLocalFailure("messenger_credential_unavailable");
  }
  return {
    ...(conversation.channel === INSTAGRAM_CHANNEL
      ? { channel: INSTAGRAM_CHANNEL, instagramAccountId: accountId }
      : {}),
    pageId,
    psid,
    pageAccessToken,
    lastInboundAt: await lastInboundAt(tenantDb, target.conversationId),
  };
}

async function resolveAttachmentUrl(
  companyId: string,
  attachment: Record<string, unknown>,
): Promise<string> {
  const storageUri =
    typeof attachment.storageUri === "string" ? attachment.storageUri : null;
  if (!storageUri) {
    throw new MessengerLocalFailure("messenger_attachment_missing");
  }
  // Meta fetches the file itself, so the link must outlive its queue.
  return getPresignedUrl(
    resolveMediaKeyForCompany(storageUri, companyId),
    60 * 60,
  );
}

export const messengerTransportPorts: MessengerTransportPorts = {
  resolveOutboundContext: resolveMessengerOutboundContext,
  resolveAttachmentUrl,
};

/**
 * Show or hide "typing…" on Messenger or Instagram while the AI writes. Best effort: a
 * failure here must never hold up the reply itself.
 */
export async function setMessengerTyping(
  target: {
    companyId: string;
    channelAccountId: string;
    conversationId: string;
  },
  isTyping: boolean,
): Promise<void> {
  try {
    const context = await resolveMessengerOutboundContext(target);
    if (!withinReplyWindow(context.lastInboundAt)) return;
    await sendMessengerSenderAction({
      pageId: context.pageId,
      pageAccessToken: context.pageAccessToken,
      psid: context.psid,
      action: isTyping ? "typing_on" : "typing_off",
    });
  } catch {
    // Typing is cosmetic.
  }
}
