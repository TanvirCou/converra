import { randomBytes } from "node:crypto";
import type {
  OrderBoard,
  OrderFilters,
  OrderInput,
  OrderItemInput,
  UpdateOrderInput,
} from "@converra/shared";
import type { Transaction } from "kysely";
import {
  dueFirst,
  likeTerm,
  num,
  reserveQuota,
  type SalesContext,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { writtenAddress } from "./business-address.js";
import { courierOf } from "./courier-booking.service.js";
import {
  balanceOf,
  getOrderPayments,
  paidTotals,
  refuseIfPaid,
} from "./payments.service.js";
import { riderOf } from "./riders.service.js";
import {
  listStages,
  refuseHiddenCancel,
  refuseHiddenEdit,
  stageOf,
} from "./stages.service.js";
import { settleStock } from "./stock.service.js";

export async function getOrders(ctx: SalesContext, params: OrderFilters = {}) {
  let query = ctx.db
    .selectFrom("salesOrders as o")
    .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
    .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id");
  if (params.businessId) {
    query = query.where("o.businessId", "=", params.businessId);
  }
  if (params.status && params.status !== "ALL") {
    query = query.where("o.status", "=", params.status);
  }
  if (params.q?.trim()) {
    const term = likeTerm(params.q.trim());
    query = query.where((eb) =>
      eb.or([
        eb("o.externalOrderId", "ilike", term),
        eb("b.name", "ilike", term),
        eb("b.area", "ilike", term),
      ]),
    );
  }
  const orders = await query
    .select([
      "o.id",
      "o.externalOrderId",
      "o.businessId",
      "o.orderedAt",
      "o.status",
      "o.stageId",
      "o.deliveryFeeBdt",
      "o.source",
      "o.totalAmountBdt",
      "o.tracksPayment",
      "o.neededAt",
      "paid.paidBdt",
      "b.name as businessName",
      "b.area as businessArea",
      "b.district as businessDistrict",
    ])
    .orderBy("o.orderedAt", (ob) => ob.desc().nullsLast())
    .orderBy("o.createdAt", "desc")
    .execute();

  // Lines are read through the same filter, never through a list of ids that
  // could exceed PostgreSQL's parameter limit.
  const items = orders.length
    ? await ctx.db
        .selectFrom("salesOrderItems as i")
        .leftJoin("salesProducts as p", "p.id", "i.productId")
        .where("i.orderId", "in", query.select("o.id"))
        .select([
          "i.id",
          "i.orderId",
          "i.productId",
          "i.quantity",
          "i.unitPriceBdt",
          "i.sourceProductName",
          "i.choices",
          "i.note",
          "p.name as productName",
        ])
        .orderBy("i.createdAt")
        .execute()
    : [];
  const stages = await listStages(ctx.db);
  const byOrder = Map.groupBy(items, (item) => item.orderId);

  return orders.map((o) => {
    const lines = byOrder.get(o.id) ?? [];
    return {
      id: o.id,
      externalOrderId: o.externalOrderId,
      businessId: o.businessId,
      businessName: o.businessName,
      businessArea: o.businessArea || o.businessDistrict || "Unspecified",
      orderedAt: o.orderedAt?.toISOString() ?? null,
      status: o.status,
      stage: stageOf(stages, o),
      deliveryFeeBdt: Number(o.deliveryFeeBdt),
      source: o.source,
      itemCount: lines.length,
      totalBdt: num(o.totalAmountBdt),
      balance: balanceOf(o),
      neededAt: o.neededAt,
      items: lines.map((i) => ({
        id: i.id,
        productId: i.productId,
        name: i.sourceProductName || i.productName || "Item",
        quantity: Number(i.quantity),
        unitPriceBdt: Number(i.unitPriceBdt),
        choices: i.choices,
        note: i.note,
      })),
    };
  });
}

const BOARD_LIMIT = 100;

/** Orders still being worked on, for the kitchen or packing screen. */
export async function getOrderBoard(ctx: SalesContext): Promise<OrderBoard> {
  const open = ctx.db
    .selectFrom("salesOrders as o")
    .where("o.status", "=", "PENDING");
  const [orders, { total }, stages] = await Promise.all([
    open
      .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
      .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id")
      .leftJoin("salesRiders as r", "r.id", "o.riderId")
      .select([
        "r.name as riderName",
        "o.riderId",
        "o.riderStatus",
        "o.riderNote",
        "o.riderAt",
        "o.totalAmountBdt",
        "o.tracksPayment",
        "paid.paidBdt",
        "o.id",
        "o.externalOrderId",
        "o.contactId",
        "o.status",
        "o.stageId",
        "o.fulfilment",
        "o.tableName",
        "o.note",
        "o.neededAt",
        "o.createdAt",
        "b.name as customerName",
      ])
      .orderBy(dueFirst)
      .orderBy("o.createdAt", "desc")
      .limit(BOARD_LIMIT)
      .execute(),
    open
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow(),
    listStages(ctx.db),
  ]);
  const items = orders.length
    ? await ctx.db
        .selectFrom("salesOrderItems as i")
        .leftJoin("salesProducts as p", "p.id", "i.productId")
        .select([
          "i.id",
          "i.orderId",
          "i.quantity",
          "i.sourceProductName",
          "i.note",
          "p.name",
        ])
        .where(
          "i.orderId",
          "in",
          orders.map((order) => order.id),
        )
        .orderBy("i.createdAt")
        .execute()
    : [];
  const byOrder = Map.groupBy(items, (item) => item.orderId);
  return {
    total: Number(total),
    orders: orders.map((order) => ({
      id: order.id,
      orderNumber: order.externalOrderId ?? order.id.slice(0, 8),
      customerName: order.customerName,
      contactId: order.contactId,
      status: order.status,
      stage: stageOf(stages, order),
      fulfilment: order.fulfilment,
      tableName: order.tableName,
      note: order.note,
      createdAt: order.createdAt.toISOString(),
      neededAt: order.neededAt,
      items: (byOrder.get(order.id) ?? []).map((item) => ({
        id: item.id,
        name: item.sourceProductName || item.name || "Item",
        quantity: Number(item.quantity),
        note: item.note,
      })),
      balance: balanceOf(order),
      rider: riderOf(order),
    })),
  };
}

export async function getOrder(ctx: SalesContext, id: string) {
  const order = await ctx.db
    .selectFrom("salesOrders as o")
    .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id")
    .leftJoin("salesRiders as r", "r.id", "o.riderId")
    .selectAll("o")
    .select(["paid.paidBdt", "r.name as riderName"])
    .where("o.id", "=", id)
    .executeTakeFirst();
  if (!order) return null;
  const [business, items, stages, payments] = await Promise.all([
    ctx.db
      .selectFrom("salesBusinesses")
      .selectAll()
      .where("id", "=", order.businessId)
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom("salesOrderItems as i")
      .leftJoin("salesProducts as p", "p.id", "i.productId")
      .selectAll("i")
      .select(["p.name as productName", "p.sku as productSku"])
      .where("i.orderId", "=", id)
      .orderBy("i.createdAt")
      .execute(),
    listStages(ctx.db),
    getOrderPayments(ctx.db, id),
  ]);
  return {
    id: order.id,
    externalOrderId: order.externalOrderId,
    businessId: order.businessId,
    business: {
      id: business.id,
      name: business.name,
      category: business.category,
      area: business.area,
      district: business.district,
      address: writtenAddress(business),
      phoneRaw: business.phoneRaw,
      contactName: business.contactName,
      latitude: num(business.latitude),
      longitude: num(business.longitude),
      osmLatitude: num(business.osmLatitude),
      osmLongitude: num(business.osmLongitude),
      osmFormattedAddress: business.osmFormattedAddress,
    },
    orderedAt: order.orderedAt?.toISOString() ?? null,
    status: order.status,
    stage: stageOf(stages, order),
    fulfilment: order.fulfilment,
    tableName: order.tableName,
    deliveryPhone: order.deliveryPhone,
    deliveryAddress: order.deliveryAddress,
    deliveryFeeBdt: Number(order.deliveryFeeBdt),
    note: order.note,
    neededAt: order.neededAt,
    rider: riderOf(order),
    source: order.source,
    consignmentId: order.consignmentId,
    trackingCode: order.trackingCode,
    courier: courierOf(order),
    items: items.map((i) => ({
      id: i.id,
      productId: i.productId,
      sourceProductName: i.sourceProductName,
      productName: i.productName ?? undefined,
      productSku: i.productSku,
      quantity: Number(i.quantity),
      unitPriceBdt: Number(i.unitPriceBdt),
      lineTotal: Number(i.quantity) * Number(i.unitPriceBdt),
      choices: i.choices,
      note: i.note,
    })),
    totalBdt: num(order.totalAmountBdt),
    balance: balanceOf(order),
    payments,
    invoiceNumber: order.invoiceNumber,
    invoicedAt: order.invoicedAt?.toISOString() ?? null,
  };
}

export const lineTotal = (
  items: Pick<OrderItemInput, "quantity" | "unitPriceBdt">[],
) =>
  Math.round(
    items.reduce((sum, i) => sum + i.quantity * i.unitPriceBdt, 0) * 100,
  ) / 100;

export async function insertItems(
  trx: Transaction<SalesTables>,
  orderId: string,
  items: OrderItemInput[],
) {
  if (items.length === 0) return;
  // A moment apart, so that they are read back in the order they were written.
  const start = Date.now();
  await trx
    .insertInto("salesOrderItems")
    .values(
      items.map((item, i) => ({
        createdAt: new Date(start + i),
        orderId,
        productId: item.productId || null,
        sourceProductName: text(item.sourceProductName),
        quantity: item.quantity,
        unitPriceBdt: item.unitPriceBdt,
        choices: JSON.stringify(item.choices ?? []),
        note: text(item.note),
      })),
    )
    .execute();
}

export const newOrderNumber = () =>
  `ORD-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString("hex").toUpperCase()}`;

export async function createOrder(ctx: SalesContext, data: OrderInput) {
  refuseHiddenEdit(ctx, data.status);
  const items = data.items.filter((item) => item.quantity > 0);
  if (items.length === 0) {
    throw new SalesError("At least one order line item is required.");
  }
  const business = await ctx.db
    .selectFrom("salesBusinesses")
    .select(["name", "isActive"])
    .where("id", "=", data.businessId)
    .executeTakeFirst();
  if (!business) throw new SalesError("Selected business not found.", 404);
  if (!business.isActive) {
    throw new SalesError(
      `Cannot record order: "${business.name}" is archived. Please restore the business first.`,
      409,
    );
  }
  return ctx.db.transaction().execute(async (trx) => {
    await reserveQuota(trx, ctx, { orders: 1 });
    const { id } = await trx
      .insertInto("salesOrders")
      .values({
        businessId: data.businessId,
        orderedAt: data.orderedAt ? new Date(data.orderedAt) : null,
        status: data.status ?? "PENDING",
        source: text(data.source) ?? "manual",
        externalOrderId: text(data.externalOrderId) ?? newOrderNumber(),
        totalAmountBdt: lineTotal(items),
        tracksPayment: true,
        createdBy: ctx.userId,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await insertItems(trx, id, items);
    await settleStock(trx, ctx.userId, [id], data);
    return { success: true, orderId: id };
  });
}

export async function updateOrder(ctx: SalesContext, data: UpdateOrderInput) {
  const items = (data.items ?? []).filter((item) => item.quantity > 0);
  const direct = data.isDirectTotal ?? items.length === 0;

  return ctx.db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("salesOrders")
      .select(["status", "externalOrderId", "totalAmountBdt", "deliveryFeeBdt"])
      .where("id", "=", data.id)
      .forUpdate()
      .executeTakeFirst();
    if (!existing) throw new SalesError("Order not found.", 404);
    if (data.status && data.status !== existing.status) {
      refuseHiddenCancel(ctx, data.status);
    }
    await trx
      .updateTable("salesOrders")
      .set({
        orderedAt: data.orderedAt ? new Date(data.orderedAt) : null,
        status: data.status ?? existing.status,
        externalOrderId: text(data.externalOrderId) ?? existing.externalOrderId,
        totalAmountBdt: direct
          ? (data.totalAmountBdt ?? existing.totalAmountBdt)
          : lineTotal([
              ...items,
              { quantity: 1, unitPriceBdt: Number(existing.deliveryFeeBdt) },
            ]),
        ...(data.neededAt !== undefined && { neededAt: data.neededAt }),
        updatedAt: new Date(),
      })
      .where("id", "=", data.id)
      .execute();
    await trx
      .deleteFrom("salesOrderItems")
      .where("orderId", "=", data.id)
      .execute();
    if (!direct) await insertItems(trx, data.id, items);
    await settleStock(trx, ctx.userId, [data.id], data);
    return { success: true };
  });
}

export async function cancelOrder(ctx: SalesContext, id: string) {
  return ctx.db.transaction().execute(async (trx) => {
    const result = await trx
      .updateTable("salesOrders")
      .set({ status: "CANCELLED", updatedAt: new Date() })
      .where("id", "=", id)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      throw new SalesError("Order not found.", 404);
    }
    await settleStock(trx, ctx.userId, [id]);
    return { success: true };
  });
}

/** Permanently delete orders; their lines go with them. */
export async function bulkDeleteOrders(ctx: SalesContext, ids: string[]) {
  const result = await ctx.db.transaction().execute(async (trx) => {
    await refuseIfPaid(trx, { orderIds: ids });
    await settleStock(trx, ctx.userId, ids, { deleting: true });
    return trx
      .deleteFrom("salesOrders")
      .where("id", "in", ids)
      .executeTakeFirst();
  });
  if (result.numDeletedRows === 0n) {
    throw new SalesError("Order not found.", 404);
  }
  return { success: true, count: Number(result.numDeletedRows) };
}
