import { type Kysely, sql } from "kysely";

/**
 * Per-workspace Meta (Facebook) app used to connect Messenger Pages.
 *
 * The app id is public; the app secret, the webhook verify token and the
 * webhook route key are secrets, stored only as AES-256-GCM ciphertext in
 * meta_app_credentials (the same keyring as channel_account_credentials).
 * webhook_key_hash lets an incoming webhook find its workspace without
 * decrypting anything.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS public.meta_app_settings (
      company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
      app_id VARCHAR(32) NOT NULL CHECK (app_id ~ '^[0-9]{5,32}$'),
      app_secret_hint VARCHAR(8) NOT NULL,
      webhook_key_hash VARCHAR(64) NOT NULL UNIQUE
        CHECK (webhook_key_hash ~ '^[0-9a-f]{64}$'),
      updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS public.meta_app_credentials (
      company_id UUID NOT NULL
        REFERENCES public.meta_app_settings(company_id) ON DELETE CASCADE,
      credential_kind TEXT NOT NULL
        CHECK (credential_kind IN ('app_secret', 'verify_token', 'webhook_key')),
      encrypted_value BYTEA NOT NULL,
      nonce BYTEA NOT NULL,
      auth_tag BYTEA NOT NULL,
      key_version TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      rotated_at TIMESTAMPTZ,
      PRIMARY KEY (company_id, credential_kind)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS public.meta_app_credentials`.execute(db);
  await sql`DROP TABLE IF EXISTS public.meta_app_settings`.execute(db);
}
