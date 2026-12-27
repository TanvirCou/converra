import { type Kysely, sql } from "kysely";

/**
 * Money received for orders, and what an invoice shows about the business.
 *
 * Migration 121 and new-tenant reconciliation share this additive upgrade. An
 * order recorded before payments were kept does not say whether it was paid,
 * and neither does an import, so `tracks_payment` is false for those: they are
 * never shown as owed until someone records a payment on them.
 */
export async function ensurePaymentSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const t = (name: string) => sql.table(`${schema}.${name}`);

  // The table created last marks a finished run.
  const ready = await sql<{ ready: boolean }>`
    SELECT to_regclass(${`"${schema}".sales_payments`}) IS NOT NULL AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    ALTER TABLE ${t("sales_orders")}
    ADD COLUMN IF NOT EXISTS tracks_payment BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS invoice_number INTEGER UNIQUE,
    ADD COLUMN IF NOT EXISTS invoiced_at TIMESTAMPTZ
  `.execute(db);
  await sql`
    ALTER TABLE ${t("sales_settings")}
    ADD COLUMN IF NOT EXISTS invoice_name TEXT,
    ADD COLUMN IF NOT EXISTS invoice_address TEXT,
    ADD COLUMN IF NOT EXISTS invoice_phone TEXT,
    ADD COLUMN IF NOT EXISTS invoice_note TEXT,
    ADD COLUMN IF NOT EXISTS last_invoice_number INTEGER NOT NULL DEFAULT 0
  `.execute(db);
  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_payments")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      batch_id UUID NOT NULL,
      order_id UUID NOT NULL
        REFERENCES ${t("sales_orders")}(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund')),
      amount_bdt NUMERIC(14, 2) NOT NULL CHECK (amount_bdt > 0),
      method TEXT NOT NULL
        CHECK (method IN ('cash', 'bkash', 'nagad', 'card', 'bank', 'courier')),
      reference TEXT,
      note TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      voided_at TIMESTAMPTZ,
      voided_by UUID,
      UNIQUE (batch_id, order_id)
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_payments_order_idx
    ON ${t("sales_payments")} (order_id)
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_payments_created_idx
    ON ${t("sales_payments")} (created_at)
  `.execute(db);
}
