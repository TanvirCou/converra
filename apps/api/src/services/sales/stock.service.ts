import type {
  StockInput,
  StockMovement,
  StockOverview,
} from "@converra/shared";
import { sql, type Transaction } from "kysely";
import {
  DHAKA,
  num,
  type SalesContext,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { memberNames } from "./payments.service.js";

/** Numbers as the stock column keeps them. */
const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Bring the stock in line with these orders. Call it in the transaction that
 * changed them, after the change.
 *
 * It compares what each order holds now with what its movements already took,
 * so calling it again changes nothing. Orders from before a product was first
 * counted are left alone: those goods were not in the count.
 */
export async function settleStock(
  trx: Transaction<SalesTables>,
  userId: string | null,
  orderIds: string[],
  options: {
    /** Let the stock go below zero instead of refusing. */
    allowShort?: boolean;
    /** The orders are about to be deleted, so they hold nothing. */
    deleting?: boolean;
  } = {},
): Promise<void> {
  if (orderIds.length === 0) return;
  // Locked in one order, so two orders for the same goods take turns.
  const counted = await trx
    .selectFrom("salesProducts as p")
    .select("p.id")
    .where("p.stockSince", "is not", null)
    .where((eb) =>
      eb.or([
        eb(
          "p.id",
          "in",
          eb
            .selectFrom("salesOrderItems")
            .select("productId")
            .where(sql<boolean>`order_id = ANY(${orderIds}::uuid[])`)
            .where("productId", "is not", null)
            .$castTo<{ productId: string }>(),
        ),
        eb(
          "p.id",
          "in",
          eb
            .selectFrom("salesStockMovements")
            .select("productId")
            .where(sql<boolean>`order_id = ANY(${orderIds}::uuid[])`),
        ),
      ]),
    )
    .orderBy("p.id")
    .forUpdate()
    .execute();
  if (counted.length === 0) return;

  // What the orders hold now, less what their movements took before.
  const held = options.deleting
    ? []
    : await trx
        .selectFrom("salesOrderItems as i")
        .innerJoin("salesOrders as o", "o.id", "i.orderId")
        .innerJoin("salesProducts as p", "p.id", "i.productId")
        .select((eb) => [
          "o.id as orderId",
          "p.id as productId",
          eb.fn.sum<string>("i.quantity").as("quantity"),
        ])
        .where(sql<boolean>`o.id = ANY(${orderIds}::uuid[])`)
        .where("o.status", "not in", ["CANCELLED", "RETURNED"])
        .whereRef("o.createdAt", ">=", "p.stockSince")
        // An order entered late for an earlier day was in the count already.
        .where(
          sql<boolean>`(o.ordered_at IS NULL OR (o.ordered_at AT TIME ZONE ${DHAKA})::date >= (p.stock_since AT TIME ZONE ${DHAKA})::date)`,
        )
        .groupBy(["o.id", "p.id"])
        .execute();
  const taken = await trx
    .selectFrom("salesStockMovements as m")
    .innerJoin("salesOrders as o", "o.id", "m.orderId")
    .innerJoin("salesProducts as p", "p.id", "m.productId")
    .select((eb) => [
      "o.id as orderId",
      "p.id as productId",
      eb.fn.sum<string>("m.quantity").as("quantity"),
    ])
    .where(sql<boolean>`o.id = ANY(${orderIds}::uuid[])`)
    .whereRef("o.createdAt", ">=", "p.stockSince")
    .groupBy(["o.id", "p.id"])
    .execute();
  const changes = new Map<
    string,
    { orderId: string; productId: string; change: number }
  >();
  // Movements are negative where goods left, so both are taken off.
  for (const { orderId, productId, quantity } of [...held, ...taken]) {
    const key = `${orderId} ${productId}`;
    const change = (changes.get(key)?.change ?? 0) - Number(quantity);
    changes.set(key, { orderId, productId, change });
  }

  const short = new Map<string, string>();
  for (const { orderId, productId, change: exact } of changes.values()) {
    const change = round(exact);
    if (change === 0) continue;
    const { name, stockQty } = await trx
      .updateTable("salesProducts")
      .set({ stockQty: sql`stock_qty + ${change}`, updatedAt: new Date() })
      .where("id", "=", productId)
      .returning(["name", "stockQty"])
      .executeTakeFirstOrThrow();
    const after = Number(stockQty);
    if (change < 0 && after < 0) {
      short.set(
        productId,
        `${name} (${Math.max(0, round(after - change))} left)`,
      );
    }
    await trx
      .insertInto("salesStockMovements")
      .values({
        productId,
        kind: "order",
        quantity: change,
        stockAfter: after,
        orderId,
        // The order itself will no longer say why.
        note: options.deleting ? "Order deleted" : null,
        createdBy: userId,
      })
      .execute();
  }
  // Thrown last, so it names everything. The transaction takes it all back.
  if (short.size > 0 && !options.allowShort) {
    throw new SalesError(
      `Not enough in stock: ${[...short.values()].join(", ")}.`,
      409,
      { short: true },
    );
  }
}

async function lockProduct(trx: Transaction<SalesTables>, id: string) {
  const product = await trx
    .selectFrom("salesProducts")
    .select(["name", "stockQty"])
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  if (!product) throw new SalesError("Product not found.", 404);
  return product;
}

export async function changeStock(ctx: SalesContext, input: StockInput) {
  const quantity = round(input.quantity);
  return ctx.db.transaction().execute(async (trx) => {
    const product = await lockProduct(trx, input.productId);
    const before = num(product.stockQty);
    // The form sent again, its answer having been lost.
    const saved = await trx
      .selectFrom("salesStockMovements")
      .select("id")
      .where("id", "=", input.id)
      .executeTakeFirst();
    if (saved) return { success: true, stockQty: before };

    if (input.kind !== "count") {
      if (before === null) {
        throw new SalesError("Count this product first.", 409);
      }
      if (quantity <= 0) throw new SalesError("Enter a quantity.");
      if (input.kind === "lost" && quantity > before) {
        throw new SalesError(
          `Only ${Math.max(0, before)} ${product.name} in stock.`,
        );
      }
    }
    const change =
      input.kind === "count"
        ? round(quantity - (before ?? 0))
        : input.kind === "lost"
          ? -quantity
          : quantity;
    const after = round((before ?? 0) + change);
    await trx
      .updateTable("salesProducts")
      .set({
        stockQty: after,
        updatedAt: new Date(),
        ...(before === null && { stockSince: sql<Date>`clock_timestamp()` }),
      })
      .where("id", "=", input.productId)
      .execute();
    await trx
      .insertInto("salesStockMovements")
      .values({
        id: input.id,
        productId: input.productId,
        kind: input.kind,
        quantity: change,
        stockAfter: after,
        note: text(input.note),
        createdBy: ctx.userId,
      })
      .execute();
    return { success: true, stockQty: after };
  });
}

/** Sell this product without a count again. Its history stays. */
export async function stopCounting(ctx: SalesContext, productId: string) {
  await ctx.db.transaction().execute(async (trx) => {
    await lockProduct(trx, productId);
    await trx
      .updateTable("salesProducts")
      .set({
        stockQty: null,
        stockSince: null,
        lowStockQty: null,
        updatedAt: new Date(),
      })
      .where("id", "=", productId)
      .execute();
  });
  return { success: true };
}

export async function setLowStock(
  ctx: SalesContext,
  productId: string,
  lowStockQty: number | undefined,
) {
  const result = await ctx.db
    .updateTable("salesProducts")
    .set({ lowStockQty: lowStockQty ?? null, updatedAt: new Date() })
    .where("id", "=", productId)
    .where("stockSince", "is not", null)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) {
    throw new SalesError("Count this product first.", 409);
  }
  return { success: true };
}

export async function getStock(ctx: SalesContext): Promise<StockOverview> {
  const rows = await ctx.db
    .selectFrom("salesProducts")
    .select(["id", "name", "unit", "stockQty", "lowStockQty"])
    .where("isActive", "=", true)
    .orderBy("name")
    .execute();
  const counted: StockOverview["counted"] = [];
  const uncounted: StockOverview["uncounted"] = [];
  for (const { id, name, unit, ...row } of rows) {
    const stockQty = num(row.stockQty);
    const lowStockQty = num(row.lowStockQty);
    if (stockQty === null) uncounted.push({ id, name, unit });
    else {
      counted.push({
        id,
        name,
        unit,
        stockQty,
        lowStockQty,
        isLow: stockQty <= (lowStockQty ?? 0),
      });
    }
  }
  counted.sort((a, b) => Number(b.isLow) - Number(a.isLow));
  return { counted, uncounted };
}

const HISTORY = 100;

export async function getStockHistory(
  ctx: SalesContext,
  productId: string,
): Promise<StockMovement[]> {
  const rows = await ctx.db
    .selectFrom("salesStockMovements as m")
    .leftJoin("salesOrders as o", "o.id", "m.orderId")
    .selectAll("m")
    .select("o.externalOrderId")
    .where("m.productId", "=", productId)
    .orderBy("m.createdAt", "desc")
    .limit(HISTORY)
    .execute();
  const names = await memberNames(rows.map((row) => row.createdBy));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    quantity: Number(row.quantity),
    stockAfter: Number(row.stockAfter),
    orderId: row.orderId,
    orderNumber: row.externalOrderId,
    note: row.note,
    by: names.get(row.createdBy ?? "") ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}
