import { type Kysely, sql } from "kysely";

/** Which email about the end of its period a workspace last got. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.company_subscriptions
      ADD COLUMN IF NOT EXISTS reminder_stage TEXT
        CHECK (reminder_stage IN ('soon', 'ended', 'read_only')),
      ADD COLUMN IF NOT EXISTS reminder_for TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reminder_tried_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.company_subscriptions
      DROP COLUMN IF EXISTS reminder_stage,
      DROP COLUMN IF EXISTS reminder_for,
      DROP COLUMN IF EXISTS reminder_tried_at,
      DROP COLUMN IF EXISTS reminder_sent_at
  `.execute(db);
}
