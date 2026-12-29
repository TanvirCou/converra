import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { ROLE_PERMISSION_PRESETS, type StockInput } from "@converra/shared";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { salesActions } from "./actions.js";
import { bulkDeleteBusinesses, createBusiness } from "./businesses.service.js";
import { getSalesDb, type SalesContext } from "./context.js";
import { handleSteadfastWebhook } from "./courier.service.js";
import {
  bulkDeleteOrders,
  cancelOrder,
  createOrder,
  getOrder,
  getOrderBoard,
  updateOrder,
} from "./orders.service.js";
import {
  getPaymentsReceived,
  recordPayment,
  voidPayment,
} from "./payments.service.js";
import { createProduct, getProducts } from "./products.service.js";
import {
  assignRider,
  createRiderLink,
  findRiderBySecret,
  getDeliveries,
  getRiderDay,
  receiveRiderCash,
  saveRider,
  setRiderActive,
  updateDelivery,
} from "./riders.service.js";
import { getOrderStages, setOrderStage } from "./stages.service.js";
import {
  changeStock,
  getStock,
  getStockHistory,
  setLowStock,
  stopCounting,
} from "./stock.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

describe("stock and riders", () => {
  const companyId = crypto.randomUUID();
  let ctx: SalesContext;
  let customer: string;

  const product = async (name: string, count?: number) => {
    const { productId } = await createProduct(ctx, { name, priceBdt: 100 });
    if (count !== undefined) await stock(productId, "count", count);
    return productId;
  };
  const stock = (
    productId: string,
    kind: StockInput["kind"],
    quantity: number,
    id: string = crypto.randomUUID(),
  ) => changeStock(ctx, { id, productId, kind, quantity });
  const left = async (id: string) =>
    (await getProducts(ctx)).find((p) => p.id === id)?.stockQty;
  const line = (productId: string, quantity: number) => ({
    productId,
    sourceProductName: "Item",
    quantity,
    unitPriceBdt: 100,
  });
  const order = async (
    productId: string,
    quantity: number,
    more: Partial<Parameters<typeof createOrder>[1]> = {},
  ) =>
    (
      await createOrder(ctx, {
        businessId: customer,
        items: [line(productId, quantity)],
        ...more,
      })
    ).orderId;
  const stage = async (status: string) =>
    (await getOrderStages(ctx)).find((s) => s.status === status)?.id ?? "";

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
    customer = (
      await createBusiness(ctx, { name: "Karim", phoneRaw: "01711000111" })
    ).businessId;
  });

  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  integrationTest("follows an order through every change", async () => {
    const rice = await product("Rice", 10);
    const tea = await product("Tea", 5);
    const id = await order(rice, 4);
    expect(await left(rice)).toBe(6);
    // Another quantity, and another product.
    await updateOrder(ctx, { id, items: [line(rice, 1), line(tea, 2)] });
    expect([await left(rice), await left(tea)]).toEqual([9, 3]);
    // Delivering it takes nothing more.
    await setOrderStage(ctx, id, await stage("COMPLETED"));
    expect(await left(rice)).toBe(9);
    await setOrderStage(ctx, id, await stage("CANCELLED"));
    await cancelOrder(ctx, id);
    expect([await left(rice), await left(tea)]).toEqual([10, 5]);
    await setOrderStage(ctx, id, await stage("PENDING"));
    expect([await left(rice), await left(tea)]).toEqual([9, 3]);
    await bulkDeleteOrders(ctx, [id]);
    expect([await left(rice), await left(tea)]).toEqual([10, 5]);
    const [latest] = await getStockHistory(ctx, rice);
    expect(latest).toMatchObject({
      kind: "order",
      quantity: 1,
      stockAfter: 10,
    });
    expect(latest.note).toBe("Order deleted");
  });

  integrationTest("refuses more than there is, unless told to", async () => {
    const soap = await product("Soap", 3);
    // Two lines of one product count together.
    await expect(
      createOrder(ctx, {
        businessId: customer,
        items: [line(soap, 2), line(soap, 2)],
      }),
    ).rejects.toMatchObject({
      message: "Not enough in stock: Soap (3 left).",
      extra: { short: true },
    });
    expect(await left(soap)).toBe(3);
    await order(soap, 4, { allowShort: true });
    expect(await left(soap)).toBe(-1);
    expect((await getStock(ctx)).counted[0]).toMatchObject({
      name: "Soap",
      isLow: true,
    });
  });

  integrationTest("sells the last one only once", async () => {
    const last = await product("Last one", 1);
    const results = await Promise.allSettled([order(last, 1), order(last, 1)]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(await left(last)).toBe(0);
  });

  integrationTest("leaves out orders the count did not include", async () => {
    const oil = await product("Oil");
    const before = await order(oil, 5);
    expect(await left(oil)).toBeNull();
    await expect(stock(oil, "received", 1)).rejects.toThrow("Count this");
    await stock(oil, "count", 20);
    // Sold before the count, so cancelling it adds nothing.
    await cancelOrder(ctx, before);
    // Entered now, but for a day before the count.
    await order(oil, 5, { orderedAt: "2026-01-01T06:00:00.000Z" });
    expect(await left(oil)).toBe(20);
    const id = await order(oil, 5);
    expect(await left(oil)).toBe(15);
    // Not counted for a while: the old order is not in the new count either.
    await stopCounting(ctx, oil);
    expect(await left(oil)).toBeNull();
    await stock(oil, "count", 8);
    await cancelOrder(ctx, id);
    expect(await left(oil)).toBe(8);
  });

  integrationTest("adds, writes off and counts again", async () => {
    const salt = await product("Salt", 5);
    const id = crypto.randomUUID();
    await stock(salt, "received", 2.5, id);
    await stock(salt, "received", 2.5, id);
    expect(await left(salt)).toBe(7.5);
    await expect(stock(salt, "lost", 8)).rejects.toThrow("Only 7.5 Salt");
    await stock(salt, "lost", 1.5);
    await order(salt, 2);
    await stock(salt, "count", 3);
    const history = await getStockHistory(ctx, salt);
    expect(history.map((m) => [m.kind, m.quantity, m.stockAfter])).toEqual([
      ["count", -1, 3],
      ["order", -2, 4],
      ["lost", -1.5, 6],
      ["received", 2.5, 7.5],
      ["count", 5, 5],
    ]);
    await setLowStock(ctx, salt, 3);
    const low = async () =>
      (await getStock(ctx)).counted.find((p) => p.id === salt)?.isLow;
    expect(await low()).toBe(true);
    await setLowStock(ctx, salt, undefined);
    expect(await low()).toBe(false);
  });

  integrationTest("returns goods a courier or a deletion undoes", async () => {
    const milk = await product("Milk", 10);
    await order(milk, 3, { externalOrderId: "CN-1" });
    expect(await left(milk)).toBe(7);
    const event = (status: string) =>
      handleSteadfastWebhook(ctx, { invoice: "CN-1", status });
    await event("cancelled");
    await event("cancelled");
    expect(await left(milk)).toBe(10);
    const shop = (await createBusiness(ctx, { name: "Gone" })).businessId;
    await order(milk, 2, { businessId: shop });
    expect(await left(milk)).toBe(8);
    await bulkDeleteBusinesses(ctx, [shop]);
    expect(await left(milk)).toBe(10);
  });

  const rider = async (name: string) =>
    (await saveRider(ctx, { name, phone: "01811000111" })).riderId;
  const findRider = async (id: string) =>
    (await getDeliveries(ctx)).riders.find((r) => r.id === id);

  integrationTest("delivers an order and hands over the cash", async () => {
    const egg = await product("Egg");
    const rahim = await rider("Rahim");
    const id = await order(egg, 5);
    await recordPayment(ctx, {
      id: crypto.randomUUID(),
      orderId: id,
      kind: "payment",
      amountBdt: 100,
      method: "bkash",
    });
    await expect(
      updateDelivery(ctx, id, { step: "deliver", cashBdt: 0 }),
    ).rejects.toThrow("Give the order to a rider");
    await assignRider(ctx, id, rahim);
    const { secret } = await createRiderLink(ctx, rahim);
    expect((await findRiderBySecret(ctx, secret))?.id).toBe(rahim);
    const day = await getRiderDay(ctx, rahim, "Shop");
    expect(day).toMatchObject({ shopName: "Shop", riderName: "Rahim" });
    expect(day.stops).toMatchObject([
      { id, customerName: "Karim", phone: "01711000111", collectBdt: 400 },
    ]);

    await updateDelivery(ctx, id, { step: "start" }, rahim);
    expect((await getOrder(ctx, id))?.rider?.status).toBe("on_way");
    const [card] = (await getOrderBoard(ctx)).orders.filter((o) => o.id === id);
    expect(card.rider?.name).toBe("Rahim");
    await expect(
      updateDelivery(ctx, id, { step: "deliver", cashBdt: 401 }, rahim),
    ).rejects.toThrow("Only ৳400 is due");
    const done = { step: "deliver", cashBdt: 400 } as const;
    await Promise.all([
      updateDelivery(ctx, id, done, rahim),
      updateDelivery(ctx, id, done, rahim),
    ]);
    const saved = await getOrder(ctx, id);
    expect(saved).toMatchObject({
      status: "COMPLETED",
      stage: { status: "COMPLETED" },
      balance: { state: "paid", paidBdt: 500 },
      rider: { status: "delivered" },
    });
    expect(saved?.payments.at(-1)?.recordedBy).toBe("Rahim");
    expect(await findRider(rahim)).toMatchObject({
      cashBdt: 400,
      deliveredToday: 1,
      openCount: 0,
    });
    expect((await getPaymentsReceived(ctx, "today", 1)).withRidersBdt).toBe(
      400,
    );

    await expect(setRiderActive(ctx, rahim, false)).rejects.toThrow("holds");
    await expect(receiveRiderCash(ctx, rahim, 300)).rejects.toThrow(
      "now holds ৳400",
    );
    await receiveRiderCash(ctx, rahim, 400);
    await receiveRiderCash(ctx, rahim, 400);
    expect((await findRider(rahim))?.cashBdt).toBe(0);
    await setRiderActive(ctx, rahim, false);
    expect(await findRiderBySecret(ctx, secret)).toBeUndefined();
  });

  integrationTest("keeps a rider to their own open orders", async () => {
    const egg = await product("Egg again");
    const [one, two] = [await rider("One"), await rider("Two")];
    const id = await order(egg, 1);
    await assignRider(ctx, id, one);
    const fail = { step: "fail", reason: "Phone is off" } as const;
    await expect(updateDelivery(ctx, id, fail, two)).rejects.toThrow(
      "no longer yours",
    );
    await expect(setRiderActive(ctx, one, false)).rejects.toThrow("1 open");
    await updateDelivery(ctx, id, fail, one);
    expect((await getRiderDay(ctx, one, "")).stops).toEqual([]);
    // Still open, and the shop sees why.
    const seen = (await getDeliveries(ctx)).orders.find((o) => o.id === id);
    expect(seen?.rider).toMatchObject({ status: "failed", note: fail.reason });
    await assignRider(ctx, id, two);
    expect((await getOrder(ctx, id))?.rider).toMatchObject({
      name: "Two",
      status: "assigned",
      note: null,
    });
    await cancelOrder(ctx, id);
    expect((await getRiderDay(ctx, two, "")).stops).toEqual([]);
    await expect(
      updateDelivery(ctx, id, { step: "deliver", cashBdt: 0 }, two),
    ).rejects.toThrow("closed");
    await expect(assignRider(ctx, id, one)).rejects.toThrow("no longer open");

    // A new link ends the old one.
    const first = await createRiderLink(ctx, two);
    await createRiderLink(ctx, two);
    expect(await findRiderBySecret(ctx, first.secret)).toBeUndefined();
  });

  integrationTest("does not count a payment taken back", async () => {
    const id = await order(await product("Pen"), 1);
    const kamal = await rider("Kamal");
    await assignRider(ctx, id, kamal);
    await updateDelivery(ctx, id, { step: "deliver", cashBdt: 100 });
    const payment = (await getOrder(ctx, id))?.payments[0];
    await voidPayment(ctx, payment?.id ?? "");
    expect((await findRider(kamal))?.cashBdt).toBe(0);
  });

  test("asks for the right permissions", () => {
    const { changeStock, assignRider, createRiderLink, getDeliveries } =
      salesActions;
    expect(changeStock.permission).toBe("can_change_stock");
    expect(assignRider.permission).toBe("can_deliver_orders");
    expect(getDeliveries.permission).toBe("can_deliver_orders");
    expect(createRiderLink.permission).toBe("can_manage_connections");
    expect([changeStock.write, assignRider.write]).toEqual([true, true]);
  });
});
