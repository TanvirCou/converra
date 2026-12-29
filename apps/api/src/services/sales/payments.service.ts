import { db as publicDb } from "@converra/database";
import {
  type CustomerDues,
  matchesCustomer,
  orderBalance,
  PAYMENT_METHODS,
  PAYMENTS_PAGE_SIZE,
  type PaymentInput,
  type PaymentMethod,
  type PaymentPeriod,
  type PaymentsReceived,
  paymentsPage,
} from "@converra/shared";
import { sql, type Transaction } from "kysely";
import {
  DHAKA,
  num,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";

const signed = sql<string>`sum(CASE kind WHEN 'refund' THEN -amount_bdt ELSE amount_bdt END)`;

/** What was paid on each order that has payments, refunds taken off. */
export const paidTotals = (db: SalesDb) =>
  db
    .selectFrom("salesPayments")
    .select(["orderId", signed.as("paidBdt")])
    .where("voidedAt", "is", null)
    .groupBy("orderId");

/** The balance of a row that carries `paidBdt` from `paidTotals`. */
export const balanceOf = (order: {
  status: string;
  totalAmountBdt: string | null;
  tracksPayment: boolean;
  paidBdt: string | null;
}) =>
  orderBalance({
    status: order.status,
    totalBdt: num(order.totalAmountBdt),
    paidBdt: Number(order.paidBdt ?? 0),
    tracksPayment: order.tracksPayment,
  });

const taka = (amount: number) => `৳${amount.toLocaleString("en-US")}`;
const round = (value: number) => Math.round(value * 100) / 100;

interface Received {
  batchId: string;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  userId: string | null;
  /** Collected by this rider, who has not handed it over yet. */
  riderId?: string | null;
}

/** bKash and the like print a transaction ID in capitals; compare it so. */
const cleanReference = (reference: string | undefined) =>
  text(reference)?.toUpperCase() ?? null;

export const received = (
  ctx: SalesContext,
  batchId: string,
  input: Pick<PaymentInput, "method" | "reference" | "note">,
): Received => ({
  batchId,
  method: input.method,
  reference: cleanReference(input.reference),
  note: text(input.note),
  userId: ctx.userId,
});

/**
 * A customer may show the same transaction ID twice. The lock makes two
 * members entering it at once take turns, so the second is refused.
 */
export async function refuseUsedReference(
  trx: Transaction<SalesTables>,
  companyId: string,
  { method, reference }: Received,
) {
  if (!reference || method === "cash") return;
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`sales-payment:${companyId}:${method}:${reference}`}, 0))`.execute(
    trx,
  );
  const used = await trx
    .selectFrom("salesPayments as p")
    .innerJoin("salesOrders as o", "o.id", "p.orderId")
    .select("o.externalOrderId")
    .where("p.method", "=", method)
    .where("p.reference", "=", reference)
    .where("p.kind", "=", "payment")
    .where("p.voidedAt", "is", null)
    .limit(1)
    .executeTakeFirst();
  if (used) {
    throw new SalesError(
      `${PAYMENT_METHODS[method]} transaction ${reference} is already recorded on order ${used.externalOrderId ?? ""}.`.replace(
        " .",
        ".",
      ),
      409,
    );
  }
}

export async function insertPayment(
  trx: Transaction<SalesTables>,
  orderId: string,
  kind: "payment" | "refund",
  amountBdt: number,
  from: Received,
) {
  await trx
    .insertInto("salesPayments")
    .values({
      batchId: from.batchId,
      orderId,
      kind,
      amountBdt,
      method: from.method,
      reference: from.reference,
      note: from.note,
      createdBy: from.userId,
      riderId: from.riderId ?? null,
    })
    .execute();
}

/** The order, locked, so two payments cannot both fill the same due. */
async function lockOrder(trx: Transaction<SalesTables>, orderId: string) {
  const order = await trx
    .selectFrom("salesOrders")
    .select(["id", "status", "totalAmountBdt", "tracksPayment"])
    .where("id", "=", orderId)
    .forUpdate()
    .executeTakeFirst();
  if (!order) throw new SalesError("Order not found.", 404);
  const paid = await paidTotals(trx)
    .where("orderId", "=", orderId)
    .executeTakeFirst();
  // Recording a payment is what starts the count on an older order.
  return balanceOf({
    ...order,
    tracksPayment: true,
    paidBdt: paid?.paidBdt ?? null,
  });
}

/** Whether this form was saved before, its answer having been lost. */
async function alreadyRecorded(
  trx: Transaction<SalesTables>,
  { id, amountBdt }: Pick<PaymentInput, "id" | "amountBdt">,
) {
  const { saved } = await trx
    .selectFrom("salesPayments")
    .select((eb) => eb.fn.sum<string | null>("amountBdt").as("saved"))
    .where("batchId", "=", id)
    .executeTakeFirstOrThrow();
  if (saved === null) return false;
  if (Number(saved) !== amountBdt) {
    throw new SalesError(
      `${taka(Number(saved))} was already recorded from this form. Reload the page to see it.`,
      409,
    );
  }
  return true;
}

export async function recordPayment(ctx: SalesContext, input: PaymentInput) {
  const from = received(ctx, input.id, input);
  return ctx.db.transaction().execute(async (trx) => {
    const balance = await lockOrder(trx, input.orderId);
    if (await alreadyRecorded(trx, input)) return { success: true };
    if (input.kind === "refund") {
      if (input.amountBdt > balance.paidBdt) {
        throw new SalesError(
          `Only ${taka(balance.paidBdt)} was paid on this order.`,
        );
      }
    } else {
      if (balance.dueBdt === 0) {
        throw new SalesError("Nothing is due on this order.", 409);
      }
      if (input.amountBdt > balance.dueBdt) {
        throw new SalesError(
          `Only ${taka(balance.dueBdt)} is due on this order.`,
        );
      }
      await refuseUsedReference(trx, ctx.companyId, from);
    }
    await insertPayment(trx, input.orderId, input.kind, input.amountBdt, from);
    await trx
      .updateTable("salesOrders")
      .set({ tracksPayment: true, updatedAt: new Date() })
      .where("id", "=", input.orderId)
      .execute();
    return { success: true };
  });
}

/** One payment for several orders of a customer; the oldest is paid first. */
export async function receiveCustomerPayment(
  ctx: SalesContext,
  businessId: string,
  input: Omit<PaymentInput, "orderId" | "kind">,
) {
  const from = received(ctx, input.id, input);
  return ctx.db.transaction().execute(async (trx) => {
    const orders = await trx
      .selectFrom("salesOrders")
      .select(["id", "status", "totalAmountBdt", "tracksPayment"])
      .where("businessId", "=", businessId)
      .where("tracksPayment", "=", true)
      .orderBy(sql`coalesce(ordered_at, created_at)`)
      .orderBy("createdAt")
      .orderBy("id")
      .forUpdate()
      .execute();
    if (await alreadyRecorded(trx, input)) {
      return { success: true, orderCount: 0 };
    }
    const paid = orders.length
      ? await paidTotals(trx)
          .where("orderId", "in", (eb) =>
            eb
              .selectFrom("salesOrders")
              .select("id")
              .where("businessId", "=", businessId),
          )
          .execute()
      : [];
    const paidBdt = new Map(paid.map((row) => [row.orderId, row.paidBdt]));
    const open = orders
      .map((order) => ({
        id: order.id,
        due: balanceOf({ ...order, paidBdt: paidBdt.get(order.id) ?? null })
          .dueBdt,
      }))
      .filter((order) => order.due > 0);
    const due = round(open.reduce((sum, order) => sum + order.due, 0));
    if (input.amountBdt > due) {
      throw new SalesError(
        due === 0
          ? "This customer has nothing due."
          : `This customer owes ${taka(due)} in all.`,
      );
    }
    await refuseUsedReference(trx, ctx.companyId, from);
    let left = input.amountBdt;
    let orderCount = 0;
    for (const order of open) {
      if (left <= 0) break;
      const part = Math.min(left, order.due);
      await insertPayment(trx, order.id, "payment", part, from);
      left = round(left - part);
      orderCount++;
    }
    return { success: true, orderCount };
  });
}

/** Take back an entry made by mistake. It stays on record, struck out. */
export async function voidPayment(ctx: SalesContext, paymentId: string) {
  return ctx.db.transaction().execute(async (trx) => {
    const payment = await trx
      .selectFrom("salesPayments")
      .select(["orderId", "kind", "amountBdt", "voidedAt"])
      .where("id", "=", paymentId)
      .executeTakeFirst();
    if (!payment) throw new SalesError("Payment not found.", 404);
    const balance = await lockOrder(trx, payment.orderId);
    if (
      payment.kind === "payment" &&
      Number(payment.amountBdt) > balance.paidBdt &&
      !payment.voidedAt
    ) {
      throw new SalesError(
        "Part of this payment was refunded. Undo the refund first.",
        409,
      );
    }
    await trx
      .updateTable("salesPayments")
      .set({ voidedAt: new Date(), voidedBy: ctx.userId })
      .where("id", "=", paymentId)
      .where("voidedAt", "is", null)
      .execute();
    return { success: true };
  });
}

/** Deleting an order would delete the record of money that changed hands. */
export async function refuseIfPaid(
  trx: Transaction<SalesTables>,
  where: { orderIds: string[] } | { businessIds: string[] },
) {
  // Wait for a payment being recorded right now, so it is seen below.
  await trx
    .selectFrom("salesOrders")
    .select("id")
    .where((eb) =>
      "orderIds" in where
        ? eb("id", "in", where.orderIds)
        : eb("businessId", "in", where.businessIds),
    )
    .orderBy("id")
    .forUpdate()
    .execute();
  const paid = await trx
    .selectFrom("salesPayments as p")
    .innerJoin("salesOrders as o", "o.id", "p.orderId")
    .select("o.externalOrderId")
    .where("p.voidedAt", "is", null)
    .where((eb) =>
      "orderIds" in where
        ? eb("o.id", "in", where.orderIds)
        : eb("o.businessId", "in", where.businessIds),
    )
    .limit(1)
    .executeTakeFirst();
  if (paid) {
    throw new SalesError(
      `Order ${paid.externalOrderId ?? ""} has payments on it, so it cannot be deleted. ${"orderIds" in where ? "Cancel it" : "Archive the customer"} instead.`,
      409,
    );
  }
}

export async function memberNames(ids: (string | null)[]) {
  const known = [...new Set(ids.filter((id) => id !== null))];
  if (known.length === 0) return new Map<string, string>();
  const users = await publicDb
    .selectFrom("users")
    .select(["id", "name", "email"])
    .where("id", "in", known)
    .execute();
  return new Map(users.map((user) => [user.id, user.name || user.email]));
}

export async function getOrderPayments(db: SalesDb, orderId: string) {
  const rows = await db
    .selectFrom("salesPayments as p")
    .leftJoin("salesRiders as r", "r.id", "p.riderId")
    .selectAll("p")
    .select("r.name as riderName")
    .where("p.orderId", "=", orderId)
    .orderBy("p.createdAt")
    .execute();
  const names = await memberNames(rows.map((row) => row.createdBy));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    amountBdt: Number(row.amountBdt),
    method: row.method,
    reference: row.reference,
    note: row.note,
    recordedBy: row.riderName ?? names.get(row.createdBy ?? "") ?? null,
    createdAt: row.createdAt.toISOString(),
    voided: row.voidedAt !== null,
  }));
}

const PERIOD_START: Record<PaymentPeriod, string> = {
  today: "day",
  week: "week",
  month: "month",
};

/** Money in for a period. */
export async function getPaymentsReceived(
  ctx: SalesContext,
  period: PaymentPeriod,
  page: number,
): Promise<PaymentsReceived> {
  const since = sql<Date>`date_trunc(${PERIOD_START[period]}, now() AT TIME ZONE ${DHAKA}) AT TIME ZONE ${DHAKA}`;
  const [totals, held] = await Promise.all([
    ctx.db
      .selectFrom("salesPayments")
      .select((eb) => [
        "method",
        "kind",
        eb.fn.sum<string>("amountBdt").as("amount"),
        eb.fn.countAll<string>().as("count"),
      ])
      .where("voidedAt", "is", null)
      .where("createdAt", ">=", since)
      .groupBy(["method", "kind"])
      .execute(),
    ctx.db
      .selectFrom("salesPayments")
      .select((eb) => eb.fn.sum<string | null>("amountBdt").as("cash"))
      .where("riderId", "is not", null)
      .where("handedOverAt", "is", null)
      .where("voidedAt", "is", null)
      .executeTakeFirstOrThrow(),
  ]);
  const paymentCount = totals.reduce((sum, row) => sum + Number(row.count), 0);
  const shown = paymentsPage(page, paymentCount);
  const payments = await ctx.db
    .selectFrom("salesPayments as p")
    .innerJoin("salesOrders as o", "o.id", "p.orderId")
    .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
    .leftJoin("salesRiders as r", "r.id", "p.riderId")
    .select([
      "r.name as riderName",
      "p.id",
      "p.kind",
      "p.amountBdt",
      "p.method",
      "p.reference",
      "p.createdAt",
      "p.createdBy",
      "o.id as orderId",
      "o.externalOrderId",
      "b.name as customerName",
    ])
    .where("p.voidedAt", "is", null)
    .where("p.createdAt", ">=", since)
    .orderBy("p.createdAt", "desc")
    // One sum for several orders is saved at the same moment.
    .orderBy("p.id")
    .limit(PAYMENTS_PAGE_SIZE)
    .offset((shown - 1) * PAYMENTS_PAGE_SIZE)
    .execute();

  const names = await memberNames(payments.map((row) => row.createdBy));
  const methods = new Map<
    PaymentMethod,
    { receivedBdt: number; refundedBdt: number }
  >();
  for (const row of totals) {
    const entry = methods.get(row.method) ?? { receivedBdt: 0, refundedBdt: 0 };
    if (row.kind === "payment") entry.receivedBdt = Number(row.amount);
    else entry.refundedBdt = Number(row.amount);
    methods.set(row.method, entry);
  }
  return {
    methods: [...methods].map(([method, sums]) => ({ method, ...sums })),
    payments: payments.map((row) => ({
      id: row.id,
      kind: row.kind,
      amountBdt: Number(row.amountBdt),
      method: row.method,
      reference: row.reference,
      createdAt: row.createdAt.toISOString(),
      recordedBy: row.riderName ?? names.get(row.createdBy ?? "") ?? null,
      orderId: row.orderId,
      orderNumber: row.externalOrderId ?? row.orderId.slice(0, 8),
      customerName: row.customerName,
    })),
    page: shown,
    paymentCount,
    withRidersBdt: Number(held.cash ?? 0),
  };
}

/** Who still owes, of any day. */
export async function getCustomerDues(
  ctx: SalesContext,
  search = "",
  page = 1,
): Promise<CustomerDues> {
  const balances = await ctx.db
    .selectFrom("salesOrders as o")
    .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
    .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id")
    .where("o.tracksPayment", "=", true)
    .select([
      "o.status",
      "o.totalAmountBdt",
      "o.tracksPayment",
      "paid.paidBdt",
      "b.id",
      "b.name",
      "b.phoneRaw",
      sql<Date>`coalesce(o.ordered_at, o.created_at)`.as("at"),
    ])
    // Settled orders are most of them, and add nothing here.
    .where(
      sql<boolean>`coalesce(paid.paid_bdt, 0) <> CASE WHEN o.status IN ('CANCELLED', 'RETURNED') THEN 0 ELSE coalesce(o.total_amount_bdt, 0) END`,
    )
    .execute();
  const customers = new Map<string, CustomerDues["customers"][number]>();
  for (const row of balances) {
    const { dueBdt, refundBdt } = balanceOf(row);
    const customer = customers.get(row.id) ?? {
      businessId: row.id,
      name: row.name,
      phone: row.phoneRaw,
      dueBdt: 0,
      refundBdt: 0,
      orderCount: 0,
      oldestDueAt: null,
    };
    customer.dueBdt = round(customer.dueBdt + dueBdt);
    customer.refundBdt = round(customer.refundBdt + refundBdt);
    if (dueBdt > 0) {
      customer.orderCount++;
      const at = new Date(row.at).toISOString();
      if (!customer.oldestDueAt || at < customer.oldestDueAt) {
        customer.oldestDueAt = at;
      }
    }
    customers.set(row.id, customer);
  }
  const owing = [...customers.values()].sort(
    (a, b) =>
      b.dueBdt - a.dueBdt ||
      b.refundBdt - a.refundBdt ||
      a.businessId.localeCompare(b.businessId),
  );
  const found = search.trim()
    ? owing.filter((customer) => matchesCustomer(search, customer))
    : owing;
  const shown = paymentsPage(page, found.length);
  return {
    totalDueBdt: round(owing.reduce((sum, c) => sum + c.dueBdt, 0)),
    totalRefundBdt: round(owing.reduce((sum, c) => sum + c.refundBdt, 0)),
    page: shown,
    customerCount: found.length,
    customers: found.slice(
      (shown - 1) * PAYMENTS_PAGE_SIZE,
      shown * PAYMENTS_PAGE_SIZE,
    ),
  };
}

/** Give the order the next invoice number, once. */
export async function issueInvoice(ctx: SalesContext, orderId: string) {
  return ctx.db.transaction().execute(async (trx) => {
    const order = await trx
      .selectFrom("salesOrders")
      .select(["invoiceNumber", "status", "totalAmountBdt"])
      .where("id", "=", orderId)
      .forUpdate()
      .executeTakeFirst();
    if (!order) throw new SalesError("Order not found.", 404);
    if (order.invoiceNumber !== null) {
      return { success: true, invoiceNumber: order.invoiceNumber };
    }
    if (order.status === "CANCELLED" || order.status === "RETURNED") {
      throw new SalesError("This order was cancelled or returned.", 409);
    }
    if (!Number(order.totalAmountBdt)) {
      throw new SalesError("Give the order a total before its invoice.");
    }
    const { lastInvoiceNumber } = await trx
      .insertInto("salesSettings")
      .values({ lastInvoiceNumber: 1 })
      .onConflict((oc) =>
        oc.column("id").doUpdateSet({
          lastInvoiceNumber: sql`sales_settings.last_invoice_number + 1`,
        }),
      )
      .returning("lastInvoiceNumber")
      .executeTakeFirstOrThrow();
    await trx
      .updateTable("salesOrders")
      .set({ invoiceNumber: lastInvoiceNumber, invoicedAt: new Date() })
      .where("id", "=", orderId)
      .execute();
    return { success: true, invoiceNumber: lastInvoiceNumber };
  });
}
