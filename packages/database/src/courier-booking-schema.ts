import { type Kysely, sql } from "kysely";

/**
 * Parcels booked with a courier from an order.
 *
 * Migration 124 and new-tenant reconciliation share this additive upgrade.
 */
export async function ensureCourierBookingSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const orders = sql.table(`${schema}.sales_orders`);

  // The index created last marks a finished run.
  const ready = await sql<{ ready: boolean }>`
    SELECT to_regclass(${`"${schema}".sales_orders_courier_invoice_idx`})
      IS NOT NULL AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    ALTER TABLE ${orders}
    ADD COLUMN IF NOT EXISTS courier_invoice TEXT,
    ADD COLUMN IF NOT EXISTS courier_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS courier_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS courier_booked_at TIMESTAMPTZ
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS sales_orders_courier_invoice_idx
    ON ${orders} (courier_invoice) WHERE courier_invoice IS NOT NULL
  `.execute(db);
}
