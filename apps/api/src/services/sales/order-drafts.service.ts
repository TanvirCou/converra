import {
  BUSINESS_TYPES,
  type DraftGap,
  type DraftItem,
  draftTotal,
  type Fulfilment,
  type ItemChoice,
  itemName,
  type OrderDraft,
  type OrderDraftList,
  type ProductOption,
  productUnitPrice,
  type SalesSettings,
} from "@converra/shared";
import type { Selectable, Transaction } from "kysely";
import { createLogger, formatError } from "../../lib/logger.js";
import { broadcastToContactViewers } from "../message-broadcast.service.js";
import { findContactBusiness } from "./chat-link.service.js";
import {
  num,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";

const logger = createLogger("order-drafts");

/** The AI acts for the workspace, not for a member. */
type Scope = Pick<SalesContext, "companyId" | "db">;
type DraftRow = Selectable<SalesTables["salesOrderDrafts"]>;

/** For so long, the same order again is the customer repeating themselves. */
const REPEAT_WINDOW_MS = 60 * 60_000;

export interface DraftProduct {
  id: string;
  name: string;
  priceBdt: number | null;
  wholesalePriceBdt: number | null;
  wholesaleMinQty: number | null;
  options: ProductOption[];
}

/** What the customer asked for. What is left out was not mentioned. */
export interface DraftRequest {
  /** The whole order, not only what changed. */
  items: {
    product: DraftProduct;
    quantity: number;
    choices: ItemChoice[];
    note?: string;
  }[];
  fulfilment?: Fulfilment;
  customerName?: string;
  phone?: string;
  address?: string;
  tableName?: string;
  deliveryFeeBdt?: number | null;
  note?: string;
  /** Null when it is wanted as soon as possible after all. */
  neededAt?: string | null;
  paymentClaim?: string;
}

export type DraftResult =
  | { status: "saved" | "unchanged"; draft: OrderDraft; savedAddress: boolean }
  /** The team decided on this very order a moment ago. */
  | { status: "handled" };

const toDraft = (row: DraftRow): OrderDraft => {
  const contents = {
    items: row.items,
    deliveryFeeBdt: num(row.deliveryFeeBdt),
  };
  return {
    id: row.id,
    contactId: row.contactId,
    revision: row.revision,
    customerName: row.customerName,
    phone: row.phone,
    fulfilment: row.fulfilment,
    tableName: row.tableName,
    address: row.address,
    ...contents,
    gaps: row.gaps as DraftGap[],
    note: row.note,
    neededAt: row.neededAt,
    paymentClaim: row.paymentClaim,
    totalBdt: draftTotal(contents),
    updatedAt: row.updatedAt.toISOString(),
  };
};

/** Drafts of this contact and of the contacts merged into it. */
const draftsOf = (db: SalesDb, contactId: string) =>
  db
    .selectFrom("salesOrderDrafts as d")
    .selectAll("d")
    .where("d.contactId", "in", (eb) =>
      eb
        .selectFrom("contacts")
        .select("id")
        .where((c) =>
          c.or([
            c("id", "=", contactId),
            c("mergedIntoContactId", "=", contactId),
          ]),
        ),
    );

export async function findOpenDraft(
  db: SalesDb,
  contactId: string,
): Promise<OrderDraft | null> {
  const row = await draftsOf(db, contactId)
    .where("d.status", "=", "open")
    .orderBy("d.updatedAt", "desc")
    .limit(1)
    .executeTakeFirst();
  return row ? toDraft(row) : null;
}

/** The latest decision, for telling the AI what became of the order. */
export async function findDecidedDraft(db: SalesDb, contactId: string) {
  const row = await draftsOf(db, contactId)
    .leftJoin("salesOrders as o", "o.id", "d.orderId")
    .select("o.externalOrderId as orderNumber")
    .where("d.status", "in", ["approved", "rejected"])
    .orderBy("d.decidedAt", "desc")
    .limit(1)
    .executeTakeFirst();
  return row
    ? {
        approved: row.status === "approved",
        orderNumber: row.orderNumber,
        items: row.items,
        address: row.address,
        neededAt: row.neededAt,
        decidedAt: row.decidedAt ?? row.updatedAt,
      }
    : null;
}

/** The database returns JSON with its keys in another order. */
const itemsKey = (items: DraftItem[], withPrice = true) =>
  JSON.stringify(
    items.map((item) => [
      item.productId,
      item.quantity,
      withPrice && item.unitPriceBdt,
      item.choices.map(({ option, name }) => [option, name]),
      item.note ?? "",
    ]),
  );

/**
 * Write down what a customer ordered, or change what was written before. A
 * contact has one open draft. Nothing here makes an order: a member does.
 */
export async function saveOrderDraft(
  scope: Scope,
  contactId: string,
  settings: Pick<SalesSettings, "businessType">,
  request: DraftRequest,
): Promise<DraftResult> {
  const result = await scope.db.transaction().execute(async (trx) => {
    // The same lock an order takes, so approving and changing take turns.
    const found = await trx
      .selectFrom("contacts")
      .select(["id", "mergedIntoContactId"])
      .where("id", "=", contactId)
      .executeTakeFirst();
    const contact = await trx
      .selectFrom("contacts")
      .select(["id", "phoneNumber"])
      .where("id", "=", found?.mergedIntoContactId ?? contactId)
      .forUpdate()
      .executeTakeFirst();
    if (!contact) throw new SalesError("Contact not found.", 404);

    const before = await findOpenDraft(trx, contact.id);
    const items: DraftItem[] = request.items.map(
      ({ product, quantity, choices, note }) => ({
        productId: product.id,
        sourceProductName: itemName(product.name, choices),
        quantity,
        unitPriceBdt: productUnitPrice(product, choices, quantity),
        choices,
        ...(note && { note }),
      }),
    );
    if (!before) {
      const last = await findDecidedDraft(trx, contact.id);
      const address = text(request.address);
      if (
        last &&
        Date.now() - last.decidedAt.getTime() < REPEAT_WINDOW_MS &&
        itemsKey(last.items, false) === itemsKey(items, false) &&
        (!address || address === last.address) &&
        (!request.neededAt || request.neededAt === last.neededAt)
      ) {
        return { status: "handled" as const };
      }
    }

    const business = await findContactBusiness(trx, contact);
    const { fulfilments } = BUSINESS_TYPES[settings.businessType ?? "general"];
    const asked =
      request.fulfilment ??
      (text(request.address)
        ? "delivery"
        : text(request.tableName)
          ? "dine_in"
          : undefined);
    const fulfilment =
      (asked && fulfilments.includes(asked) ? asked : null) ??
      before?.fulfilment ??
      // A restaurant has to ask; the others deliver unless told otherwise.
      (fulfilments.includes("dine_in") ? null : fulfilments[0]);
    const delivery = fulfilment === "delivery";
    const contents = {
      customerName: text(request.customerName) ?? before?.customerName ?? null,
      phone: text(request.phone) ?? before?.phone ?? null,
      fulfilment,
      tableName:
        fulfilment === "dine_in"
          ? (text(request.tableName) ?? before?.tableName ?? null)
          : null,
      address: text(request.address) ?? before?.address ?? null,
      deliveryFeeBdt: delivery
        ? request.deliveryFeeBdt === undefined
          ? (before?.deliveryFeeBdt ?? null)
          : request.deliveryFeeBdt
        : null,
      note: text(request.note) ?? before?.note ?? null,
      neededAt:
        request.neededAt === undefined
          ? (before?.neededAt ?? null)
          : request.neededAt,
      paymentClaim: text(request.paymentClaim) ?? before?.paymentClaim ?? null,
    };
    const savedAddress = delivery && !contents.address && !!business?.address;
    const gaps: DraftGap[] = [
      ...request.items.flatMap(({ product, choices }): DraftGap[] => [
        ...product.options
          .filter(
            (option) =>
              option.pick === "one" &&
              !choices.some((choice) => choice.option === option.name),
          )
          .map((option) => ({
            need: "choice" as const,
            item: product.name,
            option: option.name,
          })),
        ...(productUnitPrice(product, choices, 1) === null
          ? [{ need: "price" as const, item: product.name }]
          : []),
      ]),
      ...(!fulfilment ? [{ need: "fulfilment" as const }] : []),
      ...(fulfilment === "dine_in" && !contents.tableName
        ? [{ need: "table" as const }]
        : []),
      ...(delivery && !contents.address && !savedAddress
        ? [{ need: "address" as const }]
        : []),
      ...(delivery &&
      !(contents.phone ?? contact.phoneNumber ?? business?.phoneRaw)
        ? [{ need: "phone" as const }]
        : []),
    ];

    if (
      before &&
      itemsKey(before.items) === itemsKey(items) &&
      (Object.keys(contents) as (keyof typeof contents)[]).every(
        (key) => before[key] === contents[key],
      )
    ) {
      return {
        status: "unchanged" as const,
        draft: { ...before, gaps },
        savedAddress,
      };
    }
    const values = {
      ...contents,
      items: JSON.stringify(items),
      gaps: JSON.stringify(gaps),
      updatedAt: new Date(),
    };
    const changed =
      before &&
      (await trx
        .updateTable("salesOrderDrafts")
        .set({ ...values, revision: before.revision + 1 })
        .where("id", "=", before.id)
        // Rejected a moment ago: the change then starts a new one.
        .where("status", "=", "open")
        .returningAll()
        .executeTakeFirst());
    const row =
      changed ??
      (await trx
        .insertInto("salesOrderDrafts")
        .values({ ...values, contactId: contact.id })
        .returningAll()
        .executeTakeFirstOrThrow());
    return {
      status: "saved" as const,
      draft: toDraft(row),
      savedAddress,
      // Told once, when there is something to approve.
      ready:
        gaps.length === 0 && (!changed || !before || before.gaps.length > 0),
    };
  });
  if (result.status === "saved") {
    announceDraft(scope.companyId, result.draft.contactId, result.ready);
  }
  return result;
}

/** The customer no longer wants what the draft holds. */
export async function cancelOrderDraft(
  scope: Scope,
  contactId: string,
): Promise<boolean> {
  const draft = await findOpenDraft(scope.db, contactId);
  if (!draft) return false;
  const result = await scope.db
    .updateTable("salesOrderDrafts")
    .set({
      status: "cancelled",
      reason: "The customer cancelled it.",
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where("id", "=", draft.id)
    .where("status", "=", "open")
    .executeTakeFirst();
  announceDraft(scope.companyId, draft.contactId);
  return result.numUpdatedRows > 0n;
}

/**
 * Mark a draft as this order, in the order's own transaction. The caller holds
 * the contact's lock, so the draft cannot change in between.
 */
export async function approveDraft(
  trx: Transaction<SalesTables>,
  ctx: SalesContext,
  contactId: string,
  draft: Pick<OrderDraft, "id" | "revision">,
  orderId: string,
): Promise<void> {
  const row = await draftsOf(trx, contactId)
    .where("d.id", "=", draft.id)
    .forUpdate("d")
    .executeTakeFirst();
  if (!row) throw new SalesError("This AI order no longer exists.", 404);
  if (row.status !== "open") {
    throw new SalesError(
      row.status === "cancelled"
        ? "The customer cancelled this order."
        : `This AI order was already ${row.status}.`,
      409,
    );
  }
  if (row.revision !== draft.revision) {
    throw new SalesError(
      "The customer changed this order while you were checking it. Close this window and open the order again.",
      409,
    );
  }
  await trx
    .updateTable("salesOrderDrafts")
    .set({
      status: "approved",
      orderId,
      decidedBy: ctx.userId,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where("id", "=", draft.id)
    .execute();
}

export async function rejectOrderDraft(
  ctx: SalesContext,
  id: string,
  reason?: string,
) {
  const draft = await ctx.db
    .selectFrom("salesOrderDrafts")
    .select("contactId")
    .where("id", "=", id)
    .executeTakeFirst();
  if (!draft || !(await ctx.canSeeContact(draft.contactId))) {
    throw new SalesError("This AI order no longer exists.", 404);
  }
  const result = await ctx.db
    .updateTable("salesOrderDrafts")
    .set({
      status: "rejected",
      reason: text(reason),
      decidedBy: ctx.userId,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where("id", "=", id)
    .where("status", "=", "open")
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) {
    throw new SalesError("Someone already decided on this order.", 409);
  }
  announceDraft(ctx.companyId, draft.contactId);
  return { success: true };
}

export async function getContactDraft(
  ctx: SalesContext,
  contactId: string,
): Promise<{ draft: OrderDraft | null }> {
  if (!(await ctx.canSeeContact(contactId))) return { draft: null };
  return { draft: await findOpenDraft(ctx.db, contactId) };
}

/** Orders to decide on, the longest waiting first, and the latest decisions. */
export async function getOrderDrafts(
  ctx: SalesContext,
): Promise<OrderDraftList> {
  const drafts = ctx.db
    .selectFrom("salesOrderDrafts as d")
    .innerJoin("contacts as c", "c.id", "d.contactId")
    .selectAll("d")
    .select(["c.customName", "c.displayName", "c.pushName", "c.phoneNumber"]);
  const [open, decided] = await Promise.all([
    drafts
      .where("d.status", "=", "open")
      .orderBy("d.createdAt")
      .limit(200)
      .execute(),
    drafts
      .leftJoin("salesOrders as o", "o.id", "d.orderId")
      .select("o.externalOrderId as orderNumber")
      .where("d.status", "!=", "open")
      .orderBy("d.updatedAt", "desc")
      .limit(20)
      .execute(),
  ]);
  const visible = new Map(
    await Promise.all(
      [...new Set([...open, ...decided].map((row) => row.contactId))].map(
        async (id) => [id, await ctx.canSeeContact(id)] as const,
      ),
    ),
  );
  const nameOf = (row: (typeof open)[number]) =>
    row.customName ||
    row.displayName ||
    row.pushName ||
    row.phoneNumber ||
    "Customer";
  return {
    open: open
      .filter((row) => visible.get(row.contactId))
      .map((row) => ({ ...toDraft(row), contactName: nameOf(row) })),
    decided: decided
      .filter((row) => visible.get(row.contactId))
      .map((row) => ({
        id: row.id,
        contactId: row.contactId,
        contactName: nameOf(row),
        status: row.status as "approved" | "rejected" | "cancelled",
        reason: row.reason,
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        decidedAt: (row.decidedAt ?? row.updatedAt).toISOString(),
      })),
  };
}

/** Refresh the screens of members who may read this chat. */
export function announceDraft(
  companyId: string,
  contactId: string,
  ready = false,
): void {
  broadcastToContactViewers(companyId, contactId, "order_draft:updated", {
    contactId,
    ready,
  }).catch((error) => {
    logger.warn(
      { err: formatError(error), contactId },
      "Could not announce an order draft",
    );
  });
}
