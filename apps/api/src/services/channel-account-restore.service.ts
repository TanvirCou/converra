import type { TenantDatabase } from "@converra/database";
import type { Transaction } from "kysely";

/**
 * Close whatever an unlinked account left unfinished, before it is linked
 * again. Nothing is claimed while an account is archived, so a reply that was
 * queued when it was unlinked would otherwise reach the customer weeks later,
 * and a waiting photo would have the AI answer a long-finished chat.
 */
export async function discardUnfinishedWork(
  trx: Transaction<TenantDatabase>,
  channelAccountId: string,
): Promise<void> {
  const now = new Date();
  const dropped = await trx
    .updateTable("outbound_message_intents")
    .set({
      status: "failed",
      last_error_code: "account_unlinked",
      updated_at: now,
    })
    .where("channel_account_id", "=", channelAccountId)
    .where("status", "=", "pending")
    .returning(["message_id", "operation"])
    .execute();
  // An "action:" is an edit or reaction on a message that was itself sent.
  const unsent = dropped.flatMap((intent) =>
    intent.message_id && !intent.operation.startsWith("action:")
      ? [intent.message_id]
      : [],
  );
  if (unsent.length > 0) {
    await trx
      .updateTable("messages")
      .set({ status: "failed" })
      .where("id", "in", unsent)
      .execute();
  }
  await trx
    .updateTable("message_attachments")
    .set({
      status: "failed",
      error_code: "account_unlinked",
      fetch_lease_token: null,
      fetch_lease_expires_at: null,
      updated_at: now,
    })
    .where("status", "=", "pending")
    .where("message_id", "in", (eb) =>
      eb
        .selectFrom("messages")
        .select("id")
        .where("channel_account_id", "=", channelAccountId),
    )
    .execute();
}
