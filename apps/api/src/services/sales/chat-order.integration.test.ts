import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { type ChatOrderInput, ROLE_PERMISSION_PRESETS } from "@converra/shared";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { getBusiness } from "./businesses.service.js";
import { getContactSales } from "./chat-link.service.js";
import { createChatOrder, getChatOrderStart } from "./chat-order.service.js";
import { getSalesDb, type SalesContext } from "./context.js";
import { getMapBusinesses } from "./map.service.js";
import { getOrder, getOrders, updateOrder } from "./orders.service.js";
import {
  getOrderStages,
  saveOrderStages,
  setOrderStage,
} from "./stages.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

describe("orders taken in a chat", () => {
  const companyId = crypto.randomUUID();
  let ctx: SalesContext;
  let productId = "";

  const pin = { latitude: 23.8069, longitude: 90.3687, area: "Mirpur" };
  const order = (
    contactId: string | null,
    changes: Partial<ChatOrderInput> = {},
  ): ChatOrderInput => ({
    id: crypto.randomUUID(),
    contactId,
    customer: { name: "Karim Mia", phone: "01711000001", type: "person" },
    fulfilment: "delivery",
    address: "House 4, Mirpur 10, Dhaka",
    pin,
    items: [
      { productId, sourceProductName: "Rice", quantity: 2, unitPriceBdt: 500 },
    ],
    deliveryFeeBdt: 60,
    ...changes,
  });
  const addContact = async (values: {
    pushName: string;
    phoneNumber?: string;
  }) =>
    (
      await ctx.db
        .insertInto("contacts")
        .values(values)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  const count = async (table: "salesBusinesses" | "salesOrders") =>
    Number(
      (
        await ctx.db
          .selectFrom(table)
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
    productId = (
      await ctx.db
        .insertInto("salesProducts")
        .values({ name: "Rice", priceBdt: 550 })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  });

  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  integrationTest("saves the customer, the order and the pin", async () => {
    const contactId = await addContact({
      pushName: "Karim",
      phoneNumber: "8801711000001",
    });
    expect((await getChatOrderStart(ctx, contactId)).customer).toMatchObject({
      businessId: null,
      name: "Karim",
      phone: "8801711000001",
      type: "person",
    });

    const input = order(contactId, { note: " Call first " });
    const result = await createChatOrder(ctx, input);
    expect(result).toMatchObject({
      orderId: input.id,
      customerName: "Karim Mia",
      customerCreated: true,
      onMap: true,
      totalBdt: 1060,
    });
    expect(await getOrder(ctx, input.id)).toMatchObject({
      status: "PENDING",
      stage: { name: "New" },
      source: "chat",
      fulfilment: "delivery",
      deliveryPhone: "01711000001",
      deliveryFeeBdt: 60,
      note: "Call first",
      totalBdt: 1060,
    });
    const { businesses } = await getMapBusinesses(ctx);
    expect(businesses.find((b) => b.id === result.businessId)).toMatchObject({
      latitude: pin.latitude,
      longitude: pin.longitude,
      openOrderCount: 1,
      openOrderStage: "New",
      markerColor: "yellow",
    });
    expect(await getContactSales(ctx, contactId)).toMatchObject({
      business: { id: result.businessId, linked: true },
      orderCount: 1,
      recentOrders: [{ stage: { name: "New" } }],
    });
  });

  integrationTest("records a repeated submission once", async () => {
    const contactId = await addContact({ pushName: "Twice" });
    const input = order(contactId, {
      customer: { name: "Twice", phone: "01711000002", type: "person" },
    });
    const first = await createChatOrder(ctx, input);
    const orders = await count("salesOrders");
    const second = await createChatOrder(ctx, input);
    expect(second.orderNumber).toBe(first.orderNumber);
    expect(await count("salesOrders")).toBe(orders);
  });

  integrationTest("saves one customer for two orders at once", async () => {
    const contactId = await addContact({ pushName: "Busy" });
    const before = await count("salesBusinesses");
    const customer = {
      name: "Busy",
      phone: "01711000003",
      type: "person",
    } as const;
    const [a, b] = await Promise.all([
      createChatOrder(ctx, order(contactId, { customer })),
      createChatOrder(ctx, order(contactId, { customer })),
    ]);
    expect(a.businessId).toBe(b.businessId);
    expect(await count("salesBusinesses")).toBe(before + 1);
  });

  integrationTest(
    "recognises a customer by phone on another channel, never by name",
    async () => {
      const whatsapp = await addContact({
        pushName: "Rahima",
        phoneNumber: "8801711000004",
      });
      const messenger = await addContact({ pushName: "Rahima Begum" });
      const namesake = await addContact({ pushName: "Rahima" });
      const first = await createChatOrder(
        ctx,
        order(whatsapp, {
          customer: { name: "Rahima", phone: "01711000004", type: "person" },
        }),
      );
      const same = await createChatOrder(
        ctx,
        order(messenger, {
          customer: {
            name: "Rahima",
            phone: "+8801711-000004",
            type: "person",
          },
        }),
      );
      expect(same).toMatchObject({
        businessId: first.businessId,
        customerCreated: false,
      });
      const other = await createChatOrder(
        ctx,
        order(namesake, {
          customer: { name: "Rahima", phone: "01711000005", type: "person" },
        }),
      );
      expect(other.businessId).not.toBe(first.businessId);
    },
  );

  integrationTest("keeps the saved address unless asked", async () => {
    const contactId = await addContact({ pushName: "Mover" });
    const customer = {
      name: "Mover",
      phone: "01711000006",
      type: "business",
    } as const;
    const { businessId } = await createChatOrder(
      ctx,
      order(contactId, { customer }),
    );
    const elsewhere = {
      customer,
      address: "Road 11, Banani, Dhaka",
      pin: { latitude: 23.7936, longitude: 90.4043 },
    };
    const gift = order(contactId, elsewhere);
    await createChatOrder(ctx, gift);
    expect(await getBusiness(ctx, businessId)).toMatchObject({
      address: "House 4, Mirpur 10, Dhaka",
      latitude: pin.latitude,
      customerType: "business",
    });
    expect((await getOrder(ctx, gift.id))?.deliveryAddress).toBe(
      "Road 11, Banani, Dhaka",
    );

    await createChatOrder(
      ctx,
      order(contactId, { ...elsewhere, saveAddress: true }),
    );
    expect(await getBusiness(ctx, businessId)).toMatchObject({
      address: "Road 11, Banani, Dhaka",
      latitude: 23.7936,
    });

    // A new address nobody could place must not keep the old pin.
    await createChatOrder(
      ctx,
      order(contactId, {
        customer,
        address: "Somewhere unknown",
        pin: undefined,
        saveAddress: true,
      }),
    );
    expect((await getBusiness(ctx, businessId))?.latitude).toBeNull();
  });

  integrationTest("offers the last order at today's price", async () => {
    const contactId = await addContact({ pushName: "Again" });
    await createChatOrder(
      ctx,
      order(contactId, {
        customer: { name: "Again", phone: "01711000007", type: "person" },
      }),
    );
    expect((await getChatOrderStart(ctx, contactId)).lastOrder).toMatchObject({
      deliveryFeeBdt: 60,
      items: [{ productId, quantity: 2, unitPriceBdt: 550 }],
    });
  });

  integrationTest("refuses incomplete orders and hidden chats", async () => {
    const contactId = await addContact({ pushName: "Nobody" });
    const before = await count("salesBusinesses");
    const refused = (input: ChatOrderInput, using = ctx) =>
      createChatOrder(using, input).then(
        () => "accepted",
        (error: Error) => error.message,
      );
    expect(await refused(order(contactId, { items: [] }))).toMatch(/one item/);
    expect(await refused(order(contactId, { address: " " }))).toMatch(
      /address/,
    );
    expect(
      await refused(
        order(contactId, { customer: { name: "Nobody", type: "person" } }),
      ),
    ).toMatch(/phone/);
    expect(
      await refused(order(contactId), {
        ...ctx,
        canSeeContact: async () => false,
      }),
    ).toMatch(/not found/);
    // Nothing is half saved when the plan has no room for the order.
    expect(
      await refused(
        order(contactId, {
          customer: { name: "Nobody", phone: "01711000099", type: "person" },
        }),
        {
          ...ctx,
          entitlements: {
            planName: "Tiny",
            limits: { businesses: null, ordersPerMonth: 0 },
          } as never,
        },
      ),
    ).toMatch(/Tiny plan/);
    expect(await count("salesBusinesses")).toBe(before);
  });

  integrationTest("moves an order through the steps", async () => {
    const contactId = await addContact({ pushName: "Steps" });
    const input = order(contactId, {
      customer: { name: "Steps", phone: "01711000008", type: "person" },
      fulfilment: "pickup",
    });
    await createChatOrder(ctx, input);
    // No delivery, so no address and no charge.
    expect(await getOrder(ctx, input.id)).toMatchObject({
      deliveryAddress: null,
      totalBdt: 1000,
    });
    const stage = async () => (await getOrder(ctx, input.id))?.stage?.name;
    const stages = await getOrderStages(ctx);
    expect(stages.map((s) => s.name)).toEqual([
      "New",
      "Confirmed",
      "On the way",
      "Delivered",
      "Cancelled",
    ]);

    await setOrderStage(ctx, input.id, stages[2].id);
    expect(await stage()).toBe("On the way");
    // A courier moves the status alone.
    await ctx.db
      .updateTable("salesOrders")
      .set({ status: "COMPLETED" })
      .where("id", "=", input.id)
      .execute();
    expect(await stage()).toBe("Delivered");
    await setOrderStage(ctx, input.id, stages[1].id);
    expect(await getOrder(ctx, input.id)).toMatchObject({
      status: "PENDING",
      stage: { name: "Confirmed" },
    });

    // Rename, add, reorder and remove the step the order stands at.
    await saveOrderStages(ctx, [
      { ...stages[0], name: "Received" },
      { name: "Cooking", status: "PENDING" },
      stages[3],
      stages[4],
    ]);
    expect((await getOrderStages(ctx)).map((s) => s.name)).toEqual([
      "Received",
      "Cooking",
      "Delivered",
      "Cancelled",
    ]);
    expect(await stage()).toBe("Received");
    const refused = (list: Parameters<typeof saveOrderStages>[1]) =>
      saveOrderStages(ctx, list).then(
        () => "accepted",
        (error: Error) => error.message,
      );
    expect(await refused([stages[0], stages[3]])).toMatch(/cancelled step/);
    expect(await refused([stages[0], stages[0], stages[3], stages[4]])).toMatch(
      /same name/,
    );
    expect(
      await refused([
        { ...stages[0], status: "COMPLETED" },
        { name: "Open", status: "PENDING" },
        stages[4],
      ]),
    ).toMatch(/cannot change/);
  });

  integrationTest(
    "keeps the delivery charge when lines are edited",
    async () => {
      const contactId = await addContact({ pushName: "Edit" });
      const input = order(contactId, {
        customer: { name: "Edit", phone: "01711000009", type: "person" },
      });
      await createChatOrder(ctx, input);
      await updateOrder(ctx, {
        id: input.id,
        items: [{ productId, quantity: 1, unitPriceBdt: 500 }],
      });
      expect((await getOrder(ctx, input.id))?.totalBdt).toBe(560);
      expect(
        (await getOrders(ctx)).find((o) => o.id === input.id),
      ).toMatchObject({ totalBdt: 560, stage: { name: expect.any(String) } });
    },
  );

  integrationTest("takes an order without a chat", async () => {
    const phone = "01799000001";
    const input = order(null, {
      customer: { name: "Phone Customer", phone, type: "person" },
      orderedAt: "2026-01-05T06:00:00.000Z",
      payment: { amountBdt: 100, method: "cash" },
    });
    const first = await createChatOrder(ctx, input);
    expect(first).toMatchObject({
      customerCreated: true,
      customerName: "Phone Customer",
      onMap: true,
      totalBdt: 1060,
    });
    const saved = await ctx.db
      .selectFrom("salesOrders")
      .select(["source", "contactId", "orderedAt", "stageId", "tracksPayment"])
      .where("id", "=", first.orderId)
      .executeTakeFirstOrThrow();
    expect(saved).toMatchObject({
      source: "manual",
      contactId: null,
      tracksPayment: true,
    });
    expect(saved.stageId).not.toBeNull();
    expect(saved.orderedAt?.toISOString()).toBe("2026-01-05T06:00:00.000Z");

    // The same phone is the same customer, whoever writes the order down.
    const second = await createChatOrder(
      ctx,
      order(null, { customer: { name: "Other", phone, type: "person" } }),
    );
    expect(second).toMatchObject({
      businessId: first.businessId,
      customerCreated: false,
    });
    const start = await getChatOrderStart(ctx, undefined, first.businessId);
    expect(start.customer).toMatchObject({ name: "Phone Customer", phone });
    expect(start.lastOrder?.items).toHaveLength(1);
    expect(
      (await getChatOrderStart(ctx, undefined)).customer.businessId,
    ).toBeNull();

    // Another number for this order must not move it to another customer.
    const third = await createChatOrder(
      ctx,
      order(null, {
        businessId: first.businessId,
        customer: { name: "", phone: "01799000002", type: "person" },
      }),
    );
    expect(third.businessId).toBe(first.businessId);

    await ctx.db
      .updateTable("salesBusinesses")
      .set({ isActive: false })
      .where("id", "=", first.businessId)
      .execute();
    await expect(
      createChatOrder(ctx, order(null, { businessId: first.businessId })),
    ).rejects.toThrow("archived");
  });
});
