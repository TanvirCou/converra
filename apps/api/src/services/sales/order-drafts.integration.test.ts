import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import {
  type ChatOrderInput,
  type OrderDraft,
  ROLE_PERMISSION_PRESETS,
  shopDay,
} from "@converra/shared";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { createBusiness } from "./businesses.service.js";
import { linkBusinessToContact } from "./chat-link.service.js";
import { createChatOrder, getChatOrderStart } from "./chat-order.service.js";
import { getSalesDb, type SalesContext } from "./context.js";
import {
  cancelOrderDraft,
  type DraftProduct,
  type DraftRequest,
  findDecidedDraft,
  getContactDraft,
  getOrderDrafts,
  rejectOrderDraft,
  saveOrderDraft,
} from "./order-drafts.service.js";
import {
  getOrder,
  getOrderBoard,
  getOrders,
  updateOrder,
} from "./orders.service.js";
import { getProducts } from "./products.service.js";
import { getDeliveries } from "./riders.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

describe("orders the AI takes down", () => {
  const companyId = crypto.randomUUID();
  let ctx: SalesContext;
  let burger: DraftProduct;
  let rice: DraftProduct;

  const contact = async (pushName: string, phoneNumber?: string) =>
    (
      await ctx.db
        .insertInto("contacts")
        .values({ pushName, phoneNumber })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  const save = async (
    contactId: string,
    changes: Partial<DraftRequest> = {},
    businessType: "shop" | "restaurant" = "shop",
  ) =>
    saveOrderDraft(
      ctx,
      contactId,
      { businessType },
      { items: [{ product: rice, quantity: 2, choices: [] }], ...changes },
    );
  const draftOf = async (contactId: string) =>
    (await getContactDraft(ctx, contactId)).draft as OrderDraft;
  const approval = (
    draft: OrderDraft,
    changes: Partial<ChatOrderInput> = {},
  ): ChatOrderInput => ({
    id: crypto.randomUUID(),
    contactId: draft.contactId,
    customer: { name: "Buyer", phone: draft.phone ?? "", type: "person" },
    fulfilment: "delivery",
    address: draft.address ?? "",
    pin: { latitude: 23.8, longitude: 90.36 },
    items: draft.items.map((item) => ({
      ...item,
      unitPriceBdt: item.unitPriceBdt ?? 0,
    })),
    deliveryFeeBdt: draft.deliveryFeeBdt ?? 0,
    draft: { id: draft.id, revision: draft.revision },
    ...changes,
  });
  const orderCount = async () =>
    Number(
      (
        await ctx.db
          .selectFrom("salesOrders")
          .select((eb) => eb.fn.countAll<string>().as("count"))
          .executeTakeFirstOrThrow()
      ).count,
    );

  beforeAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await createTenantSchema(companyId);
    ctx = {
      companyId,
      userId: crypto.randomUUID(),
      role: "owner",
      permissions: ROLE_PERMISSION_PRESETS.owner,
      entitlements: {
        planName: "Test",
        limits: { businesses: null, ordersPerMonth: null },
        canWrite: true,
      } as never,
      db: getSalesDb(companyId),
      canSeeContact: async () => true,
    };
    await ctx.db
      .insertInto("salesProducts")
      .values([
        { name: "Rice", priceBdt: 500 },
        {
          name: "Burger",
          priceBdt: 200,
          options: JSON.stringify([
            {
              name: "Size",
              pick: "one",
              choices: [
                { name: "Regular", priceBdt: 0 },
                { name: "Large", priceBdt: 80 },
              ],
            },
          ]),
        },
      ])
      .execute();
    [burger, rice] = await getProducts(ctx);
  });

  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  integrationTest("fills one draft from several messages", async () => {
    const id = await contact("Messenger user");
    const first = await save(id);
    expect(first).toMatchObject({
      status: "saved",
      draft: {
        revision: 1,
        fulfilment: "delivery",
        totalBdt: 1000,
        gaps: [{ need: "address" }, { need: "phone" }],
      },
    });
    await save(id, {
      address: "Mirpur 10, Dhaka",
      deliveryFeeBdt: 60,
      paymentClaim: "300 bKash, TrxID ABC",
    });
    // What was said before is kept when it is not repeated.
    const last = await save(id, { phone: "01711000001" });
    expect(last).toMatchObject({
      status: "saved",
      draft: {
        revision: 3,
        address: "Mirpur 10, Dhaka",
        deliveryFeeBdt: 60,
        paymentClaim: "300 bKash, TrxID ABC",
        totalBdt: 1060,
        gaps: [],
      },
    });
    expect(await save(id)).toMatchObject({
      status: "unchanged",
      draft: { revision: 3 },
    });
    expect((await getOrderDrafts(ctx)).open).toMatchObject([
      { contactId: id, contactName: "Messenger user" },
    ]);
  });

  integrationTest("asks a restaurant guest how, and which size", async () => {
    const id = await contact("Guest", "8801711000002");
    const items = [{ product: burger, quantity: 1, choices: [] }];
    expect(await save(id, { items }, "restaurant")).toMatchObject({
      draft: {
        fulfilment: null,
        gaps: [
          { need: "choice", item: "Burger", option: "Size" },
          { need: "fulfilment" },
        ],
      },
    });
    const large = [
      {
        product: burger,
        quantity: 2,
        choices: [{ option: "Size", name: "Large" }],
      },
    ];
    expect(
      await save(id, { items: large, tableName: "4" }, "restaurant"),
    ).toMatchObject({
      draft: {
        fulfilment: "dine_in",
        tableName: "4",
        totalBdt: 560,
        gaps: [],
        items: [{ sourceProductName: "Burger (Large)", unitPriceBdt: 280 }],
      },
    });
    // A shop has no tables, so the same words mean a delivery there.
    const shopper = await contact("Shopper", "8801711000012");
    expect(await save(shopper, { fulfilment: "dine_in" })).toMatchObject({
      draft: { fulfilment: "delivery", tableName: null },
    });
  });

  integrationTest("uses the address a customer already has", async () => {
    const id = await contact("Regular", "8801711000003");
    const { businessId } = await createBusiness(ctx, {
      name: "Regular Store",
      address: "Banani, Dhaka",
      latitude: 23.79,
      longitude: 90.4,
    });
    await linkBusinessToContact(ctx, businessId, id);
    expect(await save(id)).toMatchObject({
      savedAddress: true,
      draft: { address: null, gaps: [] },
    });
  });

  integrationTest("becomes an order only when approved, once", async () => {
    const id = await contact("Buyer");
    await save(id, { address: "Mirpur 1", phone: "01711000004" });
    const before = await orderCount();
    const draft = await draftOf(id);
    expect((await getChatOrderStart(ctx, id)).draft).toEqual(draft);

    // Two members press at the same time.
    const attempts = await Promise.allSettled([
      createChatOrder(ctx, approval(draft)),
      createChatOrder(ctx, approval(draft)),
    ]);
    const done = attempts.filter((a) => a.status === "fulfilled");
    expect(done).toHaveLength(1);
    expect(
      (attempts.find((a) => a.status === "rejected") as PromiseRejectedResult)
        .reason.message,
    ).toBe("This AI order was already approved.");
    expect(await orderCount()).toBe(before + 1);

    const { orderId, orderNumber } = done[0].value;
    expect(await getOrder(ctx, orderId)).toMatchObject({
      source: "chat",
      totalBdt: 1000,
    });
    expect(await draftOf(id)).toBeNull();
    expect((await getOrderDrafts(ctx)).decided[0]).toMatchObject({
      status: "approved",
      orderId,
      orderNumber,
    });

    // The customer says it again: no second draft. Another order is one.
    expect(await save(id)).toEqual({ status: "handled" });
    expect(await draftOf(id)).toBeNull();
    const more = [{ product: rice, quantity: 5, choices: [] }];
    expect((await save(id, { items: more })).status).toBe("saved");
  });

  integrationTest("keeps when it is needed and each wish", async () => {
    const today = shopDay();
    const friday = `${shopDay(Date.now(), 3)}T17:00`;
    const id = await contact("Rafi", "01711000099");
    const items = [
      { product: rice, quantity: 1, choices: [], note: "Less salt" },
      { product: rice, quantity: 1, choices: [] },
    ];
    const address = "House 1, Mirpur";
    const phone = "01711000099";
    await save(id, { items, address, phone, neededAt: friday });
    // A later message without a day leaves it, and the same is no change.
    expect((await save(id, { items })).status).toBe("unchanged");
    const draft = await draftOf(id);
    expect(draft.neededAt).toBe(friday);
    expect(draft.items.map((item) => item.note)).toEqual([
      "Less salt",
      undefined,
    ]);
    expect((await save(id, { items: [items[1], items[1]] })).status).toBe(
      "saved",
    );
    await save(id, { items, neededAt: null });
    expect((await draftOf(id)).neededAt).toBeNull();
    await save(id, { items, neededAt: friday });

    const { orderId } = await createChatOrder(
      ctx,
      approval(await draftOf(id), { neededAt: friday }),
    );
    // The same words for another day are a new order, not a repetition.
    expect((await save(id, { items, neededAt: friday })).status).toBe(
      "handled",
    );
    expect((await save(id, { items, neededAt: today })).status).toBe("saved");

    const shown = {
      neededAt: friday,
      items: [{ note: "Less salt" }, { note: null }],
    };
    const seen = async () =>
      (await getOrderBoard(ctx)).orders.find((o) => o.id === orderId);
    expect(await seen()).toMatchObject(shown);
    // What can wait comes last, however new it is.
    expect((await getOrderBoard(ctx)).orders.at(-1)?.id).toBe(orderId);
    expect((await getDeliveries(ctx)).orders.at(-1)).toMatchObject({
      id: orderId,
      ...shown,
    });
    expect((await getOrders(ctx)).find((o) => o.id === orderId)).toMatchObject(
      shown,
    );

    const lines = (await getOrder(ctx, orderId))?.items ?? [];
    await updateOrder(ctx, { id: orderId, items: lines });
    expect(await seen()).toMatchObject(shown);
    await updateOrder(ctx, { id: orderId, items: lines, neededAt: today });
    expect((await seen())?.neededAt).toBe(today);
    expect((await getOrderBoard(ctx)).orders[0].id).toBe(orderId);
    await updateOrder(ctx, { id: orderId, items: lines, neededAt: null });
    expect((await seen())?.neededAt).toBeNull();
  });

  integrationTest("refuses an approval of what changed since", async () => {
    const id = await contact("Changer");
    await save(id, { address: "Mirpur 2", phone: "01711000005" });
    const read = await draftOf(id);
    await save(id, { items: [{ product: rice, quantity: 9, choices: [] }] });
    const before = await orderCount();
    await expect(createChatOrder(ctx, approval(read))).rejects.toThrow(
      "The customer changed this order",
    );
    expect(await orderCount()).toBe(before);
    // Another customer's draft cannot be passed off as this one's.
    const other = await contact("Other");
    await expect(
      createChatOrder(ctx, approval(await draftOf(id), { contactId: other })),
    ).rejects.toThrow("no longer exists");
    await createChatOrder(ctx, approval(await draftOf(id)));
  });

  integrationTest("is rejected with a reason, or cancelled", async () => {
    const id = await contact("Rejected");
    await save(id, { address: "Far away", phone: "01711000006" });
    const draft = await draftOf(id);
    await expect(
      rejectOrderDraft({ ...ctx, canSeeContact: async () => false }, draft.id),
    ).rejects.toThrow("no longer exists");
    await rejectOrderDraft(ctx, draft.id, " Outside our area ");
    await expect(rejectOrderDraft(ctx, draft.id)).rejects.toThrow(
      "already decided",
    );
    await expect(createChatOrder(ctx, approval(draft))).rejects.toThrow(
      "already rejected",
    );
    expect(await findDecidedDraft(ctx.db, id)).toMatchObject({
      approved: false,
    });
    expect(await save(id)).toEqual({ status: "handled" });
    // A new address is a reason to look again.
    expect((await save(id, { address: "Mirpur 3" })).status).toBe("saved");
    expect(await cancelOrderDraft(ctx, id)).toBe(true);
    expect(await cancelOrderDraft(ctx, id)).toBe(false);
  });

  integrationTest("shows a member only the chats they may open", async () => {
    const id = await contact("Private");
    await save(id);
    const limited = { ...ctx, canSeeContact: async () => false };
    expect(await getOrderDrafts(limited)).toEqual({ open: [], decided: [] });
    expect(await getContactDraft(limited, id)).toEqual({ draft: null });
  });

  integrationTest("follows a contact that was merged", async () => {
    const id = await contact("Old chat");
    const main = await contact("Main chat");
    await save(id);
    await ctx.db
      .updateTable("contacts")
      .set({ mergedIntoContactId: main })
      .where("id", "=", id)
      .execute();
    const draft = await draftOf(main);
    expect(draft.contactId).toBe(id);
    // The next message updates it rather than starting another.
    await save(id, { address: "Mirpur 4", phone: "01711000007" });
    expect(await draftOf(main)).toMatchObject({ id: draft.id, revision: 2 });
    await createChatOrder(
      ctx,
      approval(await draftOf(main), { contactId: main }),
    );
  });
});
