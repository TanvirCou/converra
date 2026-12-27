import { type Kysely, sql } from "kysely";

/**
 * Orders taken in a chat, and the steps a workspace moves them through.
 *
 * Migration 119 and new-tenant reconciliation share this additive upgrade.
 * `sales_orders.status` stays the truth for revenue, courier and imports; a
 * stage only names a step within one status. So an order whose status moved
 * without its stage simply shows the first stage of the new status.
 */
export async function ensureOrderFlowSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const t = (name: string) => sql.table(`${schema}.${name}`);

  // The last column added below marks a finished run.
  const ready = await sql<{ ready: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = ${schema}
        AND table_name = 'sales_orders' AND column_name = 'stage_id'
    ) AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_order_stages")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      status TEXT NOT NULL
        CHECK (status IN ('PENDING', 'COMPLETED', 'CANCELLED')),
      position INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`
    INSERT INTO ${t("sales_order_stages")} (name, status, position)
    SELECT * FROM (VALUES
      ('New', 'PENDING', 0),
      ('Confirmed', 'PENDING', 1),
      ('On the way', 'PENDING', 2),
      ('Delivered', 'COMPLETED', 3),
      ('Cancelled', 'CANCELLED', 4)
    ) AS defaults (name, status, position)
    WHERE NOT EXISTS (SELECT 1 FROM ${t("sales_order_stages")})
  `.execute(db);

  await sql`
    ALTER TABLE ${t("sales_businesses")}
    ADD COLUMN IF NOT EXISTS customer_type TEXT NOT NULL DEFAULT 'business'
      CHECK (customer_type IN ('business', 'person'))
  `.execute(db);
  await sql`
    ALTER TABLE ${t("sales_orders")}
    ADD COLUMN IF NOT EXISTS contact_id UUID
      REFERENCES ${t("contacts")}(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS fulfilment TEXT
      CHECK (fulfilment IN ('delivery', 'pickup')),
    ADD COLUMN IF NOT EXISTS delivery_phone TEXT,
    ADD COLUMN IF NOT EXISTS delivery_address TEXT,
    ADD COLUMN IF NOT EXISTS delivery_fee_bdt NUMERIC(14, 2) NOT NULL DEFAULT 0
      CHECK (delivery_fee_bdt >= 0),
    ADD COLUMN IF NOT EXISTS note TEXT,
    ADD COLUMN IF NOT EXISTS stage_id UUID
      REFERENCES ${t("sales_order_stages")}(id) ON DELETE SET NULL
  `.execute(db);
}
