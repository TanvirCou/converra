import {
  type BillingCycle,
  type Database,
  db,
  type PlanLimits,
  type SubscriptionStatus,
} from "@converra/database";
import { type Kysely, sql, type Transaction } from "kysely";
import { env } from "../../lib/env.js";
import { ForbiddenError, PlanLimitError } from "../../lib/errors.js";
import { getSettings } from "./settings.service.js";

type Db = Kysely<Database> | Transaction<Database>;

export const PLAN_FEATURES = [
  "sales",
  "maps",
  "import",
  "courier",
  "broadcasts",
  "ai_agent",
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

const FEATURE_LABELS: Record<PlanFeature, string> = {
  sales: "Sales management",
  maps: "Territory maps",
  import: "Excel and CSV import",
  courier: "Courier integration",
  broadcasts: "Broadcasts",
  ai_agent: "AI replies",
};

const DAY_MS = 86_400_000;
const TRIAL_PLAN = "professional";

/**
 * - `unpaid`: read-only until the first payment; its owner had a trial before
 * - `trialing` / `active`: inside the paid or trial period
 * - `grace`: the period ended recently; everything still works
 * - `expired`: read-only until a payment is approved
 * - `suspended`: closed by a platform operator
 */
export type AccessState =
  | "unpaid"
  | "trialing"
  | "active"
  | "grace"
  | "expired"
  | "suspended";

export interface Entitlements {
  companyId: string;
  planCode: string;
  planName: string;
  state: AccessState;
  canWrite: boolean;
  billingCycle: BillingCycle;
  currentPeriodEnd: Date;
  /** When writes stop if nothing is paid. */
  writesEndAt: Date;
  suspendedReason: string | null;
  limits: PlanLimits;
  features: PlanFeature[];
}

export function resolveAccessState(
  subscription: {
    status: SubscriptionStatus;
    current_period_end: Date;
    suspended_at: Date | null;
  },
  now: Date = new Date(),
  graceDays: number = env.BILLING_GRACE_DAYS,
): AccessState {
  if (subscription.suspended_at) return "suspended";
  if (subscription.status === "unpaid") return "unpaid";
  const end = subscription.current_period_end.getTime();
  if (now.getTime() < end) return subscription.status;
  return now.getTime() < end + graceDays * DAY_MS ? "grace" : "expired";
}

export async function startTrial(
  executor: Db,
  companyId: string,
): Promise<void> {
  const { trialDays } = await getSettings("billing", executor);
  await executor
    .insertInto("company_subscriptions")
    .values({
      company_id: companyId,
      plan_code: TRIAL_PLAN,
      status: "trialing",
      current_period_end: new Date(Date.now() + trialDays * DAY_MS),
    })
    .onConflict((oc) => oc.column("company_id").doNothing())
    .execute();
  await syncConnectionAllowance(executor, companyId);
}

/** Every account gets one free trial, for the first workspace it opens. */
export async function hasTrialLeft(userId: string): Promise<boolean> {
  const user = await db
    .selectFrom("users")
    .select("trial_used_at")
    .where("id", "=", userId)
    .executeTakeFirst();
  return user !== undefined && user.trial_used_at === null;
}

/** Workspaces one account may own that nobody has paid for. */
export const MAX_UNPAID_WORKSPACES = 3;

/**
 * Each workspace makes a database schema, so an account cannot open them
 * without end. The caller owns the transaction.
 */
export async function assertCanOpenWorkspace(
  trx: Transaction<Database>,
  ownerId: string,
): Promise<void> {
  // The lock makes requests sent at the same moment count one another.
  await trx
    .selectFrom("users")
    .select("id")
    .where("id", "=", ownerId)
    .forUpdate()
    .execute();
  const { total } = await trx
    .selectFrom("company_members as m")
    .innerJoin("companies as c", "c.id", "m.company_id")
    .innerJoin("company_subscriptions as s", "s.company_id", "c.id")
    .select((eb) => eb.fn.countAll<string>().as("total"))
    .where("m.user_id", "=", ownerId)
    .where("m.role", "=", "owner")
    .where("c.status", "!=", "deleted")
    .where("s.status", "!=", "active")
    .executeTakeFirstOrThrow();
  if (Number(total) >= MAX_UNPAID_WORKSPACES) {
    throw new PlanLimitError(
      `You already have ${MAX_UNPAID_WORKSPACES} workspaces without a paid plan. Pay for one or delete one to add another.`,
    );
  }
}

/**
 * Start the owner's one trial, or leave the workspace read-only until it is
 * paid for. The caller owns the transaction.
 */
export async function openSubscription(
  trx: Transaction<Database>,
  companyId: string,
  ownerId: string,
): Promise<void> {
  // The update is the claim, so two workspaces opened at once share no trial.
  const claimed = await trx
    .updateTable("users")
    .set({ trial_used_at: new Date() })
    .where("id", "=", ownerId)
    .where("trial_used_at", "is", null)
    .executeTakeFirst();
  if (claimed.numUpdatedRows > 0n) return startTrial(trx, companyId);
  await trx
    .insertInto("company_subscriptions")
    .values({
      company_id: companyId,
      plan_code: TRIAL_PLAN,
      status: "unpaid",
      current_period_end: new Date(),
    })
    .execute();
  await syncConnectionAllowance(trx, companyId);
}

/** Give the trial back when its workspace could not be made. */
export async function returnTrial(
  companyId: string,
  ownerId: string,
): Promise<void> {
  await db
    .updateTable("users")
    .set({ trial_used_at: null })
    .where("id", "=", ownerId)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("company_subscriptions")
          .select("company_id")
          .where("company_id", "=", companyId)
          .where("status", "=", "trialing"),
      ),
    )
    .execute();
}

function readSubscription(executor: Db, companyId: string) {
  return executor
    .selectFrom("company_subscriptions as s")
    .innerJoin("plans as p", "p.code", "s.plan_code")
    .select([
      "s.plan_code",
      "s.status",
      "s.billing_cycle",
      "s.current_period_end",
      "s.suspended_at",
      "s.suspended_reason",
      "p.name as plan_name",
      "p.limits",
      "p.features",
    ])
    .where("s.company_id", "=", companyId)
    .executeTakeFirst();
}

export async function getEntitlements(
  companyId: string,
  executor: Db = db,
): Promise<Entitlements> {
  let row = await readSubscription(executor, companyId);
  if (!row) {
    // A workspace created outside createCompany (seed scripts, fixtures).
    await startTrial(executor, companyId);
    row = await readSubscription(executor, companyId);
    if (!row) throw new Error("Workspace subscription could not be created");
  }
  const state = resolveAccessState(row);
  return {
    companyId,
    planCode: row.plan_code,
    planName: row.plan_name,
    state,
    canWrite: state === "trialing" || state === "active" || state === "grace",
    billingCycle: row.billing_cycle,
    currentPeriodEnd: row.current_period_end,
    writesEndAt: new Date(
      row.current_period_end.getTime() + env.BILLING_GRACE_DAYS * DAY_MS,
    ),
    suspendedReason: row.suspended_reason,
    limits: row.limits as PlanLimits,
    features: row.features as PlanFeature[],
  };
}

export function assertCanWrite(entitlements: Entitlements): void {
  if (entitlements.state === "suspended") {
    throw new ForbiddenError(
      "This workspace is suspended. Contact support to restore access.",
    );
  }
  if (entitlements.state === "unpaid") {
    throw new PlanLimitError(
      "This workspace has no plan yet, so it is read-only. Choose one from Plan & billing.",
    );
  }
  if (!entitlements.canWrite) {
    throw new PlanLimitError(
      "Your subscription has ended, so this workspace is read-only. Renew it from Plan & billing.",
    );
  }
}

/** Belongs to the reader: their own notices, and the token for live updates. */
const PERSONAL_PATH = /^\/api\/(notifications\/.+|realtime\/token)$/;
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Reads need an unsuspended workspace; writes also need a live subscription. */
export async function assertWorkspaceAccess(
  companyId: string,
  method: string,
  path: string,
): Promise<void> {
  const entitlements = await getEntitlements(companyId);
  if (entitlements.state === "suspended") assertCanWrite(entitlements);
  if (READ_METHODS.has(method.toUpperCase())) return;
  if (PERSONAL_PATH.test(path)) return;
  // An owner who stops paying can still close the workspace.
  if (method === "DELETE" && /^\/api\/companies\/[^/]+$/.test(path)) return;
  assertCanWrite(entitlements);
}

export async function assertFeature(
  companyId: string,
  feature: PlanFeature,
  known?: Entitlements,
): Promise<Entitlements> {
  const entitlements = known ?? (await getEntitlements(companyId));
  if (!entitlements.features.includes(feature)) {
    throw new PlanLimitError(
      `${FEATURE_LABELS[feature]} is not included in the ${entitlements.planName} plan. Upgrade to use it.`,
    );
  }
  return entitlements;
}

export async function hasActiveFeature(
  companyId: string,
  feature: PlanFeature,
): Promise<boolean> {
  const entitlements = await getEntitlements(companyId);
  return entitlements.canWrite && entitlements.features.includes(feature);
}

/**
 * Refuse a member beyond the plan. Locks the workspace's subscription row so
 * two invitations accepted together cannot both take the last seat.
 */
export async function assertMemberCapacity(
  executor: Db,
  companyId: string,
  options: { membersOnly?: boolean; excludeInvitedEmail?: string } = {},
): Promise<void> {
  const { limits, planName } = await getEntitlements(companyId, executor);
  if (limits.members === null) return;
  if (options.membersOnly) {
    await executor
      .selectFrom("company_subscriptions")
      .select("company_id")
      .where("company_id", "=", companyId)
      .forUpdate()
      .execute();
  }
  const members = await executor
    .selectFrom("company_members")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("company_id", "=", companyId)
    .executeTakeFirstOrThrow();
  let used = Number(members.count);
  if (!options.membersOnly) {
    const invited = await executor
      .selectFrom("invitations")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("company_id", "=", companyId)
      .where("accepted_at", "is", null)
      .where("expires_at", ">", new Date())
      .$if(Boolean(options.excludeInvitedEmail), (qb) =>
        qb.where(sql`lower(email)`, "!=", options.excludeInvitedEmail ?? ""),
      )
      .executeTakeFirstOrThrow();
    used += Number(invited.count);
  }
  if (used >= limits.members) {
    throw new PlanLimitError(
      `The ${planName} plan includes ${limits.members} team members, and all seats are in use. Upgrade to add more.`,
    );
  }
}

/**
 * Mirror the plan onto `companies.max_whatsapp_connections`. The API checks it
 * when connecting, and the orchestrator stops workers of a company at zero.
 */
export async function syncConnectionAllowance(
  executor: Db,
  companyId?: string,
): Promise<number> {
  const result = await sql`
    UPDATE public.companies c
    SET max_whatsapp_connections = allowance.value, updated_at = now()
    FROM (
      SELECT s.company_id,
        CASE
          WHEN s.suspended_at IS NOT NULL
            OR s.status = 'unpaid'
            OR s.current_period_end + make_interval(days => ${env.BILLING_GRACE_DAYS}::int) <= now()
          THEN 0
          ELSE (p.limits->>'connections')::int
        END AS value
      FROM public.company_subscriptions s
      JOIN public.plans p ON p.code = s.plan_code
      WHERE ${companyId ? sql`s.company_id = ${companyId}` : sql`true`}
    ) allowance
    WHERE c.id = allowance.company_id
      AND c.max_whatsapp_connections IS DISTINCT FROM allowance.value
  `.execute(executor);
  return Number(result.numAffectedRows ?? 0);
}
