import { db as publicDb } from "@converra/database";
import type { InvoiceChoice } from "@converra/shared";
import { createLogger, formatError } from "../../lib/logger.js";
import { sniffMediaType } from "../../lib/media-sniff.js";
import { readMediaObject } from "../../lib/storage.js";
import {
  findContactBusiness,
  getBusinessChat,
  readContact,
} from "./chat-link.service.js";
import { num, type SalesContext, SalesError } from "./context.js";
import { balanceOf, paidTotals } from "./payments.service.js";

const logger = createLogger("SalesInvoices");
const RECENT = 20;

/**
 * The workspace's logo itself. A link would not do: a browser may not copy a
 * picture from storage into the invoice it draws. An invoice without its logo
 * is still a good one, so a failing storage only leaves it out.
 */
export async function getInvoiceLogo(
  ctx: Pick<SalesContext, "companyId">,
): Promise<{ dataUrl: string | null }> {
  const company = await publicDb
    .selectFrom("companies")
    .select("logo_key")
    .where("id", "=", ctx.companyId)
    .executeTakeFirst();
  if (!company?.logo_key) return { dataUrl: null };
  try {
    const data = await readMediaObject(company.logo_key);
    const type = sniffMediaType(data)?.mimeType;
    if (!type) throw new Error("The stored logo is unreadable");
    return { dataUrl: `data:${type};base64,${data.toString("base64")}` };
  } catch (error) {
    logger.error({ err: formatError(error) }, "Invoice logo read failed");
    return { dataUrl: null };
  }
}

/**
 * The orders of this chat's customer that have or can get an invoice, the
 * newest first. With `orderId` only that one, and only if it is theirs.
 */
export async function getContactInvoices(
  ctx: SalesContext,
  contactId: string,
  orderId?: string,
): Promise<InvoiceChoice[]> {
  const contact = await readContact(ctx, contactId);
  const business = await findContactBusiness(ctx.db, contact);
  const orders = await ctx.db
    .selectFrom("salesOrders as o")
    .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id")
    .select([
      "o.id",
      "o.externalOrderId",
      "o.orderedAt",
      "o.status",
      "o.totalAmountBdt",
      "o.tracksPayment",
      "o.invoiceNumber",
      "paid.paidBdt",
    ])
    .where((eb) =>
      eb.or([
        eb("o.contactId", "=", contactId),
        ...(business ? [eb("o.businessId", "=", business.id)] : []),
      ]),
    )
    .where((eb) =>
      eb.or([
        eb("o.invoiceNumber", "is not", null),
        eb.and([
          eb("o.totalAmountBdt", ">", "0"),
          eb("o.status", "not in", ["CANCELLED", "RETURNED"]),
        ]),
      ]),
    )
    .$if(orderId !== undefined, (qb) => qb.where("o.id", "=", orderId ?? ""))
    .orderBy("o.orderedAt", (ob) => ob.desc().nullsLast())
    .orderBy("o.createdAt", "desc")
    .limit(RECENT)
    .execute();
  return orders.map((order) => ({
    id: order.id,
    orderNumber: order.externalOrderId ?? order.id.slice(0, 8),
    orderedAt: order.orderedAt?.toISOString() ?? null,
    totalBdt: num(order.totalAmountBdt),
    invoiceNumber: order.invoiceNumber,
    balance: balanceOf(order),
  }));
}

/** The chat an order's invoice goes to, or null when this member sees none. */
export async function getOrderChat(
  ctx: SalesContext,
  orderId: string,
): Promise<{ contactId: string | null }> {
  const order = await ctx.db
    .selectFrom("salesOrders as o")
    .leftJoin("contacts as c", "c.id", "o.contactId")
    .select(["o.businessId", "o.contactId", "c.mergedIntoContactId"])
    .where("o.id", "=", orderId)
    .executeTakeFirst();
  if (!order) throw new SalesError("Order not found.", 404);
  // The chat the order was taken in comes before any other of this customer.
  const contactId = order.mergedIntoContactId ?? order.contactId;
  if (contactId && (await ctx.canSeeContact(contactId))) return { contactId };
  return getBusinessChat(ctx, order.businessId);
}
