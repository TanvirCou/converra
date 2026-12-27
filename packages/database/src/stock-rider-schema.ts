import { type Kysely, sql } from "kysely";

/**
 * Counted stock with its history, and riders who deliver orders.
 *
 * Migration 123 and new-tenant reconciliation share this additive upgrade.
 * Nothing is counted until a member enters a product's first count.
 */
export async function ensureStockRiderSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const t = (name: string) => sql.table(`${schema}.${name}`);

  // The index created last marks a finished run.
  const ready = await sql<{ ready: boolean }>`
    SELECT to_regclass(${`"${schema}".sales_payments_rider_cash_idx`})
      IS NOT NULL AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    ALTER TABLE ${t("sales_products")}
    ADD COLUMN IF NOT EXISTS stock_qty NUMERIC(14, 3),
    ADD COLUMN IF NOT EXISTS stock_since TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS low_stock_qty NUMERIC(14, 3)
      CHECK (low_stock_qty >= 0)
  `.execute(db);
  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_stock_movements")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      product_id UUID NOT NULL
        REFERENCES ${t("sales_products")}(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('order', 'received', 'lost', 'count')),
      quantity NUMERIC(14, 3) NOT NULL,
      stock_after NUMERIC(14, 3) NOT NULL,
      order_id UUID REFERENCES ${t("sales_orders")}(id) ON DELETE SET NULL,
      note TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_stock_movements_product_idx
    ON ${t("sales_stock_movements")} (product_id, created_at DESC)
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_stock_movements_order_idx
    ON ${t("sales_stock_movements")} (order_id) WHERE order_id IS NOT NULL
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_riders")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      phone TEXT,
      link_hash TEXT UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`
    ALTER TABLE ${t("sales_orders")}
    ADD COLUMN IF NOT EXISTS rider_id UUID
      REFERENCES ${t("sales_riders")}(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS rider_status TEXT
      CHECK (rider_status IN ('assigned', 'on_way', 'delivered', 'failed')),
    ADD COLUMN IF NOT EXISTS rider_note TEXT,
    ADD COLUMN IF NOT EXISTS rider_at TIMESTAMPTZ
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_orders_rider_idx
    ON ${t("sales_orders")} (rider_id, rider_at) WHERE rider_id IS NOT NULL
  `.execute(db);
  // Cash a rider collected is paid by the customer, but not yet handed over.
  await sql`
    ALTER TABLE ${t("sales_payments")}
    ADD COLUMN IF NOT EXISTS rider_id UUID
      REFERENCES ${t("sales_riders")}(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS handed_over_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS handed_over_to UUID
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS sales_payments_rider_cash_idx
    ON ${t("sales_payments")} (rider_id)
    WHERE rider_id IS NOT NULL AND handed_over_at IS NULL
  `.execute(db);
}
