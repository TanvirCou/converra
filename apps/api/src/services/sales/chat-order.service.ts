import {
  BUSINESS_TYPES,
  type ChatOrderInput,
  type ChatOrderResult,
  type ChatOrderStart,
  findChoice,
  isSoldOut,
  productUnitPrice,
} from "@converra/shared";
import type { Transaction } from "kysely";
import { resolveBusinessForm } from "./businesses.service.js";
import { findContactBusiness, readContact } from "./chat-link.service.js";
import {
  normalizePhone,
  requireAlso,
  reserveQuota,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { writtenAddress } from "./business-address.js";
import {
  announceDraft,
  approveDraft,
  findOpenDraft,
} from "./order-drafts.service.js";
import { insertItems, lineTotal, newOrderNumber } from "./orders.service.js";
import {
  insertPayment,
  received,
  refuseUsedReference,
} from "./payments.service.js";
import { getProducts } from "./products.service.js";
import { getSalesSettings } from "./settings.service.js";
import { listStages } from "./stages.service.js";
import { settleStock } from "./stock.service.js";

/** Source of orders taken in a chat, whichever channel it runs on. */
export const CHAT_SOURCE = "chat";
/** Source of orders a member writes down elsewhere: by phone, at the counter. */
const MANUAL_SOURCE = "manual";

const contactName = (contact: {
  customName: string | null;
  displayName: string | null;
  pushName: string | null;
}) => contact.customName || contact.displayName || contact.pushName || "";

export async function getChatOrderStart(
  ctx: SalesContext,
  contactId: string | undefined,
  businessId?: string,
): Promise<ChatOrderStart> {
  const contact = contactId ? await readContact(ctx, contactId) : null;
  const [found, products, settings, draft] = await Promise.all([
    contact
      ? findContactBusiness(ctx.db, contact)
      : businessId
        ? readCustomer(ctx.db, businessId)
        : undefined,
    getProducts(ctx, { isActive: true }),
    getSalesSettings(ctx),
    contact ? findOpenDraft(ctx.db, contact.id) : null,
  ]);
  const business = found
    ? await ctx.db
        .selectFrom("salesBusinesses")
        .selectAll()
        .where("id", "=", found.id)
        .executeTakeFirstOrThrow()
    : null;
  const last = business
    ? await ctx.db
        .selectFrom("salesOrders as o")
        .select(["o.id", "o.deliveryFeeBdt", "o.fulfilment"])
        .where("o.businessId", "=", business.id)
        .where("o.status", "!=", "CANCELLED")
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom("salesOrderItems as i")
              .select("i.id")
              .whereRef("i.orderId", "=", "o.id"),
          ),
        )
        .orderBy("o.createdAt", "desc")
        .limit(1)
        .executeTakeFirst()
    : undefined;
  const lines = last
    ? await ctx.db
        .selectFrom("salesOrderItems")
        .select([
          "productId",
          "sourceProductName",
          "quantity",
          "unitPriceBdt",
          "choices",
        ])
        .where("orderId", "=", last.id)
        .orderBy("createdAt")
        .execute()
    : [];
  // What cannot be ordered today is not offered again: a product taken off the
  // list or sold out, or a size that is gone.
  const again = lines.flatMap((line) => {
    const product = products.find((p) => p.id === line.productId);
    const offered =
      product &&
      !isSoldOut(product) &&
      line.choices.every((choice) => findChoice(product.options, choice));
    if (line.productId && !offered) return [];
    const quantity = Number(line.quantity);
    return {
      productId: line.productId,
      sourceProductName: line.sourceProductName || product?.name || "Item",
      quantity,
      // Today's price where the catalog has one.
      unitPriceBdt:
        (product && productUnitPrice(product, line.choices, quantity)) ??
        Number(line.unitPriceBdt),
      choices: line.choices,
    };
  });

  return {
    customer: business
      ? {
          businessId: business.id,
          name: business.name,
          phone: business.phoneRaw ?? contact?.phoneNumber ?? null,
          address: business.address,
          type: business.customerType,
          hasPin:
            business.latitude !== null || business.customLatitude !== null,
        }
      : {
          businessId: null,
          name: contact ? contactName(contact) : "",
          phone: contact?.phoneNumber ?? null,
          address: null,
          type: BUSINESS_TYPES[settings.businessType ?? "general"].newCustomer,
          hasPin: false,
        },
    settings,
    products,
    lastOrder:
      last && again.length > 0
        ? {
            fulfilment: last.fulfilment,
            deliveryFeeBdt: Number(last.deliveryFeeBdt),
            items: again,
          }
        : null,
    draft,
  };
}

const NO_PIN = {
  latitude: null,
  longitude: null,
  osmLatitude: null,
  osmLongitude: null,
  osmPlaceId: null,
  osmFormattedAddress: null,
  googleLatitude: null,
  googleLongitude: null,
  googlePlaceId: null,
  googleFormattedAddress: null,
  customLatitude: null,
  customLongitude: null,
  coordinateSource: null,
};

/**
 * Record an order, from a chat or taken elsewhere: the customer is found or
 * saved, the address put on the map, and the order added, all or nothing.
 */
export async function createChatOrder(
  ctx: SalesContext,
  input: ChatOrderInput,
): Promise<ChatOrderResult & { success: true }> {
  const contact = input.contactId
    ? await readContact(ctx, input.contactId)
    : null;
  const repeated = await readOrder(ctx, input);
  if (repeated) return repeated;

  const items = input.items.filter((item) => item.quantity > 0);
  if (items.length === 0) throw new SalesError("Add at least one item.");
  if (items.some((i) => !i.productId && !text(i.sourceProductName))) {
    throw new SalesError("Every item needs a name.");
  }
  const delivery = input.fulfilment === "delivery";
  const tableName =
    input.fulfilment === "dine_in" ? text(input.tableName) : null;
  if (input.fulfilment === "dine_in" && !tableName) {
    throw new SalesError("Enter the table.");
  }
  const address = delivery ? text(input.address) : null;
  const phone = text(input.customer.phone);
  if (delivery && !address) {
    throw new SalesError("A delivery needs an address.");
  }
  if (delivery && !phone) {
    throw new SalesError("A delivery needs a phone number.");
  }

  // Looked up before the transaction, which must not wait on a map provider,
  // and only for an address that will be kept.
  const findKnown = async (executor: SalesDb) =>
    contact
      ? await findContactBusiness(executor, contact)
      : input.businessId
        ? await readCustomer(executor, input.businessId)
        : await findByPhone(executor, phone);
  const before = await findKnown(ctx.db);
  const keepsAddress =
    !before?.address ||
    input.pin !== undefined ||
    (input.saveAddress === true && before.address !== address);
  const form = await resolveBusinessForm(ctx, {
    name: "",
    phoneRaw: phone ?? undefined,
    address: (keepsAddress && address) || undefined,
    area: input.pin?.area,
    latitude: input.pin?.latitude,
    longitude: input.pin?.longitude,
  });
  const pin = { ...NO_PIN, ...form.location };
  const place = {
    address,
    area: form.details.area,
    district: form.details.district,
    ...pin,
  };
  const fee = delivery ? (input.deliveryFeeBdt ?? 0) : 0;
  const total = lineTotal([...items, { quantity: 1, unitPriceBdt: fee }]);
  const paidBdt = input.payment?.amountBdt ?? 0;
  if (paidBdt > 0) {
    requireAlso(ctx, "can_take_payments", "You may not record payments.");
  }
  if (paidBdt > total) {
    throw new SalesError("The payment is more than the order's total.");
  }
  const orderNumber = newOrderNumber();

  const saved = await ctx.db.transaction().execute(async (trx) => {
    // Two members taking this customer's first order save them once.
    if (contact) {
      await trx
        .selectFrom("contacts")
        .select("id")
        .where("id", "=", contact.id)
        .forUpdate()
        .execute();
    }
    const known = (await findKnown(trx)) ?? (await findByPhone(trx, phone));
    await reserveQuota(trx, ctx, {
      businesses: known?.isActive ? 0 : 1,
      orders: 1,
    });

    let businessId: string;
    if (known) {
      businessId = known.id;
      const keepsPlace =
        address &&
        address !== known.address &&
        (!known.address ||
          (input.saveAddress && ctx.permissions?.can_edit_customers));
      // The same address, now with the pin it was missing.
      const addsPin =
        address && address === known.address && input.pin !== undefined;
      await trx
        .updateTable("salesBusinesses")
        .set({
          isActive: true,
          updatedAt: new Date(),
          ...(contact && !known.contactId && { contactId: contact.id }),
          ...(!known.phoneRaw &&
            phone && {
              phoneRaw: phone,
              phoneNormalized: form.details.phoneNormalized,
            }),
          ...(addsPin && pin),
          ...(keepsPlace && place),
        })
        .where("id", "=", businessId)
        .execute();
    } else {
      const created = await trx
        .insertInto("salesBusinesses")
        .values({
          ...place,
          name:
            text(input.customer.name) ||
            (contact && contactName(contact)) ||
            phone ||
            "Customer",
          customerType: input.customer.type,
          contactId: contact?.id,
          contactName: text(contact?.pushName),
          phoneRaw: phone,
          phoneNormalized: form.details.phoneNormalized,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      businessId = created.id;
    }

    const [firstStage] = (await listStages(trx)).filter(
      (stage) => stage.status === "PENDING",
    );
    await trx
      .insertInto("salesOrders")
      .values({
        id: input.id,
        businessId,
        contactId: contact?.id,
        orderedAt: input.orderedAt ? new Date(input.orderedAt) : new Date(),
        status: "PENDING",
        stageId: firstStage?.id ?? null,
        source: contact ? CHAT_SOURCE : MANUAL_SOURCE,
        externalOrderId: orderNumber,
        fulfilment: input.fulfilment,
        tableName,
        deliveryPhone: phone,
        deliveryAddress: address,
        deliveryFeeBdt: fee,
        note: text(input.note),
        neededAt: input.neededAt ?? null,
        totalAmountBdt: total,
        tracksPayment: true,
        createdBy: ctx.userId,
      })
      .execute();
    await insertItems(trx, input.id, items);
    await settleStock(trx, ctx.userId, [input.id], input);
    if (contact && input.draft) {
      await approveDraft(trx, ctx, contact.id, input.draft, input.id);
    }
    if (input.payment && paidBdt > 0) {
      const from = received(ctx, input.id, input.payment);
      await refuseUsedReference(trx, ctx.companyId, from);
      await insertPayment(trx, input.id, "payment", paidBdt, from);
    }
    return {
      success: true as const,
      ...(await describe(trx, input.id)),
      customerCreated: !known,
    };
  });
  if (contact && input.draft) announceDraft(ctx.companyId, contact.id);
  return saved;
}

/** The customer an order taken outside a chat is for. */
async function readCustomer(db: SalesDb, businessId: string) {
  const business = await db
    .selectFrom("salesBusinesses")
    .select([
      "id",
      "name",
      "isActive",
      "contactId",
      "address",
      "area",
      "district",
      "coordinateSource",
      "phoneRaw",
    ])
    .where("id", "=", businessId)
    .executeTakeFirst();
  if (!business) throw new SalesError("Customer not found.", 404);
  if (!business.isActive) {
    throw new SalesError(
      `"${business.name}" is archived. Restore it before you take an order.`,
      409,
    );
  }
  return { ...business, address: writtenAddress(business) };
}

async function findByPhone(trx: SalesDb, phone: string | null) {
  const normalized = normalizePhone(phone);
  if (normalized.length < 10) return undefined;
  const business = await trx
    .selectFrom("salesBusinesses")
    .select([
      "id",
      "isActive",
      "contactId",
      "address",
      "area",
      "district",
      "coordinateSource",
      "phoneRaw",
    ])
    .where("phoneNormalized", "=", normalized)
    .orderBy("isActive", "desc")
    .orderBy("createdAt")
    .limit(1)
    .executeTakeFirst();
  return business && { ...business, address: writtenAddress(business) };
}

async function describe(
  db: Transaction<SalesTables> | SalesContext["db"],
  orderId: string,
): Promise<Omit<ChatOrderResult, "customerCreated">> {
  const row = await db
    .selectFrom("salesOrders as o")
    .innerJoin("salesBusinesses as b", "b.id", "o.businessId")
    .select([
      "o.externalOrderId",
      "o.totalAmountBdt",
      "b.id",
      "b.name",
      "b.latitude",
      "b.customLatitude",
    ])
    .where("o.id", "=", orderId)
    .executeTakeFirstOrThrow();
  return {
    orderId,
    orderNumber: row.externalOrderId ?? orderId.slice(0, 8),
    businessId: row.id,
    customerName: row.name,
    onMap: row.latitude !== null || row.customLatitude !== null,
    totalBdt: Number(row.totalAmountBdt ?? 0),
  };
}

/** The order of an earlier, identical submission whose answer got lost. */
async function readOrder(ctx: SalesContext, input: ChatOrderInput) {
  const order = await ctx.db
    .selectFrom("salesOrders")
    .select("contactId")
    .where("id", "=", input.id)
    .executeTakeFirst();
  if (!order) return null;
  if (order.contactId !== input.contactId) {
    throw new SalesError("This order is already recorded.", 409);
  }
  return {
    success: true as const,
    ...(await describe(ctx.db, input.id)),
    customerCreated: false,
  };
}
