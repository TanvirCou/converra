import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { AiOrchestratorService } from "../services/ai-agent/ai-orchestrator.service.js";
import { syncConnectionAllowance } from "../services/billing/entitlements.service.js";
import { createCompany } from "../services/company/core.js";
import { runScheduledCourierSync } from "../services/saas-scheduler.service.js";
import {
  clearTenantConnection,
  getSchemaName,
  getTenantConnection,
} from "../services/tenant.service.js";
import { createConnectionSession } from "../services/whatsapp/session.js";
import { openConsole } from "./open-console.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const enabled = process.env.RUN_DB_INTEGRATION === "1";
const PASSWORD = "Correct-Horse-123!";

// biome-ignore lint/suspicious/noExplicitAny: loosely typed response bodies
type Body = any;
interface Session {
  userId: string;
  companyId: string;
  token: string;
}

const users: string[] = [];
const companies: string[] = [];
let a: Session;
let b: Session;
let member: Session;
let operator: Session;

/** What the fake courier and map providers answer. */
const provider = {
  deliveryStatus: "delivered",
  acceptsKeys: true,
  calls: [] as string[],
};
const realFetch = globalThis.fetch;

async function createUser(label: string) {
  const id = crypto.randomUUID();
  const email = `sales-${label}-${id}@example.com`;
  users.push(id);
  await db
    .insertInto("users")
    .values({
      id,
      email,
      name: label,
      password_hash: await hashPassword(PASSWORD),
      email_verified_at: new Date(),
    })
    .execute();
  const response = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as Body;
  return { userId: id, token: body.tokens.accessToken as string };
}

async function createOwner(label: string): Promise<Session> {
  const user = await createUser(label);
  const company = await createCompany({ name: `Sales ${label}` }, user.userId);
  companies.push(company.id);
  return { ...user, companyId: company.id };
}

async function request(
  session: Session,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Body }> {
  const response = await app.request(`/api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${session.token}`,
      "x-company-id": session.companyId,
      "content-type": "application/json",
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

const act = (session: Session, name: string, ...args: unknown[]) =>
  request(session, "POST", `/sales/actions/${name}`, { args });

const setSubscription = (companyId: string, values: Record<string, unknown>) =>
  db
    .updateTable("company_subscriptions")
    .set(values)
    .where("company_id", "=", companyId)
    .execute();

const row = (over: Record<string, unknown>) => ({
  rowId: crypto.randomUUID(),
  businessName: "Sheet Shop",
  location: "Mirpur, Dhaka",
  totalPrice: 100,
  phoneRaw: "",
  date: "2026-01-05",
  statusRaw: "delivered",
  ...over,
});

beforeAll(async () => {
  if (!enabled) return;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    provider.calls.push(url);
    if (url.startsWith("https://portal.packzy.com/")) {
      if (!provider.acceptsKeys) {
        return Response.json({ message: "Unauthorized" }, { status: 401 });
      }
      if (url.endsWith("/create_order")) {
        return Response.json({
          status: 200,
          consignment: { consignment_id: 7007, tracking_code: "TRK7" },
        });
      }
      return url.endsWith("/get_balance")
        ? Response.json({ status: 200, current_balance: 750 })
        : Response.json({
            status: 200,
            delivery_status: provider.deliveryStatus,
          });
    }
    if (url.startsWith("https://api.geoapify.com/")) {
      return Response.json({
        features: [
          {
            geometry: { coordinates: [90.36, 23.8] },
            properties: {
              formatted: "Mirpur, Dhaka, Bangladesh",
              place_id: "place-1",
              lat: 23.8,
              lon: 90.36,
              name: "Mirpur",
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected request to ${new URL(url).host}`);
  }) as typeof fetch;

  a = await createOwner("a");
  b = await createOwner("b");
  const user = await createUser("member");
  await db
    .insertInto("company_members")
    .values({ company_id: a.companyId, user_id: user.userId, role: "member" })
    .execute();
  member = { ...user, companyId: a.companyId };
  operator = { ...(await createUser("operator")), companyId: a.companyId };
  await openConsole(operator.userId);
}, 60_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  for (const id of companies) {
    await clearTenantConnection(id);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(id)}" CASCADE`)
      .execute(db);
    await db.deleteFrom("companies").where("id", "=", id).execute();
  }
  await db.deleteFrom("users").where("id", "in", users).execute();
}, 60_000);

describe("sales module", () => {
  integrationTest("records businesses, products and orders", async () => {
    const created = await act(a, "createBusiness", {
      name: "Karim Store",
      phoneRaw: "+880 1712-345678",
      address: "Mirpur 10",
      area: "Mirpur",
    });
    expect(created.body).toMatchObject({ success: true });
    const { businessId } = created.body;

    // The same phone in another form is the same business.
    const duplicate = await act(a, "createBusiness", {
      name: "Another name",
      phoneRaw: "01712345678",
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ isExisting: true, businessId });

    const product = await act(a, "createProduct", {
      name: "Rice",
      priceBdt: 75.5,
    });
    const order = await act(a, "createOrder", {
      businessId,
      orderedAt: "2026-02-28",
      status: "COMPLETED",
      items: [
        { productId: product.body.productId, quantity: 2, unitPriceBdt: 75.5 },
        { sourceProductName: "Loose oil", quantity: 1.5, unitPriceBdt: 100 },
      ],
    });
    expect(order.body.success).toBe(true);

    const list = await act(a, "getOrders", { q: "karim" });
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ totalBdt: 301, itemCount: 2 });
    // A wildcard is searched for as text.
    expect((await act(a, "getOrders", { q: "%" })).body).toHaveLength(0);

    const detail = await act(a, "getOrder", order.body.orderId);
    expect(detail.body.items[0].productName).toBe("Rice");

    // A product on an order is kept for old invoices.
    const removal = await act(a, "deleteProduct", product.body.productId);
    expect(removal.status).toBe(409);
    expect(removal.body.canArchive).toBe(true);

    await act(a, "updateOrder", {
      id: order.body.orderId,
      orderedAt: "2026-02-28",
      totalAmountBdt: 500,
      isDirectTotal: true,
    });
    const businesses = await act(a, "getBusinesses");
    expect(businesses.body[0]).toMatchObject({
      name: "Karim Store",
      orderCount: 1,
    });

    const dashboard = await act(a, "getDashboardKPIs");
    expect(dashboard.body).toMatchObject({
      isAdmin: true,
      totalRevenue: 500,
      totalOrders: 1,
      greenBusinesses: 1,
    });
    expect(dashboard.body.monthlyTrend[0]).toMatchObject({
      key: "2026-02",
      revenue: 500,
    });

    const onMap = await act(a, "getMapBusinesses", { engine: "GEOAPIFY" });
    expect(onMap.status).toBe(200);
    const bad = await act(a, "createOrder", { businessId, items: "x" });
    expect(bad.status).toBe(400);
    expect((await act(a, "toString")).status).toBe(404);
  });

  integrationTest("keeps each workspace's data apart", async () => {
    const [mine] = (await act(a, "getBusinesses")).body;
    const [order] = (await act(a, "getOrders")).body;
    expect((await act(b, "getBusinesses")).body).toEqual([]);
    expect((await act(b, "getBusiness", mine.id)).body).toBeNull();
    expect((await act(b, "getOrder", order.id)).body).toBeNull();
    expect((await act(b, "deleteOrder", order.id)).status).toBe(404);
    expect((await act(b, "archiveBusiness", mine.id)).status).toBe(404);
    expect(
      (
        await act(b, "createOrder", {
          businessId: mine.id,
          items: [{ quantity: 1, unitPriceBdt: 1 }],
        })
      ).status,
    ).toBe(404);
    // Naming someone else's workspace in the header does not open it.
    const crossed = await act(
      { ...b, companyId: a.companyId },
      "getBusinesses",
    );
    expect(crossed.status).toBe(403);
    expect((await act(a, "getOrders")).body).toHaveLength(1);
  });

  integrationTest("limits members to their permissions", async () => {
    expect((await act(member, "getOrders")).status).toBe(200);
    const [order] = (await act(member, "getOrders")).body;
    for (const [name, ...args] of [
      ["deleteOrder", order.id],
      ["createProduct", { name: "x" }],
      ["getCourierConfig"],
      ["getMapSettings"],
    ] as [string, ...unknown[]][]) {
      expect((await act(member, name, ...args)).status).toBe(403);
    }
    const dashboard = (await act(member, "getDashboardKPIs")).body;
    expect(dashboard).toMatchObject({ isAdmin: false, totalRevenue: 0 });
    expect(dashboard.recentOrders[0].totalBdt).toBe(0);
    expect((await request(member, "GET", "/billing")).status).toBe(403);
    expect((await request(a, "GET", "/platform/companies")).status).toBe(404);
  });

  integrationTest(
    "imports a sheet once, however often it is sent",
    async () => {
      const rows = [
        row({ invoice: "INV-1", phoneRaw: "01811111111" }),
        row({ invoice: "INV-1", orderId: "77", phoneRaw: "8801811111111" }),
        row({ businessName: "No Phone Shop", totalPrice: 40 }),
        row({ businessName: "No Phone Shop", totalPrice: 40 }),
        row({
          businessName: "Karim Store",
          statusRaw: "partial_delivered",
          consignmentId: "9001",
        }),
      ];
      const preview = await act(b, "previewAndGeocodeChunk", rows, {}, "BOTH");
      expect(preview.body.success).toBe(true);
      expect(preview.body.rows[4].status).toBe("PARTIAL");
      expect(Object.keys(preview.body.updatedCache)).toHaveLength(3);

      const first = await act(b, "commitImportBatch", preview.body.rows);
      expect(first.body).toMatchObject({
        success: true,
        importedOrdersCount: 5,
        newBusinessesCount: 3,
      });
      const again = await act(b, "commitImportBatch", preview.body.rows);
      expect(again.body).toMatchObject({
        success: true,
        newBusinessesCount: 0,
      });
      expect((await act(b, "getOrders")).body).toHaveLength(5);

      // Another sheet whose rows carry no ids adds orders, never replaces them.
      const other = await act(b, "previewAndGeocodeChunk", [
        row({ businessName: "No Phone Shop", totalPrice: 41 }),
      ]);
      await act(b, "commitImportBatch", other.body.rows);
      expect((await act(b, "getOrders")).body).toHaveLength(6);
    },
  );

  integrationTest("connects Steadfast without revealing its keys", async () => {
    const keys = { apiKey: "key-abcdefgh1234", secretKey: "secret-zyxw" };
    const refused = await act(b, "saveSteadfastApiCredentials", {
      ...keys,
      password: "wrong",
    });
    expect(refused.status).toBe(403);
    const saved = await act(b, "saveSteadfastApiCredentials", {
      ...keys,
      password: PASSWORD,
    });
    expect(saved.body).toMatchObject({ success: true, balance: 750 });
    const config = (await act(b, "getCourierConfig")).body;
    expect(JSON.stringify(config)).not.toContain("secret-zyxw");
    expect(config).toMatchObject({
      hasCredentials: true,
      apiKeyHint: "••••1234",
    });
    const stored = await sql<{ api_key: string }>`
      SELECT api_key FROM ${sql.table(`${getSchemaName(b.companyId)}.sales_courier_configs`)}
    `.execute(db);
    expect(stored.rows[0].api_key).not.toContain("abcdefgh");

    const hook = new URL(config.webhookUrl).pathname;
    const webhookSecret = "hush-hush-hush";
    const send = (payload: unknown, secret = webhookSecret) =>
      app.request(hook, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(secret && { authorization: `Bearer ${secret}` }),
        },
        body: JSON.stringify(payload),
      });
    // Nothing is accepted before the workspace has set its token.
    expect((await send({ consignment_id: 9001, status: "x" })).status).toBe(
      401,
    );
    const setToken = (value: string) =>
      act(b, "saveWebhookSettings", {
        webhookSecret: value,
        password: PASSWORD,
      });
    expect((await setToken("")).status).toBe(400);
    expect((await setToken(webhookSecret)).status).toBe(200);
    // An existing order is updated; a repeated new one is added once.
    expect(
      (await send({ consignment_id: 9001, status: "delivered" })).status,
    ).toBe(200);
    const fresh = {
      invoice: "WEB-1",
      consignment_id: 5005,
      status: "in_review",
      cod_amount: "1250.50",
      recipient_name: "Rahima Traders",
      recipient_phone: "01999999999",
      recipient_address: "Mirpur, Dhaka",
    };
    await send(fresh);
    await send(fresh);
    const orders = (await act(b, "getOrders")).body as Body[];
    expect(orders.filter((o) => o.externalOrderId === "WEB-1")).toMatchObject([
      { status: "PENDING", totalBdt: 1250.5, businessName: "Rahima Traders" },
    ]);
    expect(orders.find((o) => o.externalOrderId === "9001")?.status).toBe(
      "COMPLETED",
    );
    // The event landed in this workspace only.
    expect((await act(a, "getOrders")).body).toHaveLength(1);

    expect((await send(fresh, "")).status).toBe(401);
    expect((await send(fresh)).status).toBe(200);
    expect(
      (
        await app.request("/api/sales-webhooks/steadfast/nope", {
          method: "POST",
        })
      ).status,
    ).toBe(404);

    // Manual sync, then the scheduled one, which runs once per slot.
    expect((await act(b, "syncSteadfastOrders")).body).toMatchObject({
      success: true,
      updatedCount: 1,
    });
    expect(await runScheduledCourierSync(b.companyId)).toBe(true);
    expect(await runScheduledCourierSync(b.companyId)).toBe(false);
    provider.acceptsKeys = false;
    const toSend = await act(b, "createOrder", {
      businessId: orders[0].businessId,
      items: [{ quantity: 1, unitPriceBdt: 5 }],
    });
    const failed = await act(b, "syncSteadfastOrders");
    provider.acceptsKeys = true;
    expect(failed.status).toBe(400);
    expect((await act(b, "getRecentWebhookEvents", 1, 5)).body.total).toBe(7);
    // A failed scheduled run is tried again half an hour later, then left.
    await sql`
      UPDATE ${sql.table(`${getSchemaName(b.companyId)}.sales_courier_configs`)}
      SET last_auto_sync_at = NULL
    `.execute(db);
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    provider.acceptsKeys = false;
    expect(await runScheduledCourierSync(b.companyId)).toBe(true);
    expect(await runScheduledCourierSync(b.companyId)).toBe(false);
    provider.acceptsKeys = true;
    provider.deliveryStatus = "in_review";
    expect(await runScheduledCourierSync(b.companyId, later(31))).toBe(true);
    expect(await runScheduledCourierSync(b.companyId, later(62))).toBe(false);
    provider.deliveryStatus = "delivered";
    expect((await act(b, "getCourierReady")).body).toEqual({ ready: true });
    const booked = await act(b, "bookCourier", toSend.body.orderId, {
      phone: "01999999999",
      address: "Mirpur, Dhaka",
    });
    expect(booked.body).toMatchObject({ collectBdt: 5, trackingCode: "TRK7" });
    expect((await act(a, "bookCourier", toSend.body.orderId)).status).not.toBe(
      200,
    );
    expect((await act(b, "disconnectSteadfastCourier")).body.success).toBe(
      true,
    );
    expect((await act(b, "getCourierConfig")).body.hasCredentials).toBe(false);
  });

  integrationTest("links a WhatsApp contact to its business", async () => {
    const contactId = crypto.randomUUID();
    await sql`
      INSERT INTO ${sql.table(`${getSchemaName(a.companyId)}.contacts`)}
        (id, phone_number, push_name) VALUES (${contactId}, '8801712345678', 'Karim')
    `.execute(db);
    const found = (await act(a, "getContactSales", contactId)).body;
    expect(found).toMatchObject({
      business: { name: "Karim Store", linked: false },
      orderCount: 1,
      completedRevenueBdt: 500,
    });
    const businessId = found.business.id;
    await act(a, "linkBusinessToContact", businessId, contactId);
    expect(
      (await act(a, "getContactSales", contactId)).body.business.linked,
    ).toBe(true);
    expect((await act(a, "getBusinessChat", businessId)).body).toEqual({
      contactId,
    });
    await act(a, "unlinkContact", contactId);
    // Still found by phone.
    expect((await act(a, "getBusinessChat", businessId)).body).toEqual({
      contactId,
    });
    // A member who sees only assigned chats learns nothing about this one.
    await db
      .updateTable("company_members")
      .set({ permissions: { can_view_all_chats: false } as never })
      .where("user_id", "=", member.userId)
      .execute();
    const { invalidateCompanyMembership } = await import(
      "../services/company-membership.service.js"
    );
    invalidateCompanyMembership(a.companyId);
    expect((await act(member, "getContactSales", contactId)).status).toBe(404);
    expect((await act(member, "getBusinessChat", businessId)).body).toEqual({
      contactId: null,
    });
  });
});

describe("orders the AI takes in a chat", () => {
  integrationTest(
    "writes a draft, and a member makes it an order",
    async () => {
      const owner = await createOwner("ai-orders");
      const tenant = getTenantConnection(owner.companyId);
      await setSubscription(owner.companyId, { status: "active" });
      const product = await act(owner, "createProduct", {
        name: "মধু",
        priceBdt: 450,
      });
      expect(product.body.success).toBe(true);
      const connectionId = crypto.randomUUID();
      await tenant
        .insertInto("whatsapp_connections")
        .values({ id: connectionId, name: "Shop line" } as never)
        .execute();
      const sessionId = await createConnectionSession(
        tenant,
        connectionId,
        owner.userId,
      );
      await tenant
        .updateTable("whatsapp_connection_sessions")
        .set({ status: "connected" })
        .where("id", "=", sessionId)
        .execute();
      const jid = "8801711999001@s.whatsapp.net";
      const { id: contactId } = await tenant
        .insertInto("contacts")
        .values({
          whatsapp_connection_id: connectionId,
          jid,
          push_name: "Karim",
          phone_number: "8801711999001",
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow();

      const ai = new AiOrchestratorService();
      const calls: { systemInstruction?: string; tools?: unknown[] }[] = [];
      let answer: object = {};
      ai.setGeminiClient({
        generateChatResponse: async (options: never) => {
          calls.push(options);
          return { text: "", ...answer };
        },
      } as never);
      const say = async (content: string, args?: object) => {
        // The model claims too much; the customer must not read that.
        answer = args
          ? {
              text: "Order confirmed!",
              functionCalls: [{ name: "save_order_request", args }],
            }
          : { text: "Ji bolun" };
        await ai.dispatchInboundMessage({
          companyId: owner.companyId,
          connectionId,
          contactId,
          contactJid: jid,
          senderName: "Karim",
          messageId: crypto.randomUUID(),
          content,
          isGroup: false,
        });
        const sent = await tenant
          .selectFrom("messages")
          .select("content")
          .where("contact_id", "=", contactId)
          .where("from_me", "=", true)
          .orderBy("created_at", "desc")
          .execute();
        return sent[0]?.content ?? "";
      };

      const first = await say("vai duita modhu lagbe", {
        items: [{ product: 1, quantity: 2 }],
      });
      expect(calls.at(-1)?.systemInstruction).toContain("1. মধু: ৳450");
      expect(first).toContain("2 x মধু = ৳900");
      expect(first).toContain("delivery thikana");
      expect(first).not.toContain("confirmed");
      const second = await say("House 4, Mirpur 10, Dhaka", {
        items: [{ product: 1, quantity: 2 }],
        address: "House 4, Mirpur 10, Dhaka",
      });
      expect(second).toContain("Mot: ৳980");
      expect(second).toContain("Amader team ekbar dekhe");

      // Nothing is an order yet.
      expect((await act(owner, "getOrders", {})).body).toHaveLength(0);
      const { draft } = (await act(owner, "getContactDraft", contactId)).body;
      expect(draft).toMatchObject({ revision: 2, totalBdt: 980, gaps: [] });

      const approved = await act(owner, "createChatOrder", {
        id: crypto.randomUUID(),
        contactId,
        customer: { name: "Karim", phone: "01711999001", type: "person" },
        fulfilment: "delivery",
        address: draft.address,
        items: draft.items,
        deliveryFeeBdt: draft.deliveryFeeBdt,
        draft: { id: draft.id, revision: draft.revision },
      });
      expect(approved.body).toMatchObject({ success: true, totalBdt: 980 });
      expect(
        (await act(owner, "getContactDraft", contactId)).body.draft,
      ).toBeNull();

      await say("dhonnobad");
      expect(calls.at(-1)?.systemInstruction).toContain(
        `(order ${approved.body.orderNumber}). Do not save it again`,
      );

      // Turned off, the AI only talks.
      await act(owner, "saveSalesSettings", { aiOrders: false });
      await say("modhu ache?");
      expect(calls.at(-1)?.tools).toBeUndefined();
      expect(calls.at(-1)?.systemInstruction).not.toContain("মধু: ৳450");
    },
  );
});

describe("subscriptions", () => {
  const plan = (session: Session) =>
    request(session, "GET", "/billing/status").then((r) => r.body.data);

  integrationTest("starts a trial and enforces plan limits", async () => {
    expect(await plan(a)).toMatchObject({
      state: "trialing",
      planCode: "professional",
      canWrite: true,
    });
    await setSubscription(a.companyId, { plan_code: "starter" });
    expect((await act(a, "getCourierConfig")).status).toBe(402);
    expect((await act(a, "bookCourier", crypto.randomUUID())).status).toBe(402);
    expect((await act(a, "commitImportBatch", [])).status).toBe(402);

    const limits = await db
      .selectFrom("plans")
      .select("limits")
      .where("code", "=", "starter")
      .executeTakeFirstOrThrow();
    const setLimits = (value: unknown) =>
      db
        .updateTable("plans")
        .set({ limits: JSON.stringify(value) })
        .where("code", "=", "starter")
        .execute();
    try {
      await setLimits({
        ...(limits.limits as object),
        businesses: 3,
        ordersPerMonth: 2,
        members: 2,
      });
      // Ten at once still stop at the limit.
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          act(a, "createBusiness", { name: `Quota ${i}` }),
        ),
      );
      expect(results.filter((r) => r.body.success)).toHaveLength(2);
      expect(results.filter((r) => r.status === 402)).toHaveLength(8);
      const [{ id: businessId }] = (await act(a, "getBusinesses")).body;
      const order = {
        businessId,
        items: [{ quantity: 1, unitPriceBdt: 1 }],
      };
      expect((await act(a, "createOrder", order)).status).toBe(200);
      expect((await act(a, "createOrder", order)).status).toBe(402);
      const invite = await request(
        a,
        "POST",
        `/companies/${a.companyId}/invitations`,
        { email: `x-${crypto.randomUUID()}@example.com`, role: "member" },
      );
      expect(invite.status).toBe(402);
    } finally {
      await setLimits(limits.limits);
    }
  });

  integrationTest(
    "goes read-only when unpaid and returns when paid",
    async () => {
      const daysAgo = (days: number) =>
        new Date(Date.now() - days * 86_400_000);
      await setSubscription(a.companyId, { current_period_end: daysAgo(1) });
      expect((await plan(a)).state).toBe("grace");
      expect((await act(a, "createProduct", { name: "In grace" })).status).toBe(
        200,
      );
      await setSubscription(a.companyId, { current_period_end: daysAgo(10) });
      await syncConnectionAllowance(db, a.companyId);
      expect((await plan(a)).state).toBe("expired");
      expect((await act(a, "getOrders")).status).toBe(200);
      expect((await act(a, "createProduct", { name: "Late" })).status).toBe(
        402,
      );
      expect((await request(a, "GET", "/tags")).status).toBe(200);
      expect(
        (await request(a, "POST", "/tags", { name: "late", color: "#ff0000" }))
          .status,
      ).toBe(402);
      const connections = () =>
        db
          .selectFrom("companies")
          .select("max_whatsapp_connections")
          .where("id", "=", a.companyId)
          .executeTakeFirstOrThrow()
          .then((r) => r.max_whatsapp_connections);
      expect(await connections()).toBe(0);

      const payment = {
        planCode: "standard",
        billingCycle: "monthly",
        method: "bkash",
        reference: `TRX${Date.now()}`,
        amountBdt: 1,
      };
      const sent = await request(a, "POST", "/billing/payments", payment);
      // The price comes from the plan, not from the request.
      expect(sent.body.data).toMatchObject({
        amountBdt: 2490,
        status: "pending",
      });
      expect(
        (await request(a, "POST", "/billing/payments", payment)).status,
      ).toBe(409);
      expect(
        (await request(b, "POST", "/billing/payments", payment)).status,
      ).toBe(409);

      const review = `/platform/payments/${sent.body.data.id}/review`;
      expect((await request(a, "POST", review, { approve: true })).status).toBe(
        404,
      );
      expect(
        (await request(operator, "POST", review, { approve: false })).status,
      ).toBe(400);
      expect(
        (await request(operator, "POST", review, { approve: true })).status,
      ).toBe(200);
      expect(
        (await request(operator, "POST", review, { approve: true })).status,
      ).toBe(409);
      expect(await plan(a)).toMatchObject({
        state: "active",
        planCode: "standard",
      });
      expect(await connections()).toBe(3);
      expect((await act(a, "createProduct", { name: "Paid" })).status).toBe(
        200,
      );
    },
  );

  integrationTest("lets the operator suspend and restore", async () => {
    const path = `/platform/companies/${a.companyId}`;
    await request(operator, "POST", `${path}/suspend`, { reason: "Abuse" });
    expect((await plan(a)).state).toBe("suspended");
    expect((await act(a, "getOrders")).status).toBe(403);
    expect((await request(a, "GET", "/tags")).status).toBe(403);
    expect((await act(b, "getOrders")).status).toBe(200);
    await request(operator, "POST", `${path}/reactivate`);
    expect((await act(a, "getOrders")).status).toBe(200);

    const found = await request(operator, "GET", "/platform/companies?q=Sales");
    expect(found.body.data.companies.length).toBeGreaterThanOrEqual(2);
    expect(found.body.data.companies[0].ownerEmail).toContain("@example.com");
    expect((await request(operator, "GET", "/platform/overview")).status).toBe(
      200,
    );
    const audit = await request(operator, "GET", "/platform/audit");
    expect(audit.body.data.entries[0].action).toBe("company.reactivated");
  });
});

describe("a rider's own link", () => {
  integrationTest(
    "opens only that rider's deliveries",
    async () => {
      const owner = await createOwner("rider");
      const other = await createOwner("rider-other");
      const shop = await act(owner, "createBusiness", {
        name: "Karim Store",
        phoneRaw: "01711000222",
      });
      const order = async () => {
        const { body } = await act(owner, "createOrder", {
          businessId: shop.body.businessId,
          items: [
            { sourceProductName: "Rice", quantity: 2, unitPriceBdt: 250 },
          ],
        });
        return body.orderId as string;
      };
      const [mine, unassigned] = [await order(), await order()];
      const rider = await act(owner, "saveRider", { name: "Rahim" });
      await act(owner, "assignRider", mine, rider.body.riderId);
      const { secret } = (
        await act(owner, "createRiderLink", rider.body.riderId)
      ).body;

      const page = async (
        path: string,
        body?: unknown,
        key: string = secret,
      ) => {
        const response = await app.request(`/api/rider/${path}`, {
          method: body ? "POST" : "GET",
          headers: {
            authorization: `Bearer ${key}`,
            "content-type": "application/json",
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        return {
          status: response.status,
          body: (await response.json()) as Body,
        };
      };
      const day = await page(owner.companyId);
      expect(day.status).toBe(200);
      expect(day.body).toMatchObject({
        shopName: "Sales rider",
        riderName: "Rahim",
        stops: [{ id: mine, collectBdt: 500 }],
      });

      // Another secret, another workspace, no workspace, a member's token.
      expect((await page(owner.companyId, undefined, "guess")).status).toBe(
        401,
      );
      expect((await page(other.companyId)).status).toBe(401);
      expect((await page(crypto.randomUUID())).status).toBe(401);
      expect((await page("nothing")).status).toBe(401);
      expect((await page(owner.companyId, undefined, owner.token)).status).toBe(
        401,
      );
      // The link is no sign-in to anything else.
      expect((await act({ ...owner, token: secret }, "getOrders")).status).toBe(
        401,
      );

      const deliver = { step: "deliver", cashBdt: 500 };
      expect(
        (await page(`${owner.companyId}/orders/${unassigned}`, deliver)).status,
      ).toBe(409);
      expect(
        (await page(`${owner.companyId}/orders/${mine}`, { step: "fail" }))
          .status,
      ).toBe(400);
      expect(
        (await page(`${owner.companyId}/orders/${mine}`, deliver)).status,
      ).toBe(200);
      expect((await page(owner.companyId)).body).toMatchObject({
        cashBdt: 500,
        deliveredToday: 1,
        stops: [],
      });
      expect((await act(owner, "getOrder", mine)).body).toMatchObject({
        status: "COMPLETED",
        balance: { state: "paid" },
      });

      // Closed with the workspace's own access.
      await setSubscription(owner.companyId, { suspended_at: new Date() });
      expect((await page(owner.companyId)).status).toBe(403);
      await setSubscription(owner.companyId, { suspended_at: null });
      await act(owner, "receiveRiderCash", rider.body.riderId, 500);
      const removed = await act(
        owner,
        "setRiderActive",
        rider.body.riderId,
        false,
      );
      expect(removed.body.success).toBe(true);
      expect((await page(owner.companyId)).status).toBe(401);
    },
    60_000,
  );
});
