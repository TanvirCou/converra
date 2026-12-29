import { type Kysely, sql } from "kysely";

/**
 * Whether the AI may send product pictures in a chat. Off until someone turns
 * it on, because a picture reaches a customer without a member seeing it first.
 *
 * Migration 130 and new-tenant reconciliation share this additive upgrade. A
 * half-built workspace has no such table yet, and must not stop the rest.
 */
export async function ensureAiPicturesSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  await sql`
    ALTER TABLE IF EXISTS ${sql.table(`${schema}.sales_settings`)}
    ADD COLUMN IF NOT EXISTS ai_pictures BOOLEAN NOT NULL DEFAULT false
  `.execute(db);
}
