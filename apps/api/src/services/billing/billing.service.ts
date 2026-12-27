import {
  type BillingCycle,
  type Database,
  db,
  type PaymentMethod,
  type PaymentStatus,
  type PlanLimits,
  type SubscriptionStatus,
} from "@converra/database";
import { sql, type Transaction } from "kysely";
import {
  AppError,
  ConflictError,
  NotFoundError,
  PlanLimitError,
  ValidationError,
} from "../../lib/errors.js";
import { DHAKA, getSalesDb } from "../sales/context.js";
import {
  getEntitlements,
  resolveAccessState,
  syncConnectionAllowance,
} from "./entitlements.service.js";
import { writePlatformAudit } from "./audit.js";
import { getSettings } from "./settings.service.js";

export async function listPlans(options: { includeInactive?: boolean } = {}) {
  const plans = await db
    .selectFrom("plans")
    .selectAll()
    .$if(!options.includeInactive, (qb) => qb.where("is_active", "=", true))
    .orderBy("sort_order")
    .orderBy("price_monthly_bdt")
    .execute();
  return plans.map((plan) => ({
    code: plan.code,
    name: plan.name,
    description: plan.description,
    priceMonthlyBdt: plan.price_monthly_bdt,
    priceYearlyBdt: plan.price_yearly_bdt,
    limits: plan.limits as PlanLimits,
    features: plan.features,
    isActive: plan.is_active,
    isFeatured: plan.is_featured,
    sortOrder: plan.sort_order,
  }));
}

export async function getUsage(companyId: string) {
  const sales = getSalesDb(companyId);
  const [members, businesses, orders, connections] = await Promise.all([
    db
      .selectFrom("company_members")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("company_id", "=", companyId)
      .executeTakeFirstOrThrow(),
    sales
      .selectFrom("salesBusinesses")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("isActive", "=", true)
      .executeTakeFirstOrThrow(),
    sales
      .selectFrom("salesOrders")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where(
        "createdAt",
        ">=",
        sql<Date>`date_trunc('month', now() AT TIME ZONE ${DHAKA}) AT TIME ZONE ${DHAKA}`,
      )
      .executeTakeFirstOrThrow(),
    sales
      .selectFrom("whatsappConnections")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("archivedAt", "is", null)
      .executeTakeFirstOrThrow(),
  ]);
  return {
    members: Number(members.count),
    businesses: Number(businesses.count),
    ordersPerMonth: Number(orders.count),
    connections: Number(connections.count),
  };
}

const formatPayment = (payment: {
  id: string;
  plan_code: string;
  billing_cycle: BillingCycle;
  amount_bdt: number;
  method: PaymentMethod;
  reference: string;
  payer_note: string | null;
  status: PaymentStatus;
  review_note: string | null;
  reviewed_at: Date | null;
  is_test: boolean;
  created_at: Date;
}) => ({
  id: payment.id,
  planCode: payment.plan_code,
  billingCycle: payment.billing_cycle,
  amountBdt: payment.amount_bdt,
  method: payment.method,
  reference: payment.reference,
  payerNote: payment.payer_note,
  status: payment.status,
  reviewNote: payment.review_note,
  reviewedAt: payment.reviewed_at?.toISOString() ?? null,
  isTest: payment.is_test,
  createdAt: payment.created_at.toISOString(),
});

export async function getBillingOverview(companyId: string) {
  const [subscription, usage, plans, payments, settings] = await Promise.all([
    getEntitlements(companyId),
    getUsage(companyId),
    listPlans(),
    db
      .selectFrom("billing_payments")
      .selectAll()
      .where("company_id", "=", companyId)
      .orderBy("created_at", "desc")
      .limit(24)
      .execute(),
    getSettings("payments"),
  ]);
  return {
    subscription,
    usage,
    plans,
    payments: payments.map(formatPayment),
    onlinePayment: settings.gateway,
    customerPaysCharge: settings.customerPaysCharge,
    manualPayments: settings.manualPayments,
    paymentInstructions: settings.instructions,
  };
}

/** The plan and price a workspace is about to pay for, or why it cannot. */
export async function getPayablePlan(
  companyId: string,
  input: { planCode: string; billingCycle: BillingCycle },
) {
  const plan = (await listPlans()).find((p) => p.code === input.planCode);
  if (!plan) throw new ValidationError("That plan is not available.");
  const usage = await getUsage(companyId);
  const { members } = plan.limits;
  if (members !== null && usage.members > members) {
    throw new PlanLimitError(
      `The ${plan.name} plan includes ${members} team members, and you have ${usage.members}. Remove members first, or choose a larger plan.`,
    );
  }
  return {
    plan,
    amountBdt:
      input.billingCycle === "yearly"
        ? plan.priceYearlyBdt
        : plan.priceMonthlyBdt,
  };
}

/** Record a payment the owner says they made. An operator then checks it. */
export async function submitPayment(
  companyId: string,
  userId: string,
  input: {
    planCode: string;
    billingCycle: BillingCycle;
    method: PaymentMethod;
    reference: string;
    payerNote?: string;
  },
) {
  if (!(await getSettings("payments")).manualPayments) {
    throw new AppError("Please pay online.", 400);
  }
  const { plan, amountBdt } = await getPayablePlan(companyId, input);
  try {
    return await db.transaction().execute(async (trx) => {
      await trx
        .selectFrom("company_subscriptions")
        .select("company_id")
        .where("company_id", "=", companyId)
        .forUpdate()
        .execute();
      const pending = await trx
        .selectFrom("billing_payments")
        .select("id")
        .where("company_id", "=", companyId)
        .where("status", "=", "pending")
        .executeTakeFirst();
      if (pending) {
        throw new ConflictError(
          "A payment is already waiting for review. You can send another after it is checked.",
        );
      }
      const payment = await trx
        .insertInto("billing_payments")
        .values({
          company_id: companyId,
          plan_code: plan.code,
          billing_cycle: input.billingCycle,
          amount_bdt: amountBdt,
          method: input.method,
          reference: input.reference.trim(),
          payer_note: input.payerNote?.trim() || null,
          submitted_by: userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return formatPayment(payment);
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ConflictError(
        "This transaction ID was already submitted. Check it and try again.",
      );
    }
    throw error;
  }
}

/** One period later, clamped to the last day of a shorter month. */
export function addPeriod(from: Date, cycle: BillingCycle): Date {
  const months = cycle === "yearly" ? 12 : 1;
  const next = new Date(from);
  next.setUTCMonth(next.getUTCMonth() + months);
  if (next.getUTCDate() !== from.getUTCDate()) next.setUTCDate(0);
  return next;
}

/**
 * When the paid period ends. Renewing the same plan adds to the time left.
 * Changing plan turns unused paid time into its value on the new plan, so
 * nobody loses money by upgrading. Unused trial time is not carried over.
 */
export function nextPeriodEnd(input: {
  now: Date;
  cycle: BillingCycle;
  current: {
    status: SubscriptionStatus;
    periodEnd: Date;
    samePlan: boolean;
    monthlyPrice: number;
  };
  newMonthlyPrice: number;
}): Date {
  const { now, cycle, current } = input;
  const left = current.periodEnd.getTime() - now.getTime();
  if (current.status !== "active" || left <= 0) return addPeriod(now, cycle);
  if (current.samePlan) return addPeriod(current.periodEnd, cycle);
  const credit =
    input.newMonthlyPrice > 0
      ? (left * current.monthlyPrice) / input.newMonthlyPrice
      : 0;
  return new Date(addPeriod(now, cycle).getTime() + credit);
}

/** Put a paid period on a workspace. The caller owns the transaction. */
export async function activateSubscription(
  trx: Transaction<Database>,
  paid: { companyId: string; planCode: string; billingCycle: BillingCycle },
): Promise<void> {
  const now = new Date();
  const current = await trx
    .selectFrom("company_subscriptions as s")
    .innerJoin("plans as p", "p.code", "s.plan_code")
    .select([
      "s.status",
      "s.plan_code",
      "s.current_period_end",
      "p.price_monthly_bdt",
    ])
    .where("s.company_id", "=", paid.companyId)
    .forUpdate("s")
    .executeTakeFirstOrThrow();
  const plan = await trx
    .selectFrom("plans")
    .select("price_monthly_bdt")
    .where("code", "=", paid.planCode)
    .executeTakeFirstOrThrow();
  await trx
    .updateTable("company_subscriptions")
    .set({
      plan_code: paid.planCode,
      billing_cycle: paid.billingCycle,
      status: "active",
      current_period_end: nextPeriodEnd({
        now,
        cycle: paid.billingCycle,
        current: {
          status: current.status,
          periodEnd: current.current_period_end,
          samePlan: current.plan_code === paid.planCode,
          monthlyPrice: current.price_monthly_bdt,
        },
        newMonthlyPrice: plan.price_monthly_bdt,
      }),
      updated_at: now,
    })
    .where("company_id", "=", paid.companyId)
    .execute();
  await syncConnectionAllowance(trx, paid.companyId);
}

export async function reviewPayment(
  paymentId: string,
  reviewerId: string,
  decision: { approve: boolean; note?: string },
) {
  await db.transaction().execute(async (trx) => {
    const payment = await trx
      .selectFrom("billing_payments")
      .selectAll()
      .where("id", "=", paymentId)
      .forUpdate()
      .executeTakeFirst();
    if (!payment) throw new NotFoundError("Payment");
    if (payment.status !== "pending") {
      throw new ConflictError("This payment was already reviewed.");
    }
    const now = new Date();
    await trx
      .updateTable("billing_payments")
      .set({
        status: decision.approve ? "approved" : "rejected",
        review_note: decision.note?.trim() || null,
        reviewed_by: reviewerId,
        reviewed_at: now,
      })
      .where("id", "=", paymentId)
      .execute();

    if (decision.approve) {
      await activateSubscription(trx, {
        companyId: payment.company_id,
        planCode: payment.plan_code,
        billingCycle: payment.billing_cycle,
      });
    }
    await writePlatformAudit(trx, {
      actorId: reviewerId,
      companyId: payment.company_id,
      action: decision.approve ? "payment.approved" : "payment.rejected",
      details: {
        paymentId,
        planCode: payment.plan_code,
        amountBdt: payment.amount_bdt,
        note: decision.note,
      },
    });
  });
}

// ── Platform console ────────────────────────────────────────────────────────

export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const row = await db
    .selectFrom("platform_admins")
    .select("user_id")
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return Boolean(row);
}

export async function getPlatformOverview() {
  const rows = await db
    .selectFrom("company_subscriptions as s")
    .innerJoin("companies as c", "c.id", "s.company_id")
    .innerJoin("plans as p", "p.code", "s.plan_code")
    .select([
      "s.status",
      "s.billing_cycle",
      "s.current_period_end",
      "s.suspended_at",
      "p.price_monthly_bdt",
      "p.price_yearly_bdt",
    ])
    .where("c.status", "=", "active")
    .execute();
  const states = {
    unpaid: 0,
    trialing: 0,
    active: 0,
    grace: 0,
    expired: 0,
    suspended: 0,
  };
  let monthlyRecurringBdt = 0;
  for (const row of rows) {
    const state = resolveAccessState(row);
    states[state]++;
    if (row.status === "active" && (state === "active" || state === "grace")) {
      monthlyRecurringBdt +=
        row.billing_cycle === "yearly"
          ? row.price_yearly_bdt / 12
          : row.price_monthly_bdt;
    }
  }
  const payments = await db
    .selectFrom("billing_payments")
    .select([
      sql<string>`count(*) FILTER (WHERE status = 'pending')`.as("pending"),
      sql<string>`coalesce(sum(amount_bdt) FILTER (WHERE status = 'approved' AND NOT is_test AND reviewed_at >= now() - interval '30 days'), 0)`.as(
        "received",
      ),
    ])
    .executeTakeFirstOrThrow();
  const [totals, months, planCounts] = await Promise.all([
    sql<{ users: string; messages: string; review: string }>`
      SELECT
        (SELECT count(*) FROM public.users) AS users,
        (SELECT count(*) FROM public.contact_messages WHERE handled_at IS NULL) AS messages,
        (SELECT count(*) FROM public.billing_checkouts WHERE status = 'review') AS review
    `.execute(db),
    sql<{ month: string; revenue: string; signups: string }>`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', now() AT TIME ZONE ${DHAKA}) - interval '11 months',
          date_trunc('month', now() AT TIME ZONE ${DHAKA}),
          interval '1 month'
        ) AS start
      )
      SELECT to_char(m.start, 'YYYY-MM') AS month,
        (SELECT coalesce(sum(p.amount_bdt), 0) FROM public.billing_payments p
          WHERE p.status = 'approved' AND NOT p.is_test
            AND p.reviewed_at >= m.start AT TIME ZONE ${DHAKA}
            AND p.reviewed_at < (m.start + interval '1 month') AT TIME ZONE ${DHAKA}) AS revenue,
        (SELECT count(*) FROM public.companies c
          WHERE (c.created_at AT TIME ZONE ${DHAKA}) >= m.start
            AND (c.created_at AT TIME ZONE ${DHAKA}) < m.start + interval '1 month') AS signups
      FROM months m ORDER BY m.start
    `.execute(db),
    db
      .selectFrom("plans as p")
      .leftJoin("company_subscriptions as s", "s.plan_code", "p.code")
      .leftJoin("companies as c", (join) =>
        join.onRef("c.id", "=", "s.company_id").on("c.status", "=", "active"),
      )
      .select((eb) => ["p.name", eb.fn.count<string>("c.id").as("count")])
      .groupBy(["p.code", "p.name", "p.sort_order"])
      .orderBy("p.sort_order")
      .execute(),
  ]);
  return {
    companies: rows.length,
    states,
    users: Number(totals.rows[0].users),
    newMessages: Number(totals.rows[0].messages),
    months: months.rows.map((row) => ({
      month: row.month,
      revenueBdt: Number(row.revenue),
      signups: Number(row.signups),
    })),
    plans: planCounts.map((row) => ({
      name: row.name,
      workspaces: Number(row.count),
    })),
    monthlyRecurringBdt: Math.round(monthlyRecurringBdt),
    pendingPayments: Number(payments.pending) + Number(totals.rows[0].review),
    receivedLast30DaysBdt: Number(payments.received),
  };
}

/** A search word as a literal "contains" pattern. */
export const likeTerm = (value: string) =>
  `%${value.trim().replace(/[\\%_]/g, "\\$&")}%`;

export async function listCompanies(params: {
  q?: string;
  page: number;
  limit: number;
}) {
  let query = db
    .selectFrom("companies as c")
    .innerJoin("company_subscriptions as s", "s.company_id", "c.id")
    .innerJoin("plans as p", "p.code", "s.plan_code")
    .leftJoin(
      (eb) =>
        eb
          .selectFrom("company_members as m")
          .innerJoin("users as mu", "mu.id", "m.user_id")
          .where("m.role", "=", "owner")
          .select((s) => ["m.company_id", s.fn.min("mu.email").as("email")])
          .groupBy("m.company_id")
          .as("u"),
      (join) => join.onRef("u.company_id", "=", "c.id"),
    )
    .where("c.status", "=", "active");
  if (params.q?.trim()) {
    const term = likeTerm(params.q);
    query = query.where((eb) =>
      eb.or([eb("c.name", "ilike", term), eb("u.email", "ilike", term)]),
    );
  }
  const [{ count }, rows] = await Promise.all([
    query
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow(),
    query
      .select((eb) => [
        "c.id",
        "c.name",
        "c.created_at",
        "u.email as owner_email",
        "p.name as plan_name",
        "s.plan_code",
        "s.status",
        "s.billing_cycle",
        "s.current_period_end",
        "s.suspended_at",
        "s.suspended_reason",
        eb
          .selectFrom("company_members as m")
          .select((m) => m.fn.countAll<string>().as("count"))
          .whereRef("m.company_id", "=", "c.id")
          .as("members"),
      ])
      .orderBy("c.created_at", "desc")
      .orderBy("c.id")
      .limit(params.limit)
      .offset((params.page - 1) * params.limit)
      .execute(),
  ]);
  return {
    total: Number(count),
    companies: rows.map((row) => ({
      id: row.id,
      name: row.name,
      ownerEmail: row.owner_email,
      members: Number(row.members ?? 0),
      planCode: row.plan_code,
      planName: row.plan_name,
      billingCycle: row.billing_cycle,
      state: resolveAccessState(row),
      currentPeriodEnd: row.current_period_end.toISOString(),
      suspendedReason: row.suspended_reason,
      createdAt: new Date(row.created_at).toISOString(),
    })),
  };
}

export async function listPayments(params: {
  status?: PaymentStatus;
  q?: string;
  page: number;
  limit: number;
}) {
  let query = db
    .selectFrom("billing_payments as b")
    .innerJoin("companies as c", "c.id", "b.company_id")
    .leftJoin("users as u", "u.id", "b.submitted_by");
  if (params.status) query = query.where("b.status", "=", params.status);
  if (params.q?.trim()) {
    const term = likeTerm(params.q);
    query = query.where((eb) =>
      eb.or([
        eb("c.name", "ilike", term),
        eb("u.email", "ilike", term),
        eb("b.reference", "ilike", term),
      ]),
    );
  }
  const [{ count }, rows] = await Promise.all([
    query
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow(),
    query
      .selectAll("b")
      .select(["c.name as company_name", "u.email as submitted_by_email"])
      .orderBy("b.created_at", "desc")
      .orderBy("b.id")
      .limit(params.limit)
      .offset((params.page - 1) * params.limit)
      .execute(),
  ]);
  return {
    total: Number(count),
    payments: rows.map((row) => ({
      ...formatPayment(row),
      companyId: row.company_id,
      companyName: row.company_name,
      submittedByEmail: row.submitted_by_email,
    })),
  };
}

/** One workspace with its people and recent payments. */
export async function getCompanyDetail(companyId: string) {
  const company = await db
    .selectFrom("companies")
    .select(["id", "name", "created_at"])
    .where("id", "=", companyId)
    .where("status", "=", "active")
    .executeTakeFirst();
  if (!company) throw new NotFoundError("Workspace");
  const [subscription, usage, members, payments] = await Promise.all([
    getEntitlements(companyId),
    getUsage(companyId),
    db
      .selectFrom("company_members as m")
      .innerJoin("users as u", "u.id", "m.user_id")
      .select(["u.id", "u.name", "u.email", "m.role", "m.joined_at"])
      .where("m.company_id", "=", companyId)
      .orderBy("m.joined_at")
      .limit(200)
      .execute(),
    db
      .selectFrom("billing_payments")
      .selectAll()
      .where("company_id", "=", companyId)
      .orderBy("created_at", "desc")
      .limit(20)
      .execute(),
  ]);
  return {
    id: company.id,
    name: company.name,
    createdAt: new Date(company.created_at).toISOString(),
    subscription,
    usage,
    members: members.map((member) => ({
      id: member.id,
      name: member.name,
      email: member.email,
      role: member.role,
      joinedAt: new Date(member.joined_at).toISOString(),
    })),
    payments: payments.map(formatPayment),
  };
}

async function changeSubscription(
  companyId: string,
  actorId: string,
  action: string,
  values: {
    plan_code?: string;
    status?: "active";
    current_period_end?: Date;
    suspended_at?: Date | null;
    suspended_reason?: string | null;
  },
  details: Record<string, unknown>,
) {
  await getEntitlements(companyId);
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable("company_subscriptions")
      .set({ ...values, updated_at: new Date() })
      .where("company_id", "=", companyId)
      .execute();
    await syncConnectionAllowance(trx, companyId);
    await writePlatformAudit(trx, { actorId, companyId, action, details });
  });
}

export async function setSubscription(
  companyId: string,
  actorId: string,
  input: { planCode: string; currentPeriodEnd: Date; note?: string },
) {
  const plan = await db
    .selectFrom("plans")
    .select("code")
    .where("code", "=", input.planCode)
    .executeTakeFirst();
  if (!plan) throw new NotFoundError("Plan");
  await changeSubscription(
    companyId,
    actorId,
    "subscription.changed",
    {
      plan_code: input.planCode,
      status: "active",
      current_period_end: input.currentPeriodEnd,
    },
    { ...input, currentPeriodEnd: input.currentPeriodEnd.toISOString() },
  );
}

export const suspendCompany = (
  companyId: string,
  actorId: string,
  reason: string,
) =>
  changeSubscription(
    companyId,
    actorId,
    "company.suspended",
    { suspended_at: new Date(), suspended_reason: reason },
    { reason },
  );

export const reactivateCompany = (companyId: string, actorId: string) =>
  changeSubscription(
    companyId,
    actorId,
    "company.reactivated",
    { suspended_at: null, suspended_reason: null },
    {},
  );

export interface PlanInput {
  name: string;
  description: string;
  priceMonthlyBdt: number;
  priceYearlyBdt: number;
  limits: PlanLimits;
  features: string[];
  isActive: boolean;
  isFeatured: boolean;
  sortOrder: number;
}

const planValues = (input: PlanInput) => ({
  name: input.name,
  description: input.description,
  price_monthly_bdt: input.priceMonthlyBdt,
  price_yearly_bdt: input.priceYearlyBdt,
  limits: JSON.stringify(input.limits),
  features: input.features,
  is_active: input.isActive,
  is_featured: input.isFeatured,
  sort_order: input.sortOrder,
  updated_at: new Date(),
});

/** Only one plan is highlighted on the pricing page. */
const unfeatureOthers = (trx: Transaction<Database>, code: string) =>
  trx
    .updateTable("plans")
    .set({ is_featured: false })
    .where("code", "!=", code)
    .where("is_featured", "=", true)
    .execute();

export async function createPlan(
  code: string,
  actorId: string,
  input: PlanInput,
) {
  await db.transaction().execute(async (trx) => {
    const created = await trx
      .insertInto("plans")
      .values({ code, ...planValues(input) })
      .onConflict((oc) => oc.column("code").doNothing())
      .returning("code")
      .executeTakeFirst();
    if (!created) throw new ConflictError("A plan with this code exists.");
    if (input.isFeatured) await unfeatureOthers(trx, code);
    await writePlatformAudit(trx, {
      actorId,
      action: "plan.created",
      details: { code, ...input },
    });
  });
}

export async function updatePlan(
  code: string,
  actorId: string,
  input: PlanInput,
) {
  await db.transaction().execute(async (trx) => {
    const result = await trx
      .updateTable("plans")
      .set(planValues(input))
      .where("code", "=", code)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw new NotFoundError("Plan");
    if (input.isFeatured) await unfeatureOthers(trx, code);
    const active = await trx
      .selectFrom("plans")
      .select("code")
      .where("is_active", "=", true)
      .executeTakeFirst();
    if (!active)
      throw new AppError("At least one plan must stay on sale.", 400);
    await syncConnectionAllowance(trx);
    await writePlatformAudit(trx, {
      actorId,
      action: "plan.updated",
      details: { code, ...input },
    });
  });
}

export async function listPlatformAudit(params: {
  page: number;
  limit: number;
}) {
  const [{ count }, rows] = await Promise.all([
    db
      .selectFrom("platform_audit_logs")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow(),
    db
      .selectFrom("platform_audit_logs as a")
      .leftJoin("users as u", "u.id", "a.actor_id")
      .leftJoin("companies as c", "c.id", "a.company_id")
      .selectAll("a")
      .select(["u.email as actor_email", "c.name as company_name"])
      .orderBy("a.created_at", "desc")
      .orderBy("a.id")
      .limit(params.limit)
      .offset((params.page - 1) * params.limit)
      .execute(),
  ]);
  return {
    total: Number(count),
    entries: rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorEmail: row.actor_email,
      companyName: row.company_name,
      details: row.details,
      createdAt: row.created_at.toISOString(),
    })),
  };
}
