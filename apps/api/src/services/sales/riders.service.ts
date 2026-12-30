import { createHash, randomBytes } from "node:crypto";
import {
  byDue,
  type Deliveries,
  type DeliveryStop,
  type OrderRider,
  type RiderDay,
  type RiderStatus,
} from "@converra/shared";
import { sql, type Transaction } from "kysely";
import {
  DHAKA,
  dueFirst,
  num,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { writtenAddress } from "./business-address.js";
import { balanceOf, insertPayment, paidTotals } from "./payments.service.js";
import { listStages } from "./stages.service.js";

/** What a rider's own page may use: no member is signed in there. */
export type RiderScope = Pick<SalesContext, "companyId" | "db">;

const LISTED = 300;
const taka = (amount: number) => `৳${amount.toLocaleString("en-US")}`;
const roundMoney = (value: number) => Math.round(value * 100) / 100;
const hashSecret = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

/** The rider on an order row that joined `sales_riders` as `r`. */
export const riderOf = (row: {
  riderId: string | null;
  riderName: string | null;
  riderStatus: RiderStatus | null;
  riderNote: string | null;
  riderAt: Date | null;
}): OrderRider | null =>
  row.riderId && row.riderStatus
    ? {
        id: row.riderId,
        name: row.riderName ?? "Rider",
        status: row.riderStatus,
        note: row.riderNote,
        at: row.riderAt?.toISOString() ?? null,
      }
    : null;

// ── Reading ─────────────────────────────────────────────────────────────────

/** Open orders to deliver: one rider's, or every one the shop has. */
async function readStops(
  db: SalesDb,
  riderId?: string,
): Promise<DeliveryStop[]> {
  const orders = await db
    .selectFrom("salesOrders as o")
    .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
    .leftJoin("salesRiders as r", "r.id", "o.riderId")
    .leftJoin(paidTotals(db).as("paid"), "paid.orderId", "o.id")
    .select([
      "o.id",
      "o.externalOrderId",
      "o.status",
      "o.totalAmountBdt",
      "o.tracksPayment",
      "o.deliveryPhone",
      "o.deliveryAddress",
      "o.note",
      "o.neededAt",
      "o.createdAt",
      "o.riderId",
      "o.riderStatus",
      "o.riderNote",
      "o.riderAt",
      "o.courierRequestedAt",
      "r.name as riderName",
      "paid.paidBdt",
      "b.name",
      "b.phoneRaw",
      "b.address",
      "b.area",
      "b.district",
      "b.coordinateSource",
      "b.latitude",
      "b.longitude",
      "b.customLatitude",
      "b.customLongitude",
    ])
    .where("o.status", "=", "PENDING")
    .where((eb) =>
      riderId
        ? eb.and([
            eb("o.riderId", "=", riderId),
            eb("o.riderStatus", "in", ["assigned", "on_way"]),
          ])
        : eb.or([
            eb("o.riderId", "is not", null),
            // Anything with a consignment is the courier's to deliver.
            eb.and([
              eb("o.fulfilment", "=", "delivery"),
              eb("o.consignmentId", "is", null),
              eb("o.courierBookedAt", "is", null),
            ]),
          ]),
    )
    .orderBy(dueFirst)
    .orderBy("o.createdAt", "desc")
    .limit(LISTED)
    .execute();
  if (orders.length === 0) return [];
  const items = await db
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
    .execute();
  const byOrder = Map.groupBy(items, (item) => item.orderId);
  const stops = orders.map((order) => {
    const ownAddress = writtenAddress(order);
    const address = order.deliveryAddress ?? ownAddress;
    const latitude = num(order.customLatitude) ?? num(order.latitude);
    const longitude = num(order.customLongitude) ?? num(order.longitude);
    // The pin is the customer's own place, not where a one-off order goes.
    const isOwnPlace = address === ownAddress;
    return {
      id: order.id,
      orderNumber: order.externalOrderId ?? order.id.slice(0, 8),
      customerName: order.name,
      phone: order.deliveryPhone ?? order.phoneRaw,
      address,
      pin:
        isOwnPlace && latitude !== null && longitude !== null
          ? { latitude, longitude }
          : null,
      items: (byOrder.get(order.id) ?? []).map((item) => ({
        id: item.id,
        name: item.sourceProductName || item.name || "Item",
        quantity: Number(item.quantity),
        note: item.note,
      })),
      note: order.note,
      neededAt: order.neededAt,
      collectBdt: order.tracksPayment ? balanceOf(order).dueBdt : null,
      createdAt: order.createdAt.toISOString(),
      // Reopened after it was delivered, so it needs a rider again.
      rider: order.riderStatus === "delivered" ? null : riderOf(order),
      courierUnsure: order.courierRequestedAt !== null,
    };
  });
  return stops.sort(byDue);
}

const heldCash = (db: SalesDb) =>
  db
    .selectFrom("salesPayments")
    .select((eb) => ["riderId", eb.fn.sum<string>("amountBdt").as("cash")])
    .where("riderId", "is not", null)
    .where("handedOverAt", "is", null)
    .where("voidedAt", "is", null)
    .groupBy("riderId");

const deliveredToday = (db: SalesDb) =>
  db
    .selectFrom("salesOrders")
    .select((eb) => ["riderId", eb.fn.countAll<string>().as("delivered")])
    .where("riderStatus", "=", "delivered")
    .where(
      "riderAt",
      ">=",
      sql<Date>`date_trunc('day', now() AT TIME ZONE ${DHAKA}) AT TIME ZONE ${DHAKA}`,
    )
    .groupBy("riderId");

const readRiders = (db: SalesDb) =>
  db
    .selectFrom("salesRiders as r")
    .leftJoin(heldCash(db).as("held"), "held.riderId", "r.id")
    .leftJoin(deliveredToday(db).as("today"), "today.riderId", "r.id")
    .select([
      "r.id",
      "r.name",
      "r.phone",
      "r.isActive",
      "r.linkHash",
      "held.cash",
      "today.delivered",
    ]);

export async function getDeliveries(ctx: SalesContext): Promise<Deliveries> {
  const [riders, orders] = await Promise.all([
    readRiders(ctx.db).orderBy("r.name").execute(),
    readStops(ctx.db),
  ]);
  return {
    riders: riders.map((rider) => ({
      id: rider.id,
      name: rider.name,
      phone: rider.phone,
      isActive: rider.isActive,
      hasLink: rider.linkHash !== null,
      openCount: orders.filter(
        (order) =>
          order.rider?.id === rider.id && order.rider.status !== "failed",
      ).length,
      deliveredToday: Number(rider.delivered ?? 0),
      cashBdt: Number(rider.cash ?? 0),
    })),
    orders,
  };
}

// ── Riders ──────────────────────────────────────────────────────────────────

export async function saveRider(
  ctx: SalesContext,
  input: { id?: string; name: string; phone?: string },
) {
  const values = { name: input.name.trim(), phone: text(input.phone) };
  if (!input.id) {
    const { id } = await ctx.db
      .insertInto("salesRiders")
      .values(values)
      .returning("id")
      .executeTakeFirstOrThrow();
    return { success: true, riderId: id };
  }
  const result = await ctx.db
    .updateTable("salesRiders")
    .set(values)
    .where("id", "=", input.id)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) {
    throw new SalesError("Rider not found.", 404);
  }
  return { success: true, riderId: input.id };
}

/** A rider who left keeps no link, and may hold neither orders nor cash. */
export async function setRiderActive(
  ctx: SalesContext,
  riderId: string,
  isActive: boolean,
) {
  return ctx.db.transaction().execute(async (trx) => {
    const rider = await lockRider(trx, riderId);
    if (!isActive) {
      const open = await readStops(trx, riderId);
      if (open.length > 0) {
        throw new SalesError(
          `${rider.name} still has ${open.length} open ${open.length === 1 ? "delivery" : "deliveries"}. Give them to someone else first.`,
          409,
        );
      }
      const cash = await cashOf(trx, riderId);
      if (cash > 0) {
        throw new SalesError(
          `${rider.name} still holds ${taka(cash)}. Record that you received it first.`,
          409,
        );
      }
    }
    await trx
      .updateTable("salesRiders")
      .set({ isActive, ...(!isActive && { linkHash: null }) })
      .where("id", "=", riderId)
      .execute();
    return { success: true };
  });
}

/** A new secret for the rider's page. The link given out before stops. */
export async function createRiderLink(ctx: SalesContext, riderId: string) {
  const secret = randomBytes(24).toString("base64url");
  const result = await ctx.db
    .updateTable("salesRiders")
    .set({ linkHash: hashSecret(secret) })
    .where("id", "=", riderId)
    .where("isActive", "=", true)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) {
    throw new SalesError("Rider not found.", 404);
  }
  return { success: true, secret };
}

export function findRiderBySecret(scope: RiderScope, secret: string) {
  return scope.db
    .selectFrom("salesRiders")
    .select(["id", "name"])
    .where("linkHash", "=", hashSecret(secret))
    .where("isActive", "=", true)
    .executeTakeFirst();
}

export async function getRiderDay(
  scope: RiderScope,
  riderId: string,
  shopName: string,
): Promise<RiderDay> {
  const [rider, stops, settings] = await Promise.all([
    readRiders(scope.db).where("r.id", "=", riderId).executeTakeFirstOrThrow(),
    readStops(scope.db, riderId),
    scope.db
      .selectFrom("salesSettings")
      .select("invoiceName")
      .executeTakeFirst(),
  ]);
  return {
    shopName: settings?.invoiceName ?? shopName,
    riderName: rider.name,
    deliveredToday: Number(rider.delivered ?? 0),
    cashBdt: Number(rider.cash ?? 0),
    stops,
  };
}

async function lockRider(trx: Transaction<SalesTables>, id: string) {
  const rider = await trx
    .selectFrom("salesRiders")
    .select(["name", "isActive"])
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  if (!rider) throw new SalesError("Rider not found.", 404);
  return rider;
}

async function cashOf(db: SalesDb, riderId: string) {
  const row = await heldCash(db)
    .where("riderId", "=", riderId)
    .executeTakeFirst();
  return Number(row?.cash ?? 0);
}

/** The shop took the rider's cash, all of it. */
export async function receiveRiderCash(
  ctx: SalesContext,
  riderId: string,
  /** As the member counted it on the screen. */
  amountBdt: number,
) {
  return ctx.db.transaction().execute(async (trx) => {
    const rider = await lockRider(trx, riderId);
    const held = await trx
      .selectFrom("salesPayments")
      .select(["id", "amountBdt"])
      .where("riderId", "=", riderId)
      .where("handedOverAt", "is", null)
      .where("voidedAt", "is", null)
      .orderBy("id")
      .forUpdate()
      .execute();
    // Received a moment ago, by this form or by someone else.
    if (held.length === 0) return { success: true, amountBdt: 0 };
    const cash = roundMoney(
      held.reduce((sum, payment) => sum + Number(payment.amountBdt), 0),
    );
    if (cash !== roundMoney(amountBdt)) {
      throw new SalesError(
        `${rider.name} now holds ${taka(cash)}. Count it again.`,
        409,
      );
    }
    await trx
      .updateTable("salesPayments")
      .set({ handedOverAt: new Date(), handedOverTo: ctx.userId })
      .where(
        "id",
        "in",
        held.map((payment) => payment.id),
      )
      .execute();
    return { success: true, amountBdt: cash };
  });
}

// ── Deliveries ──────────────────────────────────────────────────────────────

async function lockDelivery(trx: Transaction<SalesTables>, orderId: string) {
  const order = await trx
    .selectFrom("salesOrders")
    .select([
      "id",
      "status",
      "stageId",
      "fulfilment",
      "consignmentId",
      "courierRequestedAt",
      "totalAmountBdt",
      "tracksPayment",
      "riderId",
      "riderStatus",
    ])
    .where("id", "=", orderId)
    .forUpdate()
    .executeTakeFirst();
  if (!order) throw new SalesError("Order not found.", 404);
  return order;
}

/** Give an open order to a rider, or take it back with no rider. */
export async function assignRider(
  ctx: SalesContext,
  orderId: string,
  riderId: string | undefined,
) {
  return ctx.db.transaction().execute(async (trx) => {
    const order = await lockDelivery(trx, orderId);
    if (order.status !== "PENDING") {
      throw new SalesError("This order is no longer open.", 409);
    }
    if (riderId) {
      if (order.fulfilment && order.fulfilment !== "delivery") {
        throw new SalesError("The customer does not want this one delivered.");
      }
      if (order.consignmentId || order.courierRequestedAt) {
        throw new SalesError("A courier already has this order.", 409);
      }
      const rider = await lockRider(trx, riderId);
      if (!rider.isActive) {
        throw new SalesError(`${rider.name} no longer delivers for you.`, 409);
      }
    }
    await trx
      .updateTable("salesOrders")
      .set({
        riderId: riderId ?? null,
        riderStatus: riderId ? "assigned" : null,
        riderNote: null,
        riderAt: riderId ? new Date() : null,
        updatedAt: new Date(),
      })
      .where("id", "=", orderId)
      .execute();
    return { success: true };
  });
}

export type DeliveryStep =
  | { step: "start" }
  | { step: "deliver"; cashBdt: number }
  | { step: "fail"; reason?: string };

/**
 * What happened to a delivery, told by the rider or by a member for them. With
 * `riderId`, only that rider's own orders are touched.
 */
export async function updateDelivery(
  scope: RiderScope & { userId?: string | null },
  orderId: string,
  input: DeliveryStep,
  riderId?: string,
) {
  return scope.db.transaction().execute(async (trx) => {
    const order = await lockDelivery(trx, orderId);
    if (!order.riderId || (riderId && order.riderId !== riderId)) {
      throw new SalesError(
        riderId
          ? "This delivery is no longer yours."
          : "Give the order to a rider first.",
        409,
      );
    }
    const target = { start: "on_way", deliver: "delivered", fail: "failed" }[
      input.step
    ] as RiderStatus;
    // Pressed again after the answer got lost.
    if (order.riderStatus === target) return { success: true };
    if (order.status !== "PENDING") {
      throw new SalesError("The shop has closed this order.", 409);
    }
    if (order.riderStatus === "failed" && riderId) {
      throw new SalesError("This delivery is no longer yours.", 409);
    }

    const stages = await listStages(trx);
    let changes: { status?: "COMPLETED"; stageId?: string; note?: string } = {};
    if (input.step === "start") {
      const stage = stages.findLast(
        (s) =>
          s.status === "PENDING" && s.deliveryOnly && !/courier/i.test(s.name),
      );
      changes = { stageId: stage?.id };
    } else if (input.step === "deliver") {
      const cash = roundMoney(input.cashBdt);
      if (cash > 0) {
        const paid = await paidTotals(trx)
          .where("orderId", "=", orderId)
          .executeTakeFirst();
        const { dueBdt } = balanceOf({
          ...order,
          tracksPayment: true,
          paidBdt: paid?.paidBdt ?? null,
        });
        if (cash > dueBdt) {
          throw new SalesError(
            dueBdt === 0
              ? "Nothing is due on this order."
              : `Only ${taka(dueBdt)} is due on this order.`,
          );
        }
        await insertPayment(trx, orderId, "payment", cash, {
          batchId: crypto.randomUUID(),
          method: "cash",
          reference: null,
          note: null,
          userId: scope.userId ?? null,
          riderId: order.riderId,
        });
        await trx
          .updateTable("salesOrders")
          .set({ tracksPayment: true })
          .where("id", "=", orderId)
          .execute();
      }
      changes = {
        status: "COMPLETED",
        stageId: stages.find((s) => s.status === "COMPLETED")?.id,
      };
    } else {
      changes = { note: text(input.reason) ?? undefined };
    }
    await trx
      .updateTable("salesOrders")
      .set({
        riderStatus: target,
        riderNote: changes.note ?? null,
        riderAt: new Date(),
        updatedAt: new Date(),
        ...(changes.status && { status: changes.status }),
        ...(changes.stageId && { stageId: changes.stageId }),
      })
      .where("id", "=", orderId)
      .execute();
    return { success: true };
  });
}
