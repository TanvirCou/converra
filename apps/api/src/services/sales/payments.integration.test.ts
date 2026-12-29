import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import {
  type ChatOrderInput,
  PAYMENTS_PAGE_SIZE,
  type PaymentInput,
  ROLE_PERMISSION_PRESETS,
} from "@converra/shared";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { salesActions } from "./actions.js";
import {
  bulkDeleteBusinesses,
  createBusiness,
  getBusiness,
} from "./businesses.service.js";
import { getContactSales } from "./chat-link.service.js";
import { createChatOrder } from "./chat-order.service.js";
import { getSalesDb, type SalesContext } from "./context.js";
import { getSalesToday } from "./dashboard.service.js";
import { getContactInvoices, getOrderChat } from "./invoice-chat.service.js";
import {
  bulkDeleteOrders,
  cancelOrder,
  createOrder,
  getOrder,
  getOrderBoard,
  getOrders,
  updateOrder,
} from "./orders.service.js";
import {
  getCustomerDues,
  getPaymentsReceived,
  issueInvoice,
  receiveCustomerPayment,
  recordPayment,
  voidPayment,
} from "./payments.service.js";
import { getSalesSettings, saveSalesSettings } from "./settings.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

describe("payments", () => {
  const companyId = crypto.randomUUID();
  let ctx: SalesContext;

  const customer = async (name: string) =>
    (await createBusiness(ctx, { name })).businessId;
  const order = async (businessId: string, total: number, day = 1) =>
    (
      await createOrder(ctx, {
        businessId,
        orderedAt: `2026-01-0${day}T06:00:00.000Z`,
        items: [
          { sourceProductName: "Soap", quantity: 1, unitPriceBdt: total },
        ],
      })
    ).orderId;
  const pay = (
    orderId: string,
    amountBdt: number,
    more: Partial<PaymentInput> = {},
  ) =>
    recordPayment(ctx, {
      id: crypto.randomUUID(),
      orderId,
      kind: "payment",
      method: "cash",
      amountBdt,
      ...more,
    });
  const balance = async (orderId: string) =>
    (await getOrder(ctx, orderId))?.balance;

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
  });

  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  integrationTest("pays an order in parts", async () => {
    const id = await order(await customer("Parts"), 500);
    expect(await balance(id)).toMatchObject({ state: "unpaid", dueBdt: 500 });
    const first = crypto.randomUUID();
    await pay(id, 200, { id: first });
    // The form sent again.
    await pay(id, 200, { id: first });
    await expect(pay(id, 250, { id: first })).rejects.toThrow(
      "৳200 was already recorded",
    );
    expect(await balance(id)).toMatchObject({ state: "partial", dueBdt: 300 });
    await expect(pay(id, 300.01)).rejects.toThrow("Only ৳300 is due");
    await pay(id, 300, { method: "bkash", reference: " abc123 " });
    expect(await balance(id)).toMatchObject({ state: "paid", dueBdt: 0 });
    await expect(pay(id, 1)).rejects.toThrow("Nothing is due");
    expect((await getOrder(ctx, id))?.payments).toMatchObject([
      { amountBdt: 200, method: "cash" },
      { amountBdt: 300, method: "bkash", reference: "ABC123" },
    ]);
    expect((await getOrders(ctx)).find((o) => o.id === id)?.balance.state).toBe(
      "paid",
    );
    // Editing the order below what was paid owes the difference back.
    await updateOrder(ctx, {
      id,
      items: [{ sourceProductName: "Soap", quantity: 1, unitPriceBdt: 450 }],
    });
    expect(await balance(id)).toMatchObject({ state: "refund", refundBdt: 50 });
  });

  integrationTest("two payments at once cannot overpay", async () => {
    const id = await order(await customer("Race"), 100);
    const results = await Promise.allSettled([pay(id, 100), pay(id, 100)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await balance(id)).toMatchObject({ state: "paid", paidBdt: 100 });
  });

  integrationTest("refuses a transaction ID used before", async () => {
    const business = await customer("Reference");
    const [a, b] = [await order(business, 100), await order(business, 100)];
    const trx = { method: "bkash", reference: "TRX9" } as const;
    const results = await Promise.allSettled([
      pay(a, 100, trx),
      pay(b, 100, { ...trx, reference: "trx9" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    // The same digits at another service are another transaction.
    const open = (await balance(a))?.dueBdt ? a : b;
    await pay(open, 100, { ...trx, method: "nagad" });
  });

  integrationTest("refunds a cancelled order", async () => {
    const id = await order(await customer("Refund"), 400);
    await pay(id, 150);
    await cancelOrder(ctx, id);
    expect(await balance(id)).toMatchObject({
      state: "refund",
      dueBdt: 0,
      refundBdt: 150,
    });
    await expect(pay(id, 10)).rejects.toThrow("Nothing is due");
    await expect(pay(id, 151, { kind: "refund" })).rejects.toThrow(
      "Only ৳150 was paid",
    );
    await pay(id, 150, { kind: "refund" });
    expect(await balance(id)).toMatchObject({ state: "none", paidBdt: 0 });
    const [payment, refund] = (await getOrder(ctx, id))?.payments ?? [];
    await expect(voidPayment(ctx, payment.id)).rejects.toThrow(
      "Undo the refund first",
    );
    await voidPayment(ctx, refund.id);
    await voidPayment(ctx, payment.id);
    expect(await balance(id)).toMatchObject({ state: "none", refundBdt: 0 });
    expect((await getOrder(ctx, id))?.payments.map((p) => p.voided)).toEqual([
      true,
      true,
    ]);
  });

  integrationTest("keeps orders that have payments", async () => {
    const business = await customer("Keep");
    const id = await order(business, 100);
    await pay(id, 40);
    await expect(bulkDeleteOrders(ctx, [id])).rejects.toThrow("cannot be");
    await expect(bulkDeleteBusinesses(ctx, [business])).rejects.toThrow(
      "Archive the customer",
    );
    const [payment] = (await getOrder(ctx, id))?.payments ?? [];
    await voidPayment(ctx, payment.id);
    await bulkDeleteOrders(ctx, [id]);
    expect(await getOrder(ctx, id)).toBeNull();
  });

  integrationTest("spreads a customer's payment, oldest first", async () => {
    const business = await customer("Spread");
    const newer = await order(business, 300, 5);
    const older = await order(business, 200, 2);
    const input = {
      id: crypto.randomUUID(),
      amountBdt: 350,
      method: "bank" as const,
      reference: "CHQ1",
    };
    expect(await receiveCustomerPayment(ctx, business, input)).toMatchObject({
      orderCount: 2,
    });
    await receiveCustomerPayment(ctx, business, input);
    expect(await balance(older)).toMatchObject({ state: "paid" });
    expect(await balance(newer)).toMatchObject({ dueBdt: 150 });
    expect(
      (await getBusiness(ctx, business))?.orders.map((o) => o.balance.dueBdt),
    ).toEqual([150, 0]);
    await expect(
      receiveCustomerPayment(ctx, business, {
        ...input,
        id: crypto.randomUUID(),
        reference: undefined,
        amountBdt: 151,
      }),
    ).rejects.toThrow("owes ৳150");
  });

  integrationTest("does not call an old order unpaid", async () => {
    const business = await customer("Old");
    const id = await order(business, 900);
    await ctx.db
      .updateTable("salesOrders")
      .set({ tracksPayment: false, status: "COMPLETED" })
      .where("id", "=", id)
      .execute();
    expect(await balance(id)).toMatchObject({ state: "none", dueBdt: 0 });
    const { customers } = await getCustomerDues(ctx, "Old");
    expect(customers.some((c) => c.businessId === business)).toBe(false);
    await pay(id, 400);
    expect(await balance(id)).toMatchObject({ state: "partial", dueBdt: 500 });
  });

  integrationTest("takes an advance with a chat order", async () => {
    const stranger = crypto.randomUUID();
    const { id: contactId } = await ctx.db
      .insertInto("contacts")
      .values({ pushName: "Rima" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const input = (amountBdt: number): ChatOrderInput => ({
      id: crypto.randomUUID(),
      contactId,
      customer: { name: "Rima", phone: "01711000111", type: "person" },
      fulfilment: "delivery",
      address: "House 1, Dhanmondi, Dhaka",
      deliveryFeeBdt: 60,
      items: [{ sourceProductName: "Bag", quantity: 1, unitPriceBdt: 940 }],
      payment: { amountBdt, method: "bkash", reference: "ADV1" },
    });
    await expect(createChatOrder(ctx, input(1001))).rejects.toThrow(
      "more than the order's total",
    );
    const good = input(200);
    await createChatOrder(ctx, good);
    // Sent again: the same order and the same single payment.
    await createChatOrder(ctx, good);
    expect(await balance(good.id)).toMatchObject({ paidBdt: 200, dueBdt: 800 });
    // A used transaction ID saves neither the payment nor the order.
    const reused = input(200);
    await expect(createChatOrder(ctx, reused)).rejects.toThrow("already");
    expect(await getOrder(ctx, reused.id)).toBeNull();
    expect(await getContactSales(ctx, contactId)).toMatchObject({
      dueBdt: 800,
      recentOrders: [{ balance: { state: "partial" } }],
    });

    // Its invoice can go to this chat, and to no other customer's.
    await ctx.db
      .insertInto("contacts")
      .values({ id: stranger, pushName: "Someone else" })
      .execute();
    expect(await getContactInvoices(ctx, contactId)).toMatchObject([
      {
        id: good.id,
        totalBdt: 1000,
        invoiceNumber: null,
        balance: { dueBdt: 800 },
      },
    ]);
    expect(await getContactInvoices(ctx, contactId, good.id)).toHaveLength(1);
    expect(await getContactInvoices(ctx, stranger, good.id)).toEqual([]);
    expect(await getOrderChat(ctx, good.id)).toEqual({ contactId });
    // A member who may not open the chat learns neither the chat nor orders.
    const outsider = { ...ctx, canSeeContact: async () => false };
    expect(await getOrderChat(outsider, good.id)).toEqual({ contactId: null });
    await expect(getContactInvoices(outsider, contactId)).rejects.toThrow(
      "Contact not found",
    );
    // A cancelled order gets no invoice, but keeps the one it has.
    const cancel = (status: "CANCELLED" | "PENDING") =>
      ctx.db
        .updateTable("salesOrders")
        .set({ status })
        .where("id", "=", good.id)
        .execute();
    await cancel("CANCELLED");
    expect(await getContactInvoices(ctx, contactId)).toEqual([]);
    await cancel("PENDING");

    expect(
      (await getOrderBoard(ctx)).orders.find((o) => o.id === good.id)?.balance,
    ).toMatchObject({ dueBdt: 800 });
  });

  integrationTest("adds up the period and the dues", async () => {
    const received = await getPaymentsReceived(ctx, "today", 1);
    const payments = [...received.payments];
    for (let page = 2; payments.length < received.paymentCount; page++) {
      const next = await getPaymentsReceived(ctx, "today", page);
      expect(next.page).toBe(page);
      expect(next.methods).toEqual(received.methods);
      payments.push(...next.payments);
    }
    expect(received.payments.length).toBeLessThanOrEqual(PAYMENTS_PAGE_SIZE);
    // No payment is on two pages, and none is left out.
    expect(new Set(payments.map((p) => p.id)).size).toBe(received.paymentCount);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    for (const { method, receivedBdt, refundedBdt } of received.methods) {
      const listed = (kind: string) =>
        sum(
          payments
            .filter((p) => p.method === method && p.kind === kind)
            .map((p) => p.amountBdt),
        );
      expect(listed("payment")).toBe(receivedBdt);
      expect(listed("refund")).toBe(refundedBdt);
    }
    const dues = await getCustomerDues(ctx);
    expect(dues.customers[0]).toMatchObject({ name: "Rima", dueBdt: 800 });
    expect(sum(dues.customers.map((c) => c.dueBdt))).toBe(dues.totalDueBdt);
    expect(dues.customers.some((c) => c.name === "Race")).toBe(false);
  });

  integrationTest(
    "shows dues ten at a time, and finds a customer",
    async () => {
      const before = await getCustomerDues(ctx);
      for (let i = 1; i <= 12; i++) {
        const { businessId } = await createBusiness(ctx, {
          name: `Paged ${i}`,
          phoneRaw: `+880 1799-0000${String(i).padStart(2, "0")}`,
        });
        await order(businessId, 5);
      }
      const first = await getCustomerDues(ctx);
      expect(first.customers).toHaveLength(PAYMENTS_PAGE_SIZE);
      expect(first.customerCount).toBe(before.customerCount + 12);
      const listed = [...first.customers];
      for (let page = 2; listed.length < first.customerCount; page++) {
        listed.push(...(await getCustomerDues(ctx, "", page)).customers);
      }
      expect(new Set(listed.map((c) => c.businessId)).size).toBe(
        first.customerCount,
      );
      // A search covers every page and leaves the sums alone.
      const found = await getCustomerDues(ctx, "01799000012");
      expect(found.customers.map((c) => c.name)).toEqual(["Paged 12"]);
      expect(found.totalDueBdt).toBe(first.totalDueBdt);
      expect((await getCustomerDues(ctx, "paged")).customerCount).toBe(12);
      // A page that is gone becomes the last one.
      expect(await getCustomerDues(ctx, "paged", 99)).toMatchObject({
        page: 2,
      });
      expect(await getCustomerDues(ctx, "nobody")).toMatchObject({
        page: 1,
        customers: [],
      });
    },
  );

  integrationTest("sums up today for the main dashboard", async () => {
    const manager = {
      ...ctx,
      permissions: ROLE_PERMISSION_PRESETS.owner,
    };
    const before = await getSalesToday(manager);
    expect(before).toMatchObject({
      openOrders: (await getOrderBoard(ctx)).total,
      dueBdt: (await getCustomerDues(ctx)).totalDueBdt,
      aiOrders: 0,
    });
    const business = await customer("Today");
    const place = async (orderedAt: string) =>
      (
        await createOrder(ctx, {
          businessId: business,
          orderedAt,
          items: [{ sourceProductName: "Soap", quantity: 1, unitPriceBdt: 70 }],
        })
      ).orderId;
    const now = Date.now();
    const id = await place(new Date(now).toISOString());
    // Neither yesterday's order nor tomorrow's is a sale of today.
    await place(new Date(now - 86_400_000).toISOString());
    await place(new Date(now + 86_400_000).toISOString());
    const after = await getSalesToday(manager);
    expect(after.soldTodayBdt).toBe(Number(before.soldTodayBdt) + 70);
    expect(after.openOrders).toBe(before.openOrders + 3);
    await cancelOrder(ctx, id);
    expect((await getSalesToday(manager)).soldTodayBdt).toBe(
      before.soldTodayBdt,
    );
    expect(await getSalesToday({ ...ctx, permissions: null })).toMatchObject({
      soldTodayBdt: null,
      dueBdt: null,
      aiOrders: null,
    });
  });

  integrationTest("numbers invoices without gaps or repeats", async () => {
    const business = await customer("Invoice");
    const ids = await Promise.all([1, 2, 3].map(() => order(business, 100)));
    const numbers = await Promise.all(
      [...ids, ids[0]].map(
        async (id) => (await issueInvoice(ctx, id)).invoiceNumber,
      ),
    );
    expect(numbers[3]).toBe(numbers[0]);
    expect(numbers.slice(0, 3).sort()).toEqual([1, 2, 3]);
    const cancelled = await order(business, 100);
    await cancelOrder(ctx, cancelled);
    await expect(issueInvoice(ctx, cancelled)).rejects.toThrow("cancelled");
  });

  integrationTest("keeps what the invoice says", async () => {
    await saveSalesSettings(ctx, {
      invoice: { name: " Karim Traders ", address: "Mirpur", phone: "" },
    });
    await saveSalesSettings(ctx, { businessType: "shop" });
    expect((await getSalesSettings(ctx)).invoice).toEqual({
      name: "Karim Traders",
      address: "Mirpur",
      phone: null,
      note: null,
    });
  });

  test("checks amounts and who may do what", () => {
    const { recordPayment: record } = salesActions;
    const input = {
      id: crypto.randomUUID(),
      orderId: crypto.randomUUID(),
      kind: "payment",
      method: "cash",
    };
    const parsed = (amountBdt: number) =>
      record.args.safeParse([{ ...input, amountBdt }]).success;
    expect([10, 0.01, 0.001, 0, -5].map(parsed)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(record.permission).toBe("can_take_payments");
    expect(salesActions.voidPayment.permission).toBe("can_void_payments");
    for (const name of ["getPaymentsReceived", "getCustomerDues"]) {
      expect(salesActions[name].permission).toBe("can_view_revenue");
    }
  });
});
