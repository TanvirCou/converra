import { type Kysely, sql } from "kysely";

/** Gateway checkouts, operator settings, contact messages, suspended accounts. */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Settings an operator edits in the platform console, one row per section.
  await sql`
    CREATE TABLE public.platform_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    ALTER TABLE public.billing_payments
      DROP CONSTRAINT IF EXISTS billing_payments_method_check,
      ADD CONSTRAINT billing_payments_method_check
        CHECK (method IN ('bkash', 'nagad', 'rocket', 'bank', 'cash', 'paystation')),
      ADD COLUMN is_test BOOLEAN NOT NULL DEFAULT false
  `.execute(db);

  // One row per attempt to pay online. Only a verified one becomes a payment.
  await sql`
    CREATE TABLE public.billing_checkouts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      invoice TEXT NOT NULL UNIQUE,
      company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
      plan_code TEXT NOT NULL REFERENCES public.plans(code),
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
      amount_bdt INTEGER NOT NULL CHECK (amount_bdt > 0),
      mode TEXT NOT NULL CHECK (mode IN ('sandbox', 'live')),
      merchant_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'started'
        CHECK (status IN ('started', 'paid', 'failed', 'expired', 'review')),
      gateway_trx_id TEXT,
      gateway_method TEXT,
      note TEXT,
      payment_id UUID REFERENCES public.billing_payments(id) ON DELETE SET NULL,
      created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
      checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX billing_checkouts_created_idx ON public.billing_checkouts (created_at DESC)`.execute(db);
  await sql`CREATE INDEX billing_checkouts_open_idx ON public.billing_checkouts (checked_at) WHERE status = 'started'`.execute(db);

  await sql`
    CREATE TABLE public.contact_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT,
      company TEXT,
      topic TEXT NOT NULL,
      message TEXT NOT NULL,
      handled_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX contact_messages_created_idx ON public.contact_messages (created_at DESC)`.execute(db);

  await sql`
    ALTER TABLE public.users
      ADD COLUMN suspended_at TIMESTAMPTZ,
      ADD COLUMN suspended_reason TEXT
  `.execute(db);
  await sql`ALTER TABLE public.plans ADD COLUMN is_featured BOOLEAN NOT NULL DEFAULT false`.execute(db);
  await sql`UPDATE public.plans SET is_featured = true WHERE code = 'standard'`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE public.plans DROP COLUMN is_featured`.execute(db);
  await sql`ALTER TABLE public.users DROP COLUMN suspended_at, DROP COLUMN suspended_reason`.execute(db);
  await sql`DROP TABLE public.contact_messages`.execute(db);
  await sql`DROP TABLE public.billing_checkouts`.execute(db);
  await sql`DELETE FROM public.billing_payments WHERE method = 'paystation'`.execute(db);
  await sql`
    ALTER TABLE public.billing_payments
      DROP COLUMN is_test,
      DROP CONSTRAINT billing_payments_method_check,
      ADD CONSTRAINT billing_payments_method_check
        CHECK (method IN ('bkash', 'nagad', 'rocket', 'bank', 'cash'))
  `.execute(db);
  await sql`DROP TABLE public.platform_settings`.execute(db);
}
