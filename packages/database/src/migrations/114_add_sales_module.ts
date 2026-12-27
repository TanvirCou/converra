import { type Kysely, sql } from "kysely";
import { ensureSalesSchema } from "../sales-schema.js";
import { forEachTenant } from "./migration-helpers.js";

/** Sales tables for every workspace, plus the public courier webhook lookup. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await forEachTenant(db, (schema) => ensureSalesSchema(db, schema));

  // An incoming courier webhook carries only an opaque key. Its SHA-256 finds
  // the workspace without decrypting or scanning any tenant schema.
  await sql`
    CREATE TABLE IF NOT EXISTS public.sales_webhook_routes (
      company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      key_hash VARCHAR(64) NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (company_id, provider)
    )
  `.execute(db);
}

export async function down(): Promise<void> {
  throw new Error("The sales module migration is forward-only");
}
