import { type Kysely, sql } from "kysely";

/**
 * Migration 111 and new-tenant reconciliation share this additive upgrade.
 *
 * `bulk_opted_out_at` is set when a contact replies with an opt-out keyword
 * (for example STOP) and cleared when they opt back in. Broadcasts skip
 * contacts while it is set; one-to-one chat is unaffected.
 */
export async function ensureContactBulkOptOutSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  await sql`
    ALTER TABLE ${sql.table(`${schema}.contacts`)}
    ADD COLUMN IF NOT EXISTS bulk_opted_out_at TIMESTAMPTZ
  `.execute(db);
}
