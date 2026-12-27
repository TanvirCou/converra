import { type Kysely, sql } from "kysely";

/** An authenticator code before the platform console opens. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.platform_admins
      ADD COLUMN IF NOT EXISTS totp_secret TEXT,
      ADD COLUMN IF NOT EXISTS totp_confirmed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS totp_last_step BIGINT,
      ADD COLUMN IF NOT EXISTS recovery_code_hashes TEXT[] NOT NULL DEFAULT '{}'
  `.execute(db);
  await sql`
    ALTER TABLE public.user_sessions
      ADD COLUMN IF NOT EXISTS admin_verified_at TIMESTAMPTZ
  `.execute(db);
}

export async function down(): Promise<void> {
  throw new Error("Admin two-factor is a forward-only migration");
}
