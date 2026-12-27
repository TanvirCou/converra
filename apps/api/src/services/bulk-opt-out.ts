/**
 * Broadcast opt-out keywords.
 *
 * A customer who replies with only an opt-out word (e.g. "STOP") is excluded
 * from later broadcasts; replying with an opt-in word (e.g. "START") lets
 * broadcasts reach them again. Only a whole-message match counts, so a normal
 * sentence that happens to contain "stop" never changes anything.
 */

import { toDbDate } from "@converra/shared";
import type { Kysely, Transaction } from "kysely";
import type { TenantDatabase } from "./tenant.service.js";

const OPT_OUT_KEYWORDS = new Set([
  "stop",
  "unsubscribe",
  "bondho",
  "bondho koro",
  "বন্ধ",
  "বন্ধ করুন",
]);
const OPT_IN_KEYWORDS = new Set(["start", "subscribe", "chalu", "চালু"]);

export type BulkOptKeyword = "opt_out" | "opt_in";

/** Classify a message as an opt-out/opt-in keyword, or null if it is neither. */
export function parseBulkOptKeyword(
  content: string | null | undefined,
): BulkOptKeyword | null {
  if (!content) return null;
  const normalized = content
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
  if (OPT_OUT_KEYWORDS.has(normalized)) return "opt_out";
  if (OPT_IN_KEYWORDS.has(normalized)) return "opt_in";
  return null;
}

/**
 * Record an opt-out or opt-in for a contact. Opting out keeps the first
 * timestamp; opting in only clears an existing opt-out.
 */
export async function applyBulkOptKeyword(
  db: Kysely<TenantDatabase> | Transaction<TenantDatabase>,
  contactId: string,
  keyword: BulkOptKeyword,
): Promise<void> {
  const now = toDbDate();
  await db
    .updateTable("contacts")
    .set({
      bulk_opted_out_at: keyword === "opt_out" ? now : null,
      updated_at: now,
    })
    .where("id", "=", contactId)
    .where("bulk_opted_out_at", keyword === "opt_out" ? "is" : "is not", null)
    .execute();
}
