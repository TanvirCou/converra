import { type Kysely, sql } from "kysely";

/** One free trial per account. Later workspaces wait for a payment. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.users ADD COLUMN IF NOT EXISTS trial_used_at TIMESTAMPTZ
  `.execute(db);
  // Whoever owns a workspace already had one. Closed workspaces count too.
  await sql`
    UPDATE public.users u
    SET trial_used_at = owned.first_at
    FROM (
      SELECT m.user_id, min(m.joined_at) AS first_at
      FROM public.company_members m
      WHERE m.role = 'owner'
      GROUP BY m.user_id
    ) owned
    WHERE owned.user_id = u.id AND u.trial_used_at IS NULL
  `.execute(db);
  await sql`
    ALTER TABLE public.company_subscriptions
      DROP CONSTRAINT IF EXISTS company_subscriptions_status_check,
      ADD CONSTRAINT company_subscriptions_status_check
        CHECK (status IN ('unpaid', 'trialing', 'active'))
  `.execute(db);
}

export async function down(): Promise<void> {
  throw new Error("One trial per account is a forward-only migration");
}
