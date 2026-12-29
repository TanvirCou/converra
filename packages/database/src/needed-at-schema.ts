import { type Kysely, sql } from "kysely";

/**
 * When an order is needed, and what a customer wants for one item only.
 *
 * `needed_at` is a day in Bangladesh, with a time if one was said, as text:
 * "2027-01-01" or "2027-01-01T17:00".
 *
 * Migration 131 and new-tenant reconciliation share this additive upgrade. A
 * half-built workspace lacks these tables, and must not stop the rest.
 */
export async function ensureNeededAtSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  for (const name of ["sales_orders", "sales_order_drafts"]) {
    await sql`
      ALTER TABLE IF EXISTS ${sql.table(`${schema}.${name}`)}
      ADD COLUMN IF NOT EXISTS needed_at TEXT
        CHECK (needed_at ~ '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2})?$')
    `.execute(db);
  }
  await sql`
    ALTER TABLE IF EXISTS ${sql.table(`${schema}.sales_order_items`)}
    ADD COLUMN IF NOT EXISTS note TEXT
  `.execute(db);
}
