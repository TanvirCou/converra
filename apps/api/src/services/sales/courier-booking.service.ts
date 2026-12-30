import {
  type CourierBookingInput,
  deliveryNote,
  type OrderCourier,
} from "@converra/shared";
import type { Transaction } from "kysely";
import { createLogger, formatError } from "../../lib/logger.js";
import {
  normalizePhone,
  num,
  type SalesContext,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { writtenAddress } from "./business-address.js";
import { readConfig, readCredentials, steadfast } from "./courier.service.js";
import { balanceOf, paidTotals } from "./payments.service.js";
import { listStages, stageOf } from "./stages.service.js";

const logger = createLogger("CourierBooking");

/** Longer than both requests to the courier may take together. */
const SENDING_MS = 60_000;
/** Steadfast's own limits. */
const MAX_NAME = 100;
const MAX_ADDRESS = 250;

const taka = (amount: number) => `৳${amount.toLocaleString("en-US")}`;
const isSending = (requestedAt: Date) =>
  Date.now() - requestedAt.getTime() < SENDING_MS;

export const courierOf = (order: {
  consignmentId: string | null;
  trackingCode: string | null;
  sourceStatusRaw: string | null;
  codAmount: string | null;
  courierRequestedAt: Date | null;
  courierBookedAt: Date | null;
}): OrderCourier | null => {
  const isBooked = Boolean(order.consignmentId || order.courierBookedAt);
  if (!isBooked && !order.courierRequestedAt) return null;
  return {
    state: isBooked
      ? "booked"
      : order.courierRequestedAt && isSending(order.courierRequestedAt)
        ? "sending"
        : "unsure",
    consignmentId: order.consignmentId,
    trackingCode: order.trackingCode,
    status: order.sourceStatusRaw,
    collectBdt: num(order.codAmount),
  };
};

/** Whether this workspace has connected its courier account. */
export async function getCourierReady(ctx: SalesContext) {
  const config = await readConfig(ctx.db);
  return { ready: Boolean(config?.apiKey && config.secretKey) };
}

async function lockOrder(trx: Transaction<SalesTables>, orderId: string) {
  const order = await trx
    .selectFrom("salesOrders")
    .selectAll()
    .where("id", "=", orderId)
    .forUpdate()
    .executeTakeFirst();
  if (!order) throw new SalesError("Order not found.", 404);
  return order;
}
type Order = Awaited<ReturnType<typeof lockOrder>>;

/** What the courier collects: all that is due, unless told otherwise. */
async function amountToCollect(
  trx: Transaction<SalesTables>,
  order: Order,
  asked: number | undefined,
) {
  const isKnown = order.tracksPayment && order.totalAmountBdt !== null;
  if (!isKnown) {
    if (asked === undefined) {
      throw new SalesError(
        "Enter how much the courier should collect: it is not known what is due on this order.",
      );
    }
    return asked;
  }
  const paid = await paidTotals(trx)
    .where("orderId", "=", order.id)
    .executeTakeFirst();
  const { dueBdt } = balanceOf({ ...order, paidBdt: paid?.paidBdt ?? null });
  if (asked !== undefined && asked > dueBdt) {
    throw new SalesError(
      dueBdt === 0
        ? "Nothing is due on this order, so the courier must collect 0."
        : `Only ${taka(dueBdt)} is due on this order.`,
    );
  }
  return asked ?? dueBdt;
}

/** The order number where Steadfast accepts it, marked from the second on. */
async function newInvoice(trx: Transaction<SalesTables>, order: Order) {
  const number = order.externalOrderId ?? "";
  const base = /^[A-Za-z0-9_-]{1,50}$/.test(number)
    ? number
    : `ORD-${order.id.slice(0, 8)}`;
  const invoice =
    order.courierAttempts > 0 ? `${base}-${order.courierAttempts + 1}` : base;
  // Two sources may have used the same order number.
  const taken = await trx
    .selectFrom("salesOrders")
    .select("id")
    .where("courierInvoice", "=", invoice)
    .where("id", "!=", order.id)
    .executeTakeFirst();
  return taken ? `${invoice}-${order.id.slice(0, 8)}` : invoice;
}

/**
 * Check the order and mark it as asked for, before the courier hears of it.
 * From here on nobody else can send the same order.
 */
async function claim(
  trx: Transaction<SalesTables>,
  orderId: string,
  input: CourierBookingInput,
) {
  const order = await lockOrder(trx, orderId);
  if (order.consignmentId || order.courierBookedAt) {
    throw new SalesError("A courier already has this order.", 409);
  }
  if (order.courierRequestedAt && isSending(order.courierRequestedAt)) {
    throw new SalesError("This order is being sent right now.", 409);
  }
  if (order.status !== "PENDING") {
    throw new SalesError("This order is no longer open.", 409);
  }
  if (order.fulfilment && order.fulfilment !== "delivery") {
    throw new SalesError("The customer does not want this one delivered.");
  }
  if (order.riderStatus === "assigned" || order.riderStatus === "on_way") {
    throw new SalesError(
      "A rider has this order. Take it back from the rider first.",
      409,
    );
  }

  const customer = await trx
    .selectFrom("salesBusinesses")
    .select([
      "name",
      "phoneRaw",
      "address",
      "area",
      "district",
      "coordinateSource",
    ])
    .where("id", "=", order.businessId)
    .executeTakeFirstOrThrow();
  const phone = normalizePhone(
    text(input.phone) ?? order.deliveryPhone ?? customer.phoneRaw,
  );
  if (!/^01\d{9}$/.test(phone)) {
    throw new SalesError(
      phone
        ? "The courier needs an 11-digit mobile number, like 01712345678."
        : "Enter the customer's phone number. The courier needs it.",
    );
  }
  const address =
    text(input.address) ??
    text(order.deliveryAddress) ??
    text(writtenAddress(customer));
  if (!address) {
    throw new SalesError("Enter the address the courier should go to.");
  }
  if (address.length > MAX_ADDRESS) {
    throw new SalesError(
      `Shorten the address: the courier accepts ${MAX_ADDRESS} letters.`,
    );
  }
  const collectBdt = await amountToCollect(trx, order, input.collectBdt);
  const items = await trx
    .selectFrom("salesOrderItems as i")
    .leftJoin("salesProducts as p", "p.id", "i.productId")
    .select(["i.quantity", "i.sourceProductName", "p.name"])
    .where("i.orderId", "=", orderId)
    .orderBy("i.createdAt")
    .execute();

  const isRetry = order.courierRequestedAt !== null;
  const invoice =
    (isRetry && order.courierInvoice) || (await newInvoice(trx, order));
  await trx
    .updateTable("salesOrders")
    .set({
      courierInvoice: invoice,
      courierRequestedAt: new Date(),
      // Until the first request is cleared up, its amount is the one that counts.
      ...(!isRetry && {
        courierAttempts: order.courierAttempts + 1,
        codAmount: collectBdt,
        sourceStatusRaw: null,
      }),
      ...(text(input.phone) && { deliveryPhone: phone }),
      ...(text(input.address) && { deliveryAddress: address }),
      updatedAt: new Date(),
    })
    .where("id", "=", orderId)
    .execute();

  const note = text(input.note ?? deliveryNote(order));
  const contents = items
    .map(
      (item) =>
        `${Number(item.quantity)} x ${item.sourceProductName || item.name || "Item"}`,
    )
    .join(", ");
  return {
    isRetry,
    invoice,
    collectBdt,
    parcel: {
      invoice,
      recipient_name: (text(input.name) ?? customer.name).slice(0, MAX_NAME),
      recipient_phone: phone,
      recipient_address: address,
      cod_amount: collectBdt,
      ...(note && { note: note.slice(0, 500) }),
      ...(contents && { item_description: contents.slice(0, 500) }),
    },
  };
}

type Answer = Awaited<ReturnType<typeof steadfast>>;

const unsure = () =>
  new SalesError(
    "Steadfast did not answer, so it is not known whether it has this parcel. Press “Check with Steadfast” in a moment: it is never sent twice.",
    503,
  );

const refusesKeys = ({ status }: Answer) => status === 401 || status === 403;

/** Whether the courier said no, rather than failing to answer properly. */
function isRefusal({ ok, status, data }: Answer) {
  if (!ok) return status >= 400 && status < 500 && status !== 408;
  const code = Number(data?.status);
  return (code >= 400 && code < 500) || Boolean(data?.errors);
}

/** What the courier said was wrong, on one line. */
function refusalText(data: Answer["data"]) {
  const said = [
    ...Object.values((data?.errors ?? {}) as object).flat(),
    data?.message,
  ].filter((part): part is string => typeof part === "string" && part !== "");
  return said.length > 0
    ? `Steadfast refused the parcel: ${said[0].slice(0, 300)}`
    : "Steadfast refused the parcel. Check the phone number and address.";
}

/** Send an open order to Steadfast. */
export async function bookCourier(
  ctx: SalesContext,
  orderId: string,
  input: CourierBookingInput = {},
) {
  const credentials = readCredentials(ctx.companyId, await readConfig(ctx.db));
  if (!credentials) {
    throw new SalesError("Connect Steadfast in Sales settings first.");
  }
  const claimed = await ctx.db
    .transaction()
    .execute((trx) => claim(trx, orderId, input));
  try {
    return await send(ctx, orderId, credentials, claimed);
  } catch (err) {
    // This try is over, so the next one need not wait for it.
    await ctx.db
      .updateTable("salesOrders")
      .set({ courierRequestedAt: new Date(Date.now() - SENDING_MS) })
      .where("id", "=", orderId)
      .where("courierInvoice", "=", claimed.invoice)
      .where("courierRequestedAt", "is not", null)
      .where("courierBookedAt", "is", null)
      .execute();
    throw err;
  }
}

async function send(
  ctx: SalesContext,
  orderId: string,
  credentials: NonNullable<ReturnType<typeof readCredentials>>,
  { isRetry, invoice, collectBdt, parcel }: Awaited<ReturnType<typeof claim>>,
) {
  const mine = ctx.db
    .updateTable("salesOrders")
    .where("id", "=", orderId)
    .where("courierInvoice", "=", invoice);

  if (isRetry) {
    // The parcel may have arrived although its answer did not.
    const found = await steadfast(
      `/status_by_invoice/${encodeURIComponent(invoice)}`,
      credentials,
    ).catch(() => null);
    if (!found || found.status >= 500 || found.status === 429) throw unsure();
    if (refusesKeys(found)) {
      throw new SalesError("Steadfast no longer accepts the saved keys.");
    }
    const status = String(
      (found.ok && found.data?.delivery_status) || "",
    ).toLowerCase();
    if (status && status !== "unknown") {
      await mine
        .set({ courierBookedAt: new Date(), sourceStatusRaw: status })
        .execute();
      const saved = await finish(ctx, orderId);
      return { success: true, collectBdt: saved, trackingCode: null };
    }
  }

  const answer = await steadfast("/create_order", credentials, parcel).catch(
    (err) => {
      logger.warn(
        { companyId: ctx.companyId, orderId, err: formatError(err) },
        "Steadfast did not answer a booking",
      );
      return null;
    },
  );
  if (!answer) throw unsure();
  const parcelSaved = answer.data?.consignment as
    | Record<string, unknown>
    | undefined;
  if (!answer.ok || !parcelSaved?.consignment_id) {
    if (!isRefusal(answer)) {
      logger.warn(
        { companyId: ctx.companyId, orderId, status: answer.status },
        "Steadfast gave an unclear answer to a booking",
      );
      throw unsure();
    }
    // Nothing was made, so the number stays free for the next try.
    await mine
      .where("courierBookedAt", "is", null)
      .set((eb) => ({
        courierRequestedAt: null,
        courierAttempts: eb("courierAttempts", "-", 1),
        codAmount: null,
      }))
      .execute();
    throw new SalesError(
      refusesKeys(answer)
        ? "Steadfast no longer accepts the saved keys."
        : refusalText(answer.data),
    );
  }

  const trackingCode = parcelSaved.tracking_code
    ? String(parcelSaved.tracking_code)
    : null;
  await mine
    .set((eb) => ({
      consignmentId: String(parcelSaved.consignment_id),
      trackingCode,
      codAmount: collectBdt,
      courierBookedAt: new Date(),
      // A webhook may have been quicker.
      sourceStatusRaw: eb.fn.coalesce(
        "sourceStatusRaw",
        eb.val(String(parcelSaved.status ?? "in_review").toLowerCase()),
      ),
    }))
    .execute();
  await finish(ctx, orderId);
  return { success: true, collectBdt, trackingCode };
}

/** The courier has it: no rider any more, and on to the courier's step. */
async function finish(ctx: SalesContext, orderId: string) {
  return ctx.db.transaction().execute(async (trx) => {
    const order = await lockOrder(trx, orderId);
    const stages = await listStages(trx);
    const at = stages.findIndex(({ id }) => id === stageOf(stages, order)?.id);
    const next = stages.findIndex(
      (stage) =>
        stage.status === "PENDING" &&
        stage.deliveryOnly &&
        /courier/i.test(stage.name),
    );
    await trx
      .updateTable("salesOrders")
      .set({
        riderId: null,
        riderStatus: null,
        riderNote: null,
        riderAt: null,
        updatedAt: new Date(),
        ...(order.status === "PENDING" &&
          next > at && { stageId: stages[next].id }),
      })
      .where("id", "=", orderId)
      .execute();
    return num(order.codAmount);
  });
}

/**
 * The parcel was cancelled at the courier, which has no way to do that from
 * here. The order can then go another way.
 */
export async function releaseCourier(ctx: SalesContext, orderId: string) {
  return ctx.db.transaction().execute(async (trx) => {
    const order = await lockOrder(trx, orderId);
    if (order.status === "COMPLETED" || order.status === "PARTIAL") {
      throw new SalesError("The courier has already delivered this.", 409);
    }
    if (courierOf(order)?.state === "sending") {
      throw new SalesError("This order is being sent right now.", 409);
    }
    await trx
      .updateTable("salesOrders")
      .set({
        consignmentId: null,
        trackingCode: null,
        codAmount: null,
        sourceStatusRaw: null,
        courierRequestedAt: null,
        courierBookedAt: null,
        // Its number is used up, also when it was not sent from here.
        courierAttempts: Math.max(order.courierAttempts, 1),
        updatedAt: new Date(),
      })
      .where("id", "=", orderId)
      .execute();
    return { success: true };
  });
}
