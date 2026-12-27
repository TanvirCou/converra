import { type Kysely, sql } from "kysely";

/** The bKash number the AI gives this workspace's customers. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.company_ai_settings
      ADD COLUMN IF NOT EXISTS bkash_number VARCHAR(11)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.company_ai_settings DROP COLUMN IF EXISTS bkash_number
  `.execute(db);
}
