import { type Kysely, sql } from "kysely";

/**
 * Tenant tables of the sales module (businesses, products, orders, courier).
 *
 * Shared by migration 114, which upgrades existing workspaces, and by
 * `reconcileTenantSchema`, which finishes newly created ones. Everything here
 * is additive and idempotent. Index names carry no tenant prefix because
 * PostgreSQL already scopes them to the schema.
 */
export async function ensureSalesSchema<DB>(
  db: Kysely<DB>,
  schema: string,
): Promise<void> {
  const t = (name: string) => sql.table(`${schema}.${name}`);

  // One probe keeps the steady-state reconcile free of DDL locks. The last
  // object created below is the marker, so a partial run is completed.
  const ready = await sql<{ ready: boolean }>`
    SELECT to_regclass(${`"${schema}".sales_import_batches`}) IS NOT NULL AS ready
  `.execute(db);
  if (ready.rows[0]?.ready) return;

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_businesses")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      contact_id UUID REFERENCES ${t("contacts")}(id) ON DELETE SET NULL,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      category TEXT,
      area TEXT,
      district TEXT,
      contact_name TEXT,
      phone_raw TEXT,
      phone_normalized TEXT,
      address TEXT,
      latitude NUMERIC(10, 7),
      longitude NUMERIC(10, 7),
      coordinate_source TEXT,
      place_provider TEXT,
      external_place_id TEXT,
      osm_latitude NUMERIC(10, 7),
      osm_longitude NUMERIC(10, 7),
      osm_place_id TEXT,
      osm_formatted_address TEXT,
      google_latitude NUMERIC(10, 7),
      google_longitude NUMERIC(10, 7),
      google_place_id TEXT,
      google_formatted_address TEXT,
      custom_latitude NUMERIC(10, 7),
      custom_longitude NUMERIC(10, 7),
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_businesses_phone_idx ON ${t("sales_businesses")} (phone_normalized)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_businesses_name_idx ON ${t("sales_businesses")} (lower(name))`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_businesses_contact_idx ON ${t("sales_businesses")} (contact_id) WHERE contact_id IS NOT NULL`.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_products")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      sku TEXT,
      unit TEXT,
      price_bdt NUMERIC(14, 2) CHECK (price_bdt >= 0),
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_orders")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      business_id UUID NOT NULL REFERENCES ${t("sales_businesses")}(id) ON DELETE RESTRICT,
      ordered_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'COMPLETED', 'CANCELLED', 'RETURNED', 'PARTIAL', 'UNKNOWN')),
      source TEXT NOT NULL DEFAULT 'manual',
      source_status_raw TEXT,
      external_order_id TEXT,
      consignment_id TEXT,
      tracking_code TEXT,
      cod_amount NUMERIC(14, 2),
      total_amount_bdt NUMERIC(14, 2),
      courier_checked_at TIMESTAMPTZ,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT sales_orders_source_external_key UNIQUE (source, external_order_id)
    )
  `.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_orders_business_idx ON ${t("sales_orders")} (business_id)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_orders_status_idx ON ${t("sales_orders")} (status)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_orders_ordered_at_idx ON ${t("sales_orders")} (ordered_at DESC NULLS LAST, created_at DESC)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_orders_created_at_idx ON ${t("sales_orders")} (created_at)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_orders_external_idx ON ${t("sales_orders")} (external_order_id)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_orders_consignment_idx ON ${t("sales_orders")} (consignment_id)`.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_order_items")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id UUID NOT NULL REFERENCES ${t("sales_orders")}(id) ON DELETE CASCADE,
      product_id UUID REFERENCES ${t("sales_products")}(id) ON DELETE RESTRICT,
      source_product_name TEXT,
      quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
      unit_price_bdt NUMERIC(14, 2) NOT NULL CHECK (unit_price_bdt >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_order_items_order_idx ON ${t("sales_order_items")} (order_id)`.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_order_items_product_idx ON ${t("sales_order_items")} (product_id)`.execute(db);

  // Secrets below hold AES-256-GCM ciphertext, never plaintext.
  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_courier_configs")} (
      provider TEXT PRIMARY KEY,
      api_key TEXT,
      secret_key TEXT,
      webhook_key TEXT,
      webhook_secret TEXT,
      is_active BOOLEAN NOT NULL DEFAULT false,
      balance NUMERIC(14, 2),
      last_synced_at TIMESTAMPTZ,
      last_auto_sync_at TIMESTAMPTZ,
      last_tested_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_webhook_events")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      provider TEXT NOT NULL,
      event_type TEXT,
      payload JSONB NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX IF NOT EXISTS sales_webhook_events_created_idx ON ${t("sales_webhook_events")} (provider, created_at DESC)`.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_map_settings")} (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      default_engine TEXT NOT NULL DEFAULT 'geoapify'
        CHECK (default_engine IN ('google', 'geoapify')),
      google_browser_key TEXT,
      google_map_id TEXT,
      google_server_key TEXT,
      geoapify_key TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS ${t("sales_import_batches")} (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      created_by UUID,
      imported_orders INTEGER NOT NULL DEFAULT 0,
      new_businesses INTEGER NOT NULL DEFAULT 0,
      linked_businesses INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
}
