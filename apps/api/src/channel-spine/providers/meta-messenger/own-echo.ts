import type { TenantDatabase } from "@converra/database";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import {
  conversationFor,
  customerPsid,
  type MessengerMessaging,
} from "./normalize.js";
import { splitInstagramText } from "./transport.js";

/** How long a reply may wait in the outbox before it is sent and echoed. */
const IN_FLIGHT_MS = 15 * 60_000;
/** How long after a reply its later parts may still be echoed. */
const JUST_SENT_MS = 3 * 60_000;

/**
 * True when an Instagram echo repeats a message this workspace sent itself.
 *
 * Messenger names the sending app in every echo. Instagram does not, so the
 * echo is matched to what was sent: by message ID, or, because the echo can
 * arrive before the ID is stored and a long reply goes out as several
 * messages with one stored ID, by the text or file sent to that customer
 * moments ago. Anything else was typed in the Instagram app by a person.
 */
export async function isOwnInstagramEcho(
  tenantDb: Kysely<TenantDatabase>,
  channelAccountId: string,
  instagramAccountId: string,
  item: MessengerMessaging,
): Promise<boolean> {
  const message = item.message;
  const igsid = customerPsid(item, instagramAccountId);
  if (!message?.mid || !igsid) return false;

  const known = await tenantDb
    .selectFrom("messages")
    .select("id")
    .where("channel_account_id", "=", channelAccountId)
    .where("external_message_id", "=", message.mid)
    .where("client_idempotency_key", "is not", null)
    .executeTakeFirst();
  if (known) return true;

  const echoedAt = item.timestamp ?? Date.now();
  const sent = await tenantDb
    .selectFrom("messages as message")
    .innerJoin(
      "conversations as conversation",
      "conversation.id",
      "message.conversation_id",
    )
    .select([
      "message.content",
      "message.message_type",
      "message.external_message_id",
      "message.timestamp",
    ])
    .where("message.channel_account_id", "=", channelAccountId)
    .where(
      "conversation.external_thread_id",
      "=",
      conversationFor(instagramAccountId, igsid, "instagram")
        .externalThreadId as string,
    )
    .where("message.direction", "=", "outbound")
    // Only what went through this workspace's outbox carries a key.
    .where("message.client_idempotency_key", "is not", null)
    .where("message.timestamp", ">=", new Date(echoedAt - IN_FLIGHT_MS))
    .orderBy(sql`message.timestamp`, "desc")
    .limit(50)
    .execute();

  const text = normalized(message.text);
  return sent.some((row) => {
    const inFlight = row.external_message_id === null;
    if (
      !inFlight &&
      echoedAt - new Date(row.timestamp).getTime() > JUST_SENT_MS
    ) {
      return false;
    }
    if (text) {
      return splitInstagramText(row.content ?? "").some(
        (part) => normalized(part) === text,
      );
    }
    return (
      inFlight &&
      row.message_type !== "text" &&
      Boolean(message.attachments?.length)
    );
  });
}

function normalized(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}
