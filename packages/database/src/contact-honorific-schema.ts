import { type Kysely, sql } from "kysely";

/**
 * Migration 118 and new-tenant reconciliation share this additive upgrade.
 *
 * Whether the AI should say "bhaiya"/"sir" or "apu"/"ma'am" to a contact.
 * `honorific_name` is the name that was judged, so a renamed contact is judged
 * again; it is null when the customer said it themselves, which is final.
 */
export async function ensureContactHonorificSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  await sql`
    ALTER TABLE ${sql.table(`${schema}.contacts`)}
    ADD COLUMN IF NOT EXISTS honorific_gender TEXT
      CHECK (honorific_gender IN ('male', 'female', 'neutral')),
    ADD COLUMN IF NOT EXISTS honorific_name TEXT
  `.execute(db);
}
