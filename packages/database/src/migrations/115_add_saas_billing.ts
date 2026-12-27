import { type Kysely, sql } from "kysely";

const PLANS = [
  {
    code: "starter",
    name: "Starter",
    description: "For a small team getting its customers in one place.",
    monthly: 990,
    yearly: 9900,
    limits: { members: 3, connections: 1, businesses: 300, ordersPerMonth: 500 },
    features: ["sales", "maps"],
  },
  {
    code: "standard",
    name: "Standard",
    description: "For growing sales teams that import, ship and broadcast.",
    monthly: 2490,
    yearly: 24900,
    limits: { members: 10, connections: 3, businesses: 3000, ordersPerMonth: 5000 },
    features: ["sales", "maps", "import", "courier", "broadcasts"],
  },
  {
    code: "professional",
    name: "Professional",
    description: "Everything, with AI replies and no record limits.",
    monthly: 5990,
    yearly: 59900,
    limits: { members: 50, connections: 10, businesses: null, ordersPerMonth: null },
    features: ["sales", "maps", "import", "courier", "broadcasts", "ai_agent"],
  },
];

/** Plans, one subscription per workspace, manual payments, and operators. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE public.plans (
      code TEXT PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{2,40}$'),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price_monthly_bdt INTEGER NOT NULL CHECK (price_monthly_bdt >= 0),
      price_yearly_bdt INTEGER NOT NULL CHECK (price_yearly_bdt >= 0),
      limits JSONB NOT NULL,
      features TEXT[] NOT NULL DEFAULT '{}',
      is_active BOOLEAN NOT NULL DEFAULT true,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  for (const [index, plan] of PLANS.entries()) {
    await sql`
      INSERT INTO public.plans
        (code, name, description, price_monthly_bdt, price_yearly_bdt, limits, features, sort_order)
      VALUES (${plan.code}, ${plan.name}, ${plan.description}, ${plan.monthly}, ${plan.yearly},
        ${JSON.stringify(plan.limits)}::jsonb, ${plan.features}::text[], ${index})
    `.execute(db);
  }

  await sql`
    CREATE TABLE public.company_subscriptions (
      company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
      plan_code TEXT NOT NULL REFERENCES public.plans(code),
      status TEXT NOT NULL CHECK (status IN ('trialing', 'active')),
      billing_cycle TEXT NOT NULL DEFAULT 'monthly'
        CHECK (billing_cycle IN ('monthly', 'yearly')),
      current_period_end TIMESTAMPTZ NOT NULL,
      suspended_at TIMESTAMPTZ,
      suspended_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX company_subscriptions_period_idx ON public.company_subscriptions (current_period_end)`.execute(db);

  // Workspaces that predate billing start on the full trial.
  await sql`
    INSERT INTO public.company_subscriptions (company_id, plan_code, status, current_period_end)
    SELECT id, 'professional', 'trialing', now() + interval '14 days'
    FROM public.companies WHERE status <> 'deleted'
    ON CONFLICT DO NOTHING
  `.execute(db);

  await sql`
    CREATE TABLE public.billing_payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
      plan_code TEXT NOT NULL REFERENCES public.plans(code),
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
      amount_bdt INTEGER NOT NULL CHECK (amount_bdt >= 0),
      method TEXT NOT NULL CHECK (method IN ('bkash', 'nagad', 'rocket', 'bank', 'cash')),
      reference TEXT NOT NULL,
      payer_note TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
      review_note TEXT,
      submitted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
      reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX billing_payments_company_idx ON public.billing_payments (company_id, created_at DESC)`.execute(db);
  // One transaction reference can never pay twice; a rejected one may be resubmitted.
  await sql`
    CREATE UNIQUE INDEX billing_payments_reference_uidx
    ON public.billing_payments (method, lower(reference)) WHERE status <> 'rejected'
  `.execute(db);

  await sql`
    CREATE TABLE public.platform_admins (
      user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE TABLE public.platform_audit_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
      company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX platform_audit_logs_created_idx ON public.platform_audit_logs (created_at DESC)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    "platform_audit_logs",
    "platform_admins",
    "billing_payments",
    "company_subscriptions",
    "plans",
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.table(`public.${table}`)}`.execute(db);
  }
}
