import { type Kysely, sql } from "kysely";

/**
 * Orders the AI wrote down from a chat, waiting for a member to approve them.
 *
 * Migration 122 and new-tenant reconciliation share this additive upgrade. A
 * draft is never an order: it counts in no total until it is approved.
 */
export async function ensureOrderDraftSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const t = (name: string) => sql.table(`${schema}.${name}`);

  // The index created last marks a finished run.
  const ready = await sql<{ ready: boolean }>`
    SELECT to_regclass(${`"${schema}".sales_order_drafts_updated_idx`})
      IS NOT NULL AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    ALTER TABLE ${t("sales_settings")}
    ADD COLUMN IF NOT EXISTS ai_orders BOOLEAN NOT NULL DEFAULT true
  `.execute(db);
  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_order_drafts")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      contact_id UUID NOT NULL
        REFERENCES ${t("contacts")}(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'approved', 'rejected', 'cancelled')),
      revision INTEGER NOT NULL DEFAULT 1,
      customer_name TEXT,
      phone TEXT,
      fulfilment TEXT
        CHECK (fulfilment IN ('delivery', 'pickup', 'dine_in')),
      table_name TEXT,
      address TEXT,
      delivery_fee_bdt NUMERIC(14, 2) CHECK (delivery_fee_bdt >= 0),
      items JSONB NOT NULL,
      gaps JSONB NOT NULL DEFAULT '[]',
      note TEXT,
      payment_claim TEXT,
      order_id UUID REFERENCES ${t("sales_orders")}(id) ON DELETE SET NULL,
      reason TEXT,
      decided_by UUID,
      decided_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS sales_order_drafts_open_idx
    ON ${t("sales_order_drafts")} (contact_id) WHERE status = 'open'
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_order_drafts_updated_idx
    ON ${t("sales_order_drafts")} (status, updated_at DESC)
  `.execute(db);
}
