import { downloadTelegramFile } from "@converra/adapter-telegram";
import { db } from "@converra/database";
import { sql } from "kysely";
import { createLogger, formatError } from "../lib/logger.js";
import { deleteMedia, uploadMedia } from "../lib/storage.js";
import { readChannelCredential } from "./channel-credential.service.js";
import {
  getChannelSpineWorkspaceAuthority,
  isChannelProviderEnabled,
} from "./channel-spine-authority.service.js";
import { downloadMessengerAttachment } from "./meta-graph.js";
import { getTenantConnection } from "./tenant.service.js";

/** Providers whose attachments this worker downloads after ingress. */
const FETCHED_PROVIDERS = ["telegram_bot", "meta_cloud"] as const;
type FetchedProvider = (typeof FETCHED_PROVIDERS)[number];

const logger = createLogger("ChannelAttachmentFetch");
const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 6;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let stopping = false;

interface AttachmentClaim {
  companyId: string;
  attachmentId: string;
  messageId: string;
  channelAccountId: string;
  provider: FetchedProvider;
  providerAttachmentId: string;
  fileName: string | null;
  contentType: string | null;
  attempts: number;
  leaseToken: string;
}

export async function dispatchNextChannelAttachmentFetch(): Promise<number> {
  const companies = await db
    .selectFrom("companies")
    .select("id")
    .where("status", "=", "active")
    .orderBy("id")
    .execute();
  for (const company of companies) {
    const authority = await getChannelSpineWorkspaceAuthority(company.id);
    if (authority.writeAuthority !== "neutral") continue;
    const providers = FETCHED_PROVIDERS.filter((provider) =>
      isChannelProviderEnabled(authority, provider),
    );
    if (providers.length === 0) continue;
    const tenantDb = await getTenantConnection(company.id);
    const claim = await tenantDb.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom("message_attachments as attachment")
        .innerJoin("messages as message", "message.id", "attachment.message_id")
        .innerJoin(
          "channel_accounts as account",
          "account.id",
          "message.channel_account_id",
        )
        .select([
          "attachment.id",
          "attachment.message_id",
          "attachment.provider_attachment_id",
          "attachment.file_name",
          "attachment.content_type",
          "attachment.fetch_attempts",
          "account.id as channel_account_id",
          "account.provider",
        ])
        .where("attachment.status", "=", "pending")
        .where("attachment.provider_attachment_id", "is not", null)
        .where("attachment.next_fetch_at", "<=", new Date())
        .where((eb) =>
          eb.or([
            eb("attachment.fetch_lease_token", "is", null),
            eb("attachment.fetch_lease_expires_at", "<", new Date()),
          ]),
        )
        .where("account.provider", "in", providers)
        .where("account.archived_at", "is", null)
        .orderBy("attachment.next_fetch_at")
        .orderBy("attachment.created_at")
        .forUpdate("attachment")
        .skipLocked()
        .executeTakeFirst();
      if (!row?.provider_attachment_id) return null;
      const leaseToken = crypto.randomUUID();
      await trx
        .updateTable("message_attachments")
        .set({
          fetch_attempts: sql`fetch_attempts + 1`,
          fetch_lease_token: leaseToken,
          fetch_lease_expires_at: new Date(Date.now() + LEASE_MS),
          updated_at: new Date(),
        })
        .where("id", "=", row.id)
        .execute();
      return {
        companyId: company.id,
        attachmentId: row.id,
        messageId: row.message_id,
        channelAccountId: row.channel_account_id,
        provider: row.provider as FetchedProvider,
        providerAttachmentId: row.provider_attachment_id,
        fileName: row.file_name,
        contentType: row.content_type,
        attempts: row.fetch_attempts + 1,
        leaseToken,
      } satisfies AttachmentClaim;
    });
    if (!claim) continue;
    await fetchClaim(claim);
    return 1;
  }
  return 0;
}

async function downloadClaim(
  tenantDb: Awaited<ReturnType<typeof getTenantConnection>>,
  claim: AttachmentClaim,
): Promise<{ data: Uint8Array; contentType: string | null | undefined }> {
  // Messenger hands over a short-lived CDN URL rather than a file ID, so no
  // credential is needed - only a URL that really is Meta's.
  if (claim.provider === "meta_cloud") {
    return downloadMessengerAttachment(claim.providerAttachmentId);
  }
  const token = await readChannelCredential(
    tenantDb,
    claim.companyId,
    claim.channelAccountId,
    "telegram_bot_token",
  );
  if (!token) throw new Error("telegram_credential_unavailable");
  return downloadTelegramFile(token, claim.providerAttachmentId);
}

async function fetchClaim(claim: AttachmentClaim): Promise<void> {
  const tenantDb = await getTenantConnection(claim.companyId);
  try {
    const downloaded = await downloadClaim(tenantDb, claim);
    const contentType = storedContentType(
      downloaded.contentType,
      claim.contentType,
    );
    const uploaded = await uploadMedia(
      downloaded.data,
      contentType,
      claim.companyId,
      claim.fileName ?? undefined,
    );
    const stored = await tenantDb.transaction().execute(async (trx) => {
      const attachment = await trx
        .updateTable("message_attachments")
        .set({
          storage_uri: uploaded.reference,
          content_type: contentType,
          byte_size: downloaded.data.byteLength.toString(),
          status: "available",
          error_code: null,
          fetch_lease_token: null,
          fetch_lease_expires_at: null,
          updated_at: new Date(),
        })
        .where("id", "=", claim.attachmentId)
        .where("fetch_lease_token", "=", claim.leaseToken)
        .returning("message_id")
        .executeTakeFirst();
      if (!attachment) return false;
      await trx
        .updateTable("messages")
        .set({
          media_url: uploaded.reference,
          media_mime_type: contentType,
          media_size: downloaded.data.byteLength,
          media_download_status: "completed",
          media_downloaded_at: new Date(),
        })
        .where("id", "=", claim.messageId)
        .execute();
      const message = await trx
        .selectFrom("messages")
        .select(["channel_account_id", "conversation_id"])
        .where("id", "=", claim.messageId)
        .executeTakeFirst();
      if (message?.channel_account_id && message.conversation_id) {
        await sql`INSERT INTO public.channel_message_delivery_outbox
            (company_id, channel_account_id, conversation_id, message_id, kind, case_event)
          VALUES (${claim.companyId}::uuid, ${message.channel_account_id}::uuid,
            ${message.conversation_id}::uuid, ${claim.messageId}::uuid, 'realtime', NULL)
          ON CONFLICT DO NOTHING`.execute(trx);
      }
      return true;
    });
    if (!stored) await deleteMedia(uploaded.key);
    else await answerOnceAttachmentsSettle(claim);
  } catch (error) {
    const permanent =
      error instanceof Error &&
      (error.message.includes("exceeds the download limit") ||
        error.message.includes("invalid file"));
    await tenantDb
      .updateTable("message_attachments")
      .set({
        status:
          permanent || claim.attempts >= MAX_ATTEMPTS ? "failed" : "pending",
        error_code: permanent
          ? "attachment_too_large_or_invalid"
          : "attachment_fetch_failed",
        next_fetch_at: new Date(
          Date.now() +
            Math.min(15 * 60_000, 5_000 * 2 ** Math.min(claim.attempts, 8)),
        ),
        fetch_lease_token: null,
        fetch_lease_expires_at: null,
        updated_at: new Date(),
      })
      .where("id", "=", claim.attachmentId)
      .where("fetch_lease_token", "=", claim.leaseToken)
      .execute();
    logger.warn(
      {
        err: formatError(error),
        companyId: claim.companyId,
        attachmentId: claim.attachmentId,
      },
      "Channel attachment fetch failed",
    );
    // A file that will never arrive must not leave the customer unanswered.
    if (permanent || claim.attempts >= MAX_ATTEMPTS) {
      await answerOnceAttachmentsSettle(claim);
    }
  }
}

/**
 * Start the AI for a customer message whose files have all been fetched (or
 * given up on). Ingress holds the AI back for such messages so it sees the
 * photo or hears the voice note instead of answering blind; this is the other
 * half. A second call for the same message is harmless: the AI's reply is
 * keyed to the message it answers.
 */
async function answerOnceAttachmentsSettle({
  companyId,
  messageId,
  provider,
}: AttachmentClaim): Promise<void> {
  try {
    const tenantDb = await getTenantConnection(companyId);
    const pending = await tenantDb
      .selectFrom("message_attachments")
      .select("id")
      .where("message_id", "=", messageId)
      .where("status", "=", "pending")
      .executeTakeFirst();
    if (pending) return;
    const message = await tenantDb
      .selectFrom("messages")
      .select([
        "id",
        "contact_id",
        "conversation_id",
        "channel_account_id",
        "direction",
        "external_message_id",
        "sender_jid",
        "sender_name",
        "content",
        "text_content",
        "message_type",
        "normalized_type",
        "media_url",
        "media_mime_type",
        "timestamp",
      ])
      .where("id", "=", messageId)
      .executeTakeFirst();
    if (!message?.contact_id || message.direction !== "inbound") return;
    // A Telegram sticker is a reaction, not a product photo to look up.
    if (provider === "telegram_bot" && message.normalized_type === "sticker") {
      return;
    }
    const account = await tenantDb
      .selectFrom("channel_accounts")
      .select("channel")
      .where("id", "=", message.channel_account_id)
      .executeTakeFirst();
    const { dispatchInboundMessageToAi } = await import(
      "./ai-agent/ai-orchestrator.service.js"
    );
    await dispatchInboundMessageToAi({
      companyId,
      channelAccountId: message.channel_account_id,
      contactId: message.contact_id,
      conversationId: message.conversation_id,
      messageId: message.id,
      rawMessageId: message.external_message_id ?? undefined,
      contactJid: message.sender_jid,
      senderJid: message.sender_jid,
      senderName: message.sender_name,
      content: message.text_content ?? message.content ?? "",
      messageType: message.normalized_type ?? message.message_type,
      mediaUrl: message.media_url,
      mediaMimeType: message.media_mime_type,
      isGroup: false,
      receivedAt: new Date(message.timestamp),
      channel:
        account?.channel ??
        (provider === "telegram_bot" ? "telegram" : "messenger"),
      provider,
    });
  } catch (error) {
    logger.warn(
      { err: formatError(error), companyId, messageId },
      "Could not start the AI after an attachment",
    );
  }
}

async function poll(): Promise<void> {
  if (running || stopping) return;
  running = true;
  let processed = 0;
  try {
    processed = await dispatchNextChannelAttachmentFetch();
  } catch (error) {
    logger.warn(
      { err: formatError(error) },
      "Channel attachment polling failed",
    );
  } finally {
    running = false;
    if (!stopping) timer = setTimeout(poll, processed ? 25 : 1_000);
  }
}

/** Persist only inert media types. Provider-declared HTML/SVG/script types are ignored. */
export function storedContentType(
  ...candidates: Array<string | null | undefined>
): string {
  for (const candidate of candidates) {
    const type = candidate?.split(";")[0]?.trim().toLowerCase();
    if (!type) continue;
    if (
      type === "image/svg+xml" ||
      type === "image/svg" ||
      type.startsWith("image/svg") ||
      type.endsWith("+xml") ||
      type.startsWith("text/") ||
      type.includes("javascript") ||
      type.includes("ecmascript")
    ) {
      continue;
    }
    if (
      type.startsWith("image/") ||
      type.startsWith("audio/") ||
      type.startsWith("video/") ||
      type === "application/pdf" ||
      type === "application/octet-stream"
    ) {
      return type;
    }
  }
  return "application/octet-stream";
}

export function initializeChannelAttachmentFetch(): void {
  stopping = false;
  if (!timer && !running) timer = setTimeout(poll, 0);
}

export async function shutdownChannelAttachmentFetch(): Promise<void> {
  stopping = true;
  if (timer) clearTimeout(timer);
  timer = null;
  while (running) await new Promise((resolve) => setTimeout(resolve, 25));
}
