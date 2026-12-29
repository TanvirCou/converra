import { type Kysely, sql } from "kysely";

/**
 * One picture per product. The column holds the object storage key, and is
 * empty for a product without a picture.
 *
 * Migration 129 and new-tenant reconciliation share this additive upgrade. A
 * half-built workspace has no such table yet, and must not stop the rest.
 */
export async function ensureProductImageSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  await sql`
    ALTER TABLE IF EXISTS ${sql.table(`${schema}.sales_products`)}
    ADD COLUMN IF NOT EXISTS image_key TEXT
  `.execute(db);
}
