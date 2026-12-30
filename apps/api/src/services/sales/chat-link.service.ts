import type { ContactSalesSummary } from "@converra/shared";
import { sql } from "kysely";
import { createBusiness } from "./businesses.service.js";
import { num, type SalesContext, type SalesDb, SalesError } from "./context.js";
import { writtenAddress } from "./business-address.js";
import { balanceOf, paidTotals } from "./payments.service.js";
import { listStages, stageOf } from "./stages.service.js";

/** The subscriber part, equal for 01…, 8801… and +880 1… forms. */
const lastTen = (phone: string | null | undefined) => {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
};

export async function readContact(ctx: SalesContext, contactId: string) {
  const contact = await ctx.db
    .selectFrom("contacts")
    .select(["id", "phoneNumber", "customName", "pushName", "displayName"])
    .where("id", "=", contactId)
    .where("isGroup", "=", false)
    .executeTakeFirst();
  // One answer for both cases, so another assignee's chat stays unknown.
  if (!contact || !(await ctx.canSeeContact(contactId))) {
    throw new SalesError("Contact not found.", 404);
  }
  return contact;
}

/** The business linked to a contact, or an unlinked one with its phone. */
export async function findContactBusiness(
  db: SalesDb,
  contact: { id: string; phoneNumber: string | null },
) {
  const phone = lastTen(contact.phoneNumber);
  const business = await db
    .selectFrom("salesBusinesses")
    .select([
      "id",
      "name",
      "area",
      "district",
      "address",
      "coordinateSource",
      "phoneRaw",
      "isActive",
      "contactId",
    ])
    .where((eb) =>
      eb.or([
        eb("contactId", "=", contact.id),
        ...(phone
          ? [
              eb.and([
                eb("contactId", "is", null),
                eb(sql`right(phone_normalized, 10)`, "=", phone),
              ]),
            ]
          : []),
      ]),
    )
    .orderBy("contactId", (ob) => ob.asc().nullsLast())
    .orderBy("isActive", "desc")
    .limit(1)
    .executeTakeFirst();
  return business && { ...business, address: writtenAddress(business) };
}

export async function getContactSales(
  ctx: SalesContext,
  contactId: string,
): Promise<ContactSalesSummary> {
  const contact = await readContact(ctx, contactId);
  const business = await findContactBusiness(ctx.db, contact);
  if (!business) {
    return {
      business: null,
      orderCount: 0,
      completedRevenueBdt: null,
      dueBdt: 0,
      recentOrders: [],
    };
  }
  const [totals, recent, stages, dueBdt] = await Promise.all([
    ctx.db
      .selectFrom("salesOrders")
      .where("businessId", "=", business.id)
      .select((eb) => [
        eb.fn.countAll<string>().as("count"),
        eb.fn
          .sum<string | null>("totalAmountBdt")
          .filterWhere("status", "=", "COMPLETED")
          .as("revenue"),
      ])
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom("salesOrders as o")
      .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id")
      .select([
        "o.id",
        "o.externalOrderId",
        "o.orderedAt",
        "o.status",
        "o.stageId",
        "o.totalAmountBdt",
        "o.tracksPayment",
        "paid.paidBdt",
      ])
      .where("o.businessId", "=", business.id)
      .orderBy("o.orderedAt", (ob) => ob.desc().nullsLast())
      .orderBy("o.createdAt", "desc")
      .limit(3)
      .execute(),
    listStages(ctx.db),
    customerDue(ctx.db, business.id),
  ]);
  const { id, name, area, district, isActive } = business;
  const seesOrders = ctx.permissions?.can_view_orders ?? true;
  return {
    business: {
      id,
      name,
      area,
      district,
      isActive,
      linked: business.contactId !== null,
    },
    orderCount: seesOrders ? Number(totals.count) : null,
    completedRevenueBdt: ctx.permissions?.can_view_revenue
      ? Number(totals.revenue ?? 0)
      : null,
    dueBdt: seesOrders ? dueBdt : 0,
    recentOrders: (seesOrders ? recent : []).map((order) => ({
      id: order.id,
      externalOrderId: order.externalOrderId,
      orderedAt: order.orderedAt?.toISOString() ?? null,
      status: order.status,
      stage: stageOf(stages, order),
      totalBdt: num(order.totalAmountBdt),
      balance: balanceOf(order),
    })),
  };
}

async function customerDue(db: SalesDb, businessId: string) {
  const orders = await db
    .selectFrom("salesOrders as o")
    .leftJoin(paidTotals(db).as("paid"), "paid.orderId", "o.id")
    .select(["o.status", "o.totalAmountBdt", "o.tracksPayment", "paid.paidBdt"])
    .where("o.businessId", "=", businessId)
    .where("o.tracksPayment", "=", true)
    .execute();
  const due = orders.reduce((sum, order) => sum + balanceOf(order).dueBdt, 0);
  return Math.round(due * 100) / 100;
}

export async function linkBusinessToContact(
  ctx: SalesContext,
  businessId: string,
  contactId: string,
) {
  await readContact(ctx, contactId);
  await ctx.db.transaction().execute(async (trx) => {
    // A customer stands for one business at a time.
    await trx
      .updateTable("salesBusinesses")
      .set({ contactId: null })
      .where("contactId", "=", contactId)
      .execute();
    const result = await trx
      .updateTable("salesBusinesses")
      .set({ contactId, updatedAt: new Date() })
      .where("id", "=", businessId)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      throw new SalesError("Business not found.", 404);
    }
  });
  return { success: true };
}

export async function unlinkContact(ctx: SalesContext, contactId: string) {
  await readContact(ctx, contactId);
  await ctx.db
    .updateTable("salesBusinesses")
    .set({ contactId: null, updatedAt: new Date() })
    .where("contactId", "=", contactId)
    .execute();
  return { success: true };
}

export async function createBusinessFromContact(
  ctx: SalesContext,
  contactId: string,
  name?: string,
) {
  const contact = await readContact(ctx, contactId);
  const result = await createBusiness(ctx, {
    name:
      name?.trim() ||
      contact.customName ||
      contact.displayName ||
      contact.pushName ||
      contact.phoneNumber ||
      "WhatsApp customer",
    contactName: contact.pushName ?? undefined,
    phoneRaw: contact.phoneNumber ?? undefined,
  });
  await linkBusinessToContact(ctx, result.businessId, contactId);
  return result;
}

/** The chat of a business, when there is one this member may open. */
export async function getBusinessChat(
  ctx: SalesContext,
  businessId: string,
): Promise<{ contactId: string | null }> {
  const business = await ctx.db
    .selectFrom("salesBusinesses")
    .select(["contactId", "phoneNormalized"])
    .where("id", "=", businessId)
    .executeTakeFirst();
  if (!business) throw new SalesError("Business not found.", 404);
  const phone = lastTen(business.phoneNormalized);
  if (!business.contactId && !phone) return { contactId: null };
  const contacts = await ctx.db
    .selectFrom("contacts")
    .select("id")
    .where("isGroup", "=", false)
    .where("mergedIntoContactId", "is", null)
    .where((eb) =>
      business.contactId
        ? eb("id", "=", business.contactId)
        : eb(
            sql`right(regexp_replace(phone_number, '\\D', '', 'g'), 10)`,
            "=",
            phone,
          ),
    )
    .orderBy("updatedAt", "desc")
    .limit(5)
    .execute();
  for (const { id } of contacts) {
    if (await ctx.canSeeContact(id)) return { contactId: id };
  }
  return { contactId: null };
}
