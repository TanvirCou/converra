import type {
  DashboardKPIData,
  DistrictSalesItem,
  SalesToday,
} from "@converra/shared";
import { sql } from "kysely";
import { DHAKA, type SalesContext } from "./context.js";
import { getOrderDrafts } from "./order-drafts.service.js";
import { getPaymentsOverview } from "./payments.service.js";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

/** Only completed orders count as revenue. */
const completedRevenue = sql<string>`coalesce(sum(total_amount_bdt) FILTER (WHERE status = 'COMPLETED'), 0)`;

export async function getDashboardKPIs(
  ctx: SalesContext,
): Promise<DashboardKPIData> {
  const seesMoney = ctx.permissions?.can_view_revenue ?? false;
  const money = (value: string | number | null) =>
    seesMoney ? Number(value ?? 0) : 0;
  const { db } = ctx;

  const [businesses, products, statuses, months, districts, recent] =
    await Promise.all([
      db
        .selectFrom("salesBusinesses as b")
        .where("b.isActive", "=", true)
        .select((eb) => [
          eb.fn.countAll<string>().as("total"),
          sql<string>`count(*) FILTER (WHERE latitude IS NULL OR longitude IS NULL)`.as(
            "unlocated",
          ),
          eb.fn
            .countAll<string>()
            .filterWhere((f) =>
              f.exists(
                f
                  .selectFrom("salesOrders as o")
                  .select("o.id")
                  .whereRef("o.businessId", "=", "b.id"),
              ),
            )
            .as("ordering"),
        ])
        .executeTakeFirstOrThrow(),
      db
        .selectFrom("salesProducts")
        .where("isActive", "=", true)
        .select((eb) => eb.fn.countAll<string>().as("total"))
        .executeTakeFirstOrThrow(),
      db
        .selectFrom("salesOrders")
        .select((eb) => [
          "status",
          eb.fn.countAll<string>().as("count"),
          eb.fn.sum<string | null>("totalAmountBdt").as("revenue"),
        ])
        .groupBy("status")
        .execute(),
      db
        .selectFrom("salesOrders")
        .where("orderedAt", "is not", null)
        .select((eb) => [
          sql<string>`to_char(ordered_at AT TIME ZONE ${sql.lit(DHAKA)}, 'YYYY-MM')`.as(
            "month",
          ),
          eb.fn.countAll<string>().as("count"),
          completedRevenue.as("revenue"),
        ])
        .groupBy("month")
        .orderBy("month", "desc")
        .limit(12)
        .execute(),
      db
        .selectFrom("salesOrders as o")
        .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
        .select((eb) => [
          sql<string>`coalesce(nullif(trim(b.district), ''), 'Other')`.as(
            "districtName",
          ),
          eb.fn.countAll<string>().as("count"),
          completedRevenue.as("revenue"),
        ])
        .groupBy("districtName")
        .execute(),
      db
        .selectFrom("salesOrders as o")
        .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
        .select((eb) => [
          "o.id",
          "o.externalOrderId",
          "o.orderedAt",
          "o.status",
          "o.totalAmountBdt",
          "b.name",
          "b.area",
          "b.district",
          eb
            .selectFrom("salesOrderItems as i")
            .select((s) => s.fn.countAll<string>().as("count"))
            .whereRef("i.orderId", "=", "o.id")
            .as("itemCount"),
        ])
        .orderBy("o.orderedAt", (ob) => ob.desc().nullsLast())
        .orderBy("o.createdAt", "desc")
        .limit(5)
        .execute(),
    ]);

  const statusRow = (status: string) =>
    statuses.find((row) => row.status === status);
  const totalOrders = statuses.reduce((sum, row) => sum + Number(row.count), 0);
  const completed = statusRow("COMPLETED");
  const completedOrdersCount = Number(completed?.count ?? 0);
  const totalRevenue = money(completed?.revenue ?? 0);

  const ranked = districts
    .map((row) => ({
      district: row.districtName,
      revenue: money(row.revenue),
      orders: Number(row.count),
    }))
    .sort((a, b) => (seesMoney ? b.revenue - a.revenue : b.orders - a.orders));
  const rest = ranked.slice(7);
  const others = {
    district: "Others",
    revenue: rest.reduce((sum, d) => sum + d.revenue, 0),
    orders: rest.reduce((sum, d) => sum + d.orders, 0),
  };
  const districtSales: DistrictSalesItem[] = [
    ...ranked.slice(0, 7),
    ...((seesMoney ? others.revenue : others.orders) > 0 ? [others] : []),
  ].map((d) => ({
    ...d,
    percentage: seesMoney
      ? share(d.revenue, totalRevenue)
      : share(d.orders, totalOrders),
  }));

  const shownStatuses = new Set([
    "COMPLETED",
    "PENDING",
    "CANCELLED",
    ...statuses.map((row) => row.status),
  ]);
  const totalBusinesses = Number(businesses.total);
  const greenBusinesses = Number(businesses.ordering);

  return {
    isAdmin: seesMoney,
    userRole: ctx.role,
    totalBusinesses,
    totalProducts: Number(products.total),
    totalOrders,
    completedOrdersCount,
    pendingRevenue: money(statusRow("PENDING")?.revenue ?? 0),
    totalRevenue,
    avgOrderValue:
      completedOrdersCount > 0
        ? Math.round(totalRevenue / completedOrdersCount)
        : 0,
    greenBusinesses,
    redBusinesses: totalBusinesses - greenBusinesses,
    unlocatedBusinesses: Number(businesses.unlocated),
    monthlyTrend: months.reverse().map((row) => {
      const [year, month] = row.month.split("-");
      return {
        key: row.month,
        label: `${MONTHS[Number(month) - 1]} '${year.slice(2)}`,
        revenue: money(row.revenue),
        orders: Number(row.count),
      };
    }),
    districtSales,
    statusBreakdown: [...shownStatuses].map((status) => {
      const count = Number(statusRow(status)?.count ?? 0);
      return {
        status,
        count,
        revenue: money(statusRow(status)?.revenue ?? 0),
        percentage: share(count, totalOrders),
      };
    }),
    recentOrders: recent.map((o) => ({
      id: o.id,
      externalOrderId: o.externalOrderId,
      businessName: o.name,
      businessArea: o.area || o.district || "Unspecified",
      orderedAt: o.orderedAt?.toISOString() ?? null,
      status: o.status,
      itemCount: Number(o.itemCount ?? 0),
      totalBdt: money(o.totalAmountBdt),
    })),
  };
}

/** Dues and AI orders come from their own pages' reads, so they always agree. */
export async function getSalesToday(ctx: SalesContext): Promise<SalesToday> {
  const { can_view_revenue, can_add_orders } = ctx.permissions ?? {};
  const [orders, payments, drafts] = await Promise.all([
    ctx.db
      .selectFrom("salesOrders")
      .select([
        sql<string>`count(*) FILTER (WHERE status = 'PENDING')`.as("open"),
        sql<string>`coalesce(sum(total_amount_bdt) FILTER (
          WHERE status NOT IN ('CANCELLED', 'RETURNED')
          AND (coalesce(ordered_at, created_at) AT TIME ZONE ${sql.lit(DHAKA)})::date = (now() AT TIME ZONE ${sql.lit(DHAKA)})::date
        ), 0)`.as("soldToday"),
      ])
      .executeTakeFirstOrThrow(),
    can_view_revenue ? getPaymentsOverview(ctx, "today") : null,
    can_add_orders ? getOrderDrafts(ctx) : null,
  ]);
  return {
    soldTodayBdt: can_view_revenue ? Number(orders.soldToday) : null,
    openOrders: Number(orders.open),
    dueBdt: payments?.totalDueBdt ?? null,
    aiOrders: drafts?.open.length ?? null,
  };
}
