import { type Kysely, sql } from "kysely";

/**
 * What kind of business a workspace is, and what its products need for that:
 * options (size, add-ons), wholesale prices, and being sold out for now.
 *
 * Migration 120 and new-tenant reconciliation share this additive upgrade.
 */
export async function ensureBusinessTypeSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const t = (name: string) => sql.table(`${schema}.${name}`);

  // The table created last marks a finished run.
  const ready = await sql<{ ready: boolean }>`
    SELECT to_regclass(${`"${schema}".sales_settings`}) IS NOT NULL AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    ALTER TABLE ${t("sales_products")}
    ADD COLUMN IF NOT EXISTS category TEXT,
    ADD COLUMN IF NOT EXISTS options JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS wholesale_price_bdt NUMERIC(14, 2)
      CHECK (wholesale_price_bdt >= 0),
    ADD COLUMN IF NOT EXISTS wholesale_min_qty NUMERIC(14, 3)
      CHECK (wholesale_min_qty > 0),
    ADD COLUMN IF NOT EXISTS is_available BOOLEAN NOT NULL DEFAULT true
  `.execute(db);
  await sql`
    ALTER TABLE ${t("sales_order_items")}
    ADD COLUMN IF NOT EXISTS choices JSONB NOT NULL DEFAULT '[]'
  `.execute(db);
  await sql`
    ALTER TABLE ${t("sales_orders")}
    ADD COLUMN IF NOT EXISTS table_name TEXT,
    DROP CONSTRAINT IF EXISTS sales_orders_fulfilment_check,
    ADD CONSTRAINT sales_orders_fulfilment_check
      CHECK (fulfilment IN ('delivery', 'pickup', 'dine_in'))
  `.execute(db);
  await sql`
    ALTER TABLE ${t("sales_order_stages")}
    ADD COLUMN IF NOT EXISTS delivery_only BOOLEAN NOT NULL DEFAULT false
  `.execute(db);
  await sql`
    UPDATE ${t("sales_order_stages")} SET delivery_only = true
    WHERE name = 'On the way' AND status = 'PENDING'
  `.execute(db);
  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_settings")} (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      business_type TEXT
        CHECK (business_type IN ('restaurant', 'shop', 'distributor', 'general')),
      delivery_fees JSONB NOT NULL DEFAULT '[]',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
}
