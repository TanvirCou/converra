import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import {
  BUSINESS_TYPES,
  type ChatOrderInput,
  ROLE_PERMISSION_PRESETS,
} from "@converra/shared";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { salesActions } from "./actions.js";
import { createChatOrder, getChatOrderStart } from "./chat-order.service.js";
import { getSalesDb, type SalesContext } from "./context.js";
import {
  getOrder,
  getOrderBoard,
  getOrders,
  updateOrder,
} from "./orders.service.js";
import {
  createProduct,
  getProducts,
  setProductAvailable,
  updateProduct,
} from "./products.service.js";
import { getSalesSettings, saveSalesSettings } from "./settings.service.js";
import { getOrderStages, setOrderStage } from "./stages.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

const size = {
  name: "Size",
  pick: "one" as const,
  choices: [
    { name: "Regular", priceBdt: 0 },
    { name: "Large", priceBdt: 80 },
  ],
};
const large = [{ option: "Size", name: "Large" }];

describe("business types", () => {
  const companyId = crypto.randomUUID();
  let ctx: SalesContext;
  let contactId = "";
  let burgerId = "";

  const order = (changes: Partial<ChatOrderInput> = {}): ChatOrderInput => ({
    id: crypto.randomUUID(),
    contactId,
    customer: { name: "Karim", type: "person" },
    fulfilment: "dine_in",
    tableName: " 5 ",
    items: [
      {
        productId: burgerId,
        sourceProductName: "Burger (Large)",
        quantity: 2,
        unitPriceBdt: 330,
        choices: large,
      },
    ],
    ...changes,
  });
  const stageNames = async () =>
    (await getOrderStages(ctx)).map((stage) => stage.name);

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
    contactId = (
      await ctx.db
        .insertInto("contacts")
        .values({ pushName: "Karim" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    burgerId = (
      await createProduct(ctx, {
        name: "Burger",
        priceBdt: 250,
        category: " Mains ",
        options: [size],
      })
    ).productId;
  });

  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  integrationTest("starts without a type and keeps the steps", async () => {
    expect(await getSalesSettings(ctx)).toMatchObject({
      businessType: null,
      deliveryFees: [],
    });
    const before = await getOrderStages(ctx);
    await saveSalesSettings(ctx, { businessType: "distributor" });
    expect(await getOrderStages(ctx)).toEqual(before);
    expect((await getChatOrderStart(ctx, contactId)).customer.type).toBe(
      "business",
    );
  });

  integrationTest("gives every type its own steps", async () => {
    const [first] = await getOrderStages(ctx);
    for (const type of ["distributor", "shop", "restaurant"] as const) {
      await saveSalesSettings(ctx, {
        businessType: type,
        useSuggestedSteps: true,
      });
      expect(await stageNames()).toEqual(
        BUSINESS_TYPES[type].steps.map((step) => step.name),
      );
    }
    expect(
      (await getOrderStages(ctx))
        .filter((stage) => stage.deliveryOnly)
        .map((stage) => stage.name),
    ).toEqual(["On the way"]);
    // A step both types have is the same step, so its orders stay there.
    expect((await getOrderStages(ctx))[0]).toEqual(first);
  });

  integrationTest("saves delivery charges without the type", async () => {
    const deliveryFees = [{ name: "Inside Dhaka", priceBdt: 70 }];
    await saveSalesSettings(ctx, { deliveryFees });
    expect(await getSalesSettings(ctx)).toMatchObject({
      businessType: "restaurant",
      deliveryFees,
    });
  });

  integrationTest("takes a table order through the kitchen", async () => {
    const noTable = createChatOrder(ctx, order({ tableName: " " }));
    await expect(noTable).rejects.toThrow("Enter the table.");

    const input = order({ note: "No onion" });
    expect((await createChatOrder(ctx, input)).totalBdt).toBe(660);
    const board = await getOrderBoard(ctx);
    expect(board.total).toBe(1);
    expect(board.orders[0]).toMatchObject({
      id: input.id,
      contactId,
      fulfilment: "dine_in",
      tableName: "5",
      note: "No onion",
      stage: { name: "New" },
      items: [{ name: "Burger (Large)", quantity: 2 }],
    });

    const stages = await getOrderStages(ctx);
    const at = (name: string) => stages.find((s) => s.name === name)?.id ?? "";
    await setOrderStage(ctx, input.id, at("Cooking"));
    expect((await getOrderBoard(ctx)).orders[0].stage?.name).toBe("Cooking");
    await setOrderStage(ctx, input.id, at("Delivered"));
    expect(await getOrderBoard(ctx)).toEqual({ orders: [], total: 0 });
  });

  integrationTest("keeps the choices when an order is edited", async () => {
    const [listed] = await getOrders(ctx);
    expect(listed.items[0].choices).toEqual(large);
    await updateOrder(ctx, {
      id: listed.id,
      items: listed.items.map((item) => ({
        ...item,
        sourceProductName: item.name,
        quantity: 3,
      })),
    });
    expect((await getOrder(ctx, listed.id))?.items[0]).toMatchObject({
      quantity: 3,
      choices: large,
    });
  });

  integrationTest("repeats an order at today's price", async () => {
    const repeated = async () =>
      (await getChatOrderStart(ctx, contactId)).lastOrder?.items;
    const burger = {
      name: "Burger",
      priceBdt: 300,
      wholesalePriceBdt: 200,
      wholesaleMinQty: 3,
      options: [size],
    };
    await updateProduct(ctx, burgerId, burger);
    // Three of them: the wholesale price, and the larger size.
    expect(await repeated()).toMatchObject([
      { unitPriceBdt: 280, choices: large },
    ]);

    await setProductAvailable(ctx, burgerId, false);
    expect(await repeated()).toBeUndefined();
    await setProductAvailable(ctx, burgerId, true);

    await updateProduct(ctx, burgerId, {
      ...burger,
      options: [{ ...size, choices: size.choices.slice(0, 1) }],
    });
    expect(await repeated()).toBeUndefined();
    expect((await getProducts(ctx))[0]).toMatchObject({
      isAvailable: true,
      options: [{ choices: [{ name: "Regular", priceBdt: 0 }] }],
    });
  });

  test("refuses incomplete products", () => {
    const problem = (product: object) =>
      salesActions.createProduct.args.safeParse([{ name: "Oil", ...product }])
        .error?.issues[0].message;
    expect(problem({ options: [size] })).toBeUndefined();
    expect(problem({ wholesalePriceBdt: 90 })).toMatch(/quantity it starts/);
    expect(problem({ options: [size, size] })).toMatch(/same name/);
    expect(problem({ options: [{ ...size, choices: [] }] })).toMatch(/choice/);
  });
});
