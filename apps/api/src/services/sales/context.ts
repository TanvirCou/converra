import type { CamelCaseTables, TenantDatabase } from "@converra/database";
import { CamelCasePlugin, type Kysely, sql, type Transaction } from "kysely";
import { AppError, PlanLimitError } from "../../lib/errors.js";
import type { Entitlements } from "../billing/entitlements.service.js";
import type { MemberPermissions } from "../permission.service.js";
import { getTenantConnection } from "../tenant.service.js";

export type SalesTables = CamelCaseTables<TenantDatabase>;
export type SalesDb = Kysely<SalesTables> | Transaction<SalesTables>;

export interface SalesContext {
  companyId: string;
  /** Null when a courier webhook or the scheduler acts. */
  userId: string | null;
  role: string;
  permissions: MemberPermissions | null;
  entitlements: Entitlements;
  db: Kysely<SalesTables>;
  /** Whether this member may open the given customer's chat. */
  canSeeContact: (contactId: string) => Promise<boolean>;
}

const camelCase = new CamelCasePlugin({ maintainNestedObjectKeys: true });

/** The workspace's own schema, with camelCase columns. */
export function getSalesDb(companyId: string): Kysely<SalesTables> {
  return getTenantConnection(companyId).withPlugin(
    camelCase,
  ) as unknown as Kysely<SalesTables>;
}

/** A refusal the person can act on, with fields the screen may read. */
export class SalesError extends AppError {
  constructor(
    message: string,
    statusCode = 400,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message, statusCode);
    this.name = "SalesError";
  }
}

/**
 * Stop a step inside an action that needs more than the action itself does.
 * The scheduler and the courier's webhook have no member, and may do anything.
 */
export function requireAlso(
  ctx: Pick<SalesContext, "permissions">,
  permission: keyof MemberPermissions,
  message: string,
) {
  if (ctx.permissions && !ctx.permissions[permission]) {
    throw new SalesError(message, 403);
  }
}

export const num = (value: string | number | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

export const text = (value: string | null | undefined) => value?.trim() || null;

/** `%term%` with LIKE wildcards in the term taken literally. */
export const likeTerm = (value: string) =>
  `%${value.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * Bangladesh numbers as `01…`, so +880, 880 and 0 forms compare equal. So does
 * a mobile number whose leading 0 a spreadsheet dropped.
 */
export function normalizePhone(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "").replace(/^00/, "");
  const national = digits.startsWith("880") ? digits.slice(3) : digits;
  return national !== digits || /^1[3-9]\d{8}$/.test(digits)
    ? `0${national.replace(/^0/, "")}`
    : digits;
}

/**
 * For orders as `o`: due by the end of today first, then those without a time,
 * then those for another day. A limited list so leaves out what can wait.
 */
export const dueFirst = sql`
  CASE
    WHEN o.needed_at IS NULL THEN 1
    WHEN left(o.needed_at, 10)
      <= to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') THEN 0
    ELSE 2
  END
`;

export const DHAKA = "Asia/Dhaka";

/**
 * Refuse records beyond the plan. Call inside the transaction that inserts
 * them: the advisory lock makes concurrent inserts count one after another.
 */
export async function reserveQuota(
  trx: Transaction<SalesTables>,
  ctx: Pick<SalesContext, "companyId" | "entitlements">,
  adding: { businesses?: number; orders?: number },
): Promise<void> {
  const { limits, planName } = ctx.entitlements;
  const checkBusinesses = adding.businesses && limits.businesses !== null;
  const checkOrders = adding.orders && limits.ordersPerMonth !== null;
  if (!checkBusinesses && !checkOrders) return;

  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`sales-quota:${ctx.companyId}`}, 0))`.execute(
    trx,
  );
  if (checkBusinesses) {
    const { count } = await trx
      .selectFrom("salesBusinesses")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("isActive", "=", true)
      .executeTakeFirstOrThrow();
    const room = (limits.businesses ?? 0) - Number(count);
    if ((adding.businesses ?? 0) > room) {
      throw new PlanLimitError(
        `The ${planName} plan includes ${limits.businesses} active businesses, and there is room for ${Math.max(0, room)} more. Upgrade the plan or archive businesses you no longer use.`,
      );
    }
  }
  if (checkOrders) {
    const { count } = await trx
      .selectFrom("salesOrders")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where(
        "createdAt",
        ">=",
        sql<Date>`date_trunc('month', now() AT TIME ZONE ${DHAKA}) AT TIME ZONE ${DHAKA}`,
      )
      .executeTakeFirstOrThrow();
    const room = (limits.ordersPerMonth ?? 0) - Number(count);
    if ((adding.orders ?? 0) > room) {
      throw new PlanLimitError(
        `The ${planName} plan includes ${limits.ordersPerMonth} new orders a month, and there is room for ${Math.max(0, room)} more. Upgrade the plan to add these.`,
      );
    }
  }
}
