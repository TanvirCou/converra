import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { reviewPayment } from "../services/billing/billing.service.js";
import { settleOpenCheckouts } from "../services/billing/checkout.service.js";
import { createCompany } from "../services/company/core.js";
import {
  clearTenantConnection,
  getSchemaName,
} from "../services/tenant.service.js";
import { openConsole } from "./open-console.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1";
const integrationTest = enabled ? test : test.skip;
const PASSWORD = "Correct-Horse-123!";

// biome-ignore lint/suspicious/noExplicitAny: loosely typed response bodies
type Body = any;
interface Session {
  userId: string;
  email: string;
  companyId: string;
  token: string;
}

const users: string[] = [];
const companies: string[] = [];
let owner: Session;
let other: Session;
let operator: Session;
const realFetch = globalThis.fetch;

/** What the fake PayStation answers, by invoice. */
const gateway = {
  up: true,
  opened: [] as URLSearchParams[],
  transactions: new Map<string, Record<string, unknown>>(),
};

const login = (email: string) =>
  app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });

async function createUser(label: string) {
  const id = crypto.randomUUID();
  const email = `pay-${label}-${id}@example.com`;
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
  const body = (await (await login(email)).json()) as Body;
  return { userId: id, email, token: body.tokens.accessToken as string };
}

async function createOwner(label: string): Promise<Session> {
  const user = await createUser(label);
  const company = await createCompany({ name: `Pay ${label}` }, user.userId);
  companies.push(company.id);
  return { ...user, companyId: company.id };
}

async function request(
  session: Session | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Body; location: string | null }> {
  const response = await app.request(`/api${path}`, {
    method,
    headers: {
      ...(session && {
        authorization: `Bearer ${session.token}`,
        "x-company-id": session.companyId,
      }),
      "content-type": "application/json",
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
    location: response.headers.get("location"),
  };
}

const checkout = async (session = owner, planCode = "standard") => {
  const response = await request(session, "POST", "/billing/checkouts", {
    planCode,
    billingCycle: "monthly",
    phone: "+88 01700-000000",
    amountBdt: 1,
  });
  expect(response.status).toBe(200);
  return response.body.data.invoice as string;
};
const pay = (invoice: string, over: Record<string, unknown> = {}) =>
  gateway.transactions.set(invoice, {
    invoice_number: invoice,
    trx_status: "Success",
    trx_id: `T${invoice.slice(-8)}`,
    payment_amount: "2490.00",
    payment_method: "bkash",
    ...over,
  });
const comeBack = (invoice: string) =>
  request(null, "GET", `/billing/paystation/return/${invoice}?status=Success`);
const subscription = async (session = owner) =>
  (await request(session, "GET", "/billing/status")).body.data;
const statusOf = async (invoice: string) =>
  (await request(owner, "GET", `/billing/checkouts/${invoice}`)).body.data
    .status;

beforeAll(async () => {
  if (!enabled) return;
  globalThis.fetch = (async (input: string | URL | Request, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://sandbox.paystation.com.bd/")) {
      throw new Error(`Unexpected request to ${new URL(url).host}`);
    }
    if (!gateway.up) throw new Error("connection refused");
    const form = new URLSearchParams(String(init?.body));
    const invoice = form.get("invoice_number") ?? "";
    if (url.endsWith("/initiate-payment")) {
      gateway.opened.push(form);
      return Response.json({
        status_code: "200",
        status: "success",
        payment_url: `https://sandbox.paystation.com.bd/checkout/${invoice}`,
      });
    }
    const data = gateway.transactions.get(invoice);
    return Response.json(
      data
        ? { status_code: "200", status: "success", data }
        : { status_code: "2001", status: "failed", message: "Not found" },
    );
  }) as typeof fetch;

  await db.deleteFrom("platform_settings").execute();
  owner = await createOwner("owner");
  other = await createOwner("other");
  operator = { ...(await createUser("operator")), companyId: owner.companyId };
  await openConsole(operator.userId);
}, 60_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await db.deleteFrom("platform_settings").execute();
  for (const id of companies) {
    await clearTenantConnection(id);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(id)}" CASCADE`)
      .execute(db);
    await db.deleteFrom("companies").where("id", "=", id).execute();
  }
  await db.deleteFrom("users").where("id", "in", users).execute();
}, 60_000);

describe("online payments", () => {
  integrationTest("activates a plan only after PayStation agrees", async () => {
    const invoice = await checkout();
    const sent = gateway.opened.at(-1);
    // The price comes from the plan, not from the request.
    expect(sent?.get("payment_amount")).toBe("2490");
    expect(sent?.get("cust_phone")).toBe("01700000000");
    expect(sent?.get("callback_url")).toEndWith(invoice);

    // The browser claims success, but PayStation knows nothing about it.
    const back = await comeBack(invoice);
    expect(back.status).toBe(303);
    expect(back.location).toEndWith(
      `/w/${owner.companyId}/billing/payment/${invoice}`,
    );
    expect((await subscription()).state).toBe("trialing");

    pay(invoice, { trx_status: "processing" });
    await comeBack(invoice);
    expect(await statusOf(invoice)).toBe("started");

    pay(invoice);
    await Promise.all([comeBack(invoice), comeBack(invoice)]);
    const paid = await subscription();
    expect(paid).toMatchObject({ state: "active", planCode: "standard" });

    // Repeats change nothing.
    const ipn = await request(null, "POST", "/billing/paystation/ipn", {
      invoice_number: invoice,
      trx_status: "Success",
    });
    expect(ipn.status).toBe(200);
    expect((await subscription()).currentPeriodEnd).toBe(paid.currentPeriodEnd);
    const { payments } = (await request(owner, "GET", "/billing")).body.data;
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      method: "paystation",
      status: "approved",
      isTest: true,
    });
  });

  integrationTest("keeps a checkout private to its workspace", async () => {
    const invoice = await checkout();
    const path = `/billing/checkouts/${invoice}`;
    expect((await request(other, "GET", path)).status).toBe(404);
    expect((await request(null, "GET", path)).status).toBe(401);
    expect(
      (
        await request(null, "POST", "/billing/paystation/ipn", {
          invoice_number: "OS00000000000000000000",
        })
      ).status,
    ).toBe(404);
  });

  integrationTest(
    "does not trust failures, short or reused money",
    async () => {
      const before = (await subscription()).currentPeriodEnd;

      const failed = await checkout();
      pay(failed, { trx_status: "Failed", trx_id: "" });
      await comeBack(failed);
      expect(await statusOf(failed)).toBe("failed");

      const short = await checkout();
      pay(short, { payment_amount: "1.00" });
      await comeBack(short);
      expect(await statusOf(short)).toBe("review");

      const first = [...gateway.transactions.values()][0].trx_id;
      const reused = await checkout();
      pay(reused, { trx_id: first });
      await comeBack(reused);
      expect(await statusOf(reused)).toBe("review");
      expect((await subscription()).currentPeriodEnd).toBe(before);

      // The operator decides what to do with it, once.
      const list = await request(
        operator,
        "GET",
        "/platform/checkouts?status=review",
      );
      const held = list.body.data.checkouts.find(
        (row: Body) => row.invoice === short,
      );
      const resolve = () =>
        request(operator, "POST", `/platform/checkouts/${held.id}/resolve`, {
          approve: true,
          note: "Rest received in cash",
        });
      expect((await resolve()).status).toBe(200);
      expect((await resolve()).status).toBe(409);
      expect((await subscription()).currentPeriodEnd > before).toBe(true);
    },
  );

  integrationTest(
    "finds a payment whose customer never came back",
    async () => {
      const before = (await subscription()).currentPeriodEnd;
      const invoice = await checkout();
      pay(invoice);
      const age = (minutes: number) =>
        db
          .updateTable("billing_checkouts")
          .set({ created_at: new Date(Date.now() - minutes * 60_000) })
          .where("invoice", "=", invoice)
          .execute();
      await age(10);
      gateway.up = false;
      const down = await request(null, "POST", "/billing/paystation/ipn", {
        invoice_number: invoice,
      });
      expect(down.status).toBe(503);
      expect(await statusOf(invoice)).toBe("started");
      gateway.up = true;
      await settleOpenCheckouts();
      expect(await statusOf(invoice)).toBe("paid");
      expect((await subscription()).currentPeriodEnd > before).toBe(true);
    },
  );
});

describe("platform console", () => {
  integrationTest("is closed to ordinary accounts", async () => {
    for (const path of ["users", "settings", "checkouts", "messages"]) {
      expect((await request(owner, "GET", `/platform/${path}`)).status).toBe(
        404,
      );
    }
  });

  integrationTest("saves settings without revealing the password", async () => {
    const payments = {
      gateway: "live",
      merchantId: "",
      customerPaysCharge: false,
      manualPayments: false,
      instructions: "Send to 017",
    };
    const save = (body: unknown) =>
      request(operator, "PUT", "/platform/settings/payments", body);
    expect((await save(payments)).status).toBe(400);
    expect(
      (await save({ ...payments, merchantId: "M-1", password: "hush-hush" }))
        .status,
    ).toBe(200);
    const read = await request(operator, "GET", "/platform/settings");
    expect(read.body.data.payments).toMatchObject({
      gateway: "live",
      hasPassword: true,
    });
    const audit = await request(operator, "GET", "/platform/audit");
    const stored = await db
      .selectFrom("platform_settings")
      .selectAll()
      .execute();
    expect(JSON.stringify([read.body, audit.body, stored])).not.toContain(
      "hush-hush",
    );

    expect(
      (
        await request(owner, "POST", "/billing/payments", {
          planCode: "standard",
          billingCycle: "monthly",
          method: "bkash",
          reference: "ABCD1234",
        })
      ).status,
    ).toBe(400);
    expect((await save({ ...payments, gateway: "off" })).status).toBe(200);
    expect(
      (
        await request(owner, "POST", "/billing/checkouts", {
          planCode: "standard",
          billingCycle: "monthly",
          phone: "01700000000",
        })
      ).status,
    ).toBe(400);

    const site = (supportEmail: string, facebookUrl: string) =>
      request(operator, "PUT", "/platform/settings/site", {
        supportEmail,
        facebookUrl,
      });
    expect((await site("", "javascript:alert(1)")).status).toBe(400);
    expect((await site("", "https://facebook.com/x")).status).toBe(200);
    expect((await request(null, "GET", "/site")).body.data).toMatchObject({
      facebookUrl: "https://facebook.com/x",
      onlinePayments: false,
    });
  });

  integrationTest("suspends and restores an account", async () => {
    const change = (id: string, body: unknown) =>
      request(operator, "POST", `/platform/users/${id}`, body);
    const suspend = { action: "suspend", reason: "Spam" };
    expect((await change(operator.userId, suspend)).status).toBe(409);
    expect((await change(other.userId, suspend)).status).toBe(200);
    expect((await request(other, "GET", "/billing/status")).status).toBe(401);
    expect((await login(other.email)).status).toBe(403);
    const found = await request(
      operator,
      "GET",
      `/platform/users?filter=suspended&q=${encodeURIComponent(other.email)}`,
    );
    expect(found.body.data.users[0]).toMatchObject({
      suspendedReason: "Spam",
      workspaces: ["Pay other"],
    });
    await change(other.userId, { action: "restore" });
    expect((await login(other.email)).status).toBe(200);
  });

  integrationTest("creates plans and reports real revenue only", async () => {
    const code = `test_${Date.now()}`;
    const plan = {
      code,
      name: "Test",
      description: "",
      priceMonthlyBdt: 10,
      priceYearlyBdt: 100,
      limits: {
        members: 1,
        connections: 1,
        businesses: null,
        ordersPerMonth: null,
      },
      features: ["sales"],
      isActive: false,
      isFeatured: false,
      sortOrder: 9,
    };
    const create = () => request(operator, "POST", "/platform/plans", plan);
    expect((await create()).status).toBe(200);
    expect((await create()).status).toBe(409);
    await db.deleteFrom("plans").where("code", "=", code).execute();

    const overview = (await request(operator, "GET", "/platform/overview")).body
      .data;
    expect(overview.months).toHaveLength(12);
    const detail = await request(
      operator,
      "GET",
      `/platform/companies/${owner.companyId}`,
    );
    expect(detail.body.data.members).toHaveLength(1);
    // Sandbox payments are never revenue.
    const paid = await db
      .selectFrom("billing_payments")
      .select((eb) => eb.fn.sum<string>("amount_bdt").as("total"))
      .where("status", "=", "approved")
      .where("is_test", "=", false)
      .executeTakeFirstOrThrow();
    expect(overview.months.at(-1).revenueBdt).toBeLessThanOrEqual(
      Number(paid.total ?? 0),
    );
  });

  integrationTest("keeps contact messages, but not those of bots", async () => {
    const email = `visitor-${crypto.randomUUID()}@example.com`;
    const message = {
      name: "Visitor",
      email,
      topic: "sales",
      message: "How do I start with a team of five?",
    };
    expect((await request(null, "POST", "/site/contact", message)).status).toBe(
      200,
    );
    await request(null, "POST", "/site/contact", { ...message, website: "x" });
    const list = async (handled: boolean) =>
      (
        await request(operator, "GET", `/platform/messages?handled=${handled}`)
      ).body.data.messages.filter((row: Body) => row.email === email);
    const [saved, ...rest] = await list(false);
    expect(rest).toHaveLength(0);
    await request(operator, "PUT", `/platform/messages/${saved.id}`, {
      handled: true,
    });
    expect(await list(false)).toHaveLength(0);
    expect(await list(true)).toHaveLength(1);
    await db
      .deleteFrom("contact_messages")
      .where("email", "=", email)
      .execute();
  });

  integrationTest(
    "an account has one free trial, and later workspaces wait for a plan",
    async () => {
      const { userId, email, token } = await createUser("twice");
      const trial = () =>
        request(
          { userId, email, token, companyId: owner.companyId },
          "GET",
          "/companies/trial",
        );
      expect((await trial()).body.data.available).toBe(true);
      // Opened at the same moment, they still share one trial.
      const opened = await Promise.all(
        ["One", "Two"].map((name) => createCompany({ name }, userId)),
      );
      companies.push(...opened.map((company) => company.id));
      expect((await trial()).body.data.available).toBe(false);
      const sessions = opened.map((company) => ({
        userId,
        email,
        token,
        companyId: company.id,
      }));
      const status = async (session: Session) =>
        (await request(session, "GET", "/billing/status")).body.data;
      const states = await Promise.all(sessions.map(status));
      expect(states.map((item) => item.state).sort()).toEqual([
        "trialing",
        "unpaid",
      ]);

      const second = sessions[states.findIndex((s) => s.state === "unpaid")];
      expect((await status(second)).canWrite).toBe(false);
      const rename = () =>
        request(second, "PATCH", `/companies/${second.companyId}`, {
          name: "Renamed",
        });
      const refused = await rename();
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(refused.body)).toContain("has no plan yet");
      // Someone who only looks still sets their own notices.
      const notices = await request(
        second,
        "PATCH",
        "/notifications/preferences",
        { soundEnabled: false },
      );
      expect(notices.status).not.toBe(402);
      const allowance = () =>
        db
          .selectFrom("companies")
          .select("max_whatsapp_connections as value")
          .where("id", "=", second.companyId)
          .executeTakeFirstOrThrow();
      expect((await allowance()).value).toBe(0);

      const payment = await db
        .insertInto("billing_payments")
        .values({
          company_id: second.companyId,
          plan_code: "starter",
          billing_cycle: "monthly",
          amount_bdt: 990,
          method: "bkash",
          reference: `T${userId.slice(0, 9)}`,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      expect((await rename()).status).toBeGreaterThanOrEqual(400);
      await reviewPayment(payment.id, operator.userId, { approve: true });
      expect(await status(second)).toMatchObject({
        state: "active",
        planCode: "starter",
        canWrite: true,
      });
      expect((await rename()).status).toBe(200);
      expect((await allowance()).value).toBe(1);
    },
    60_000,
  );

  integrationTest("closes sign-ups except for invited people", async () => {
    await request(operator, "PUT", "/platform/settings/billing", {
      signupsOpen: false,
      trialDays: 30,
    });
    const email = `closed-${crypto.randomUUID()}@example.com`;
    const response = await request(null, "POST", "/auth/register", {
      email,
      password: PASSWORD,
      name: "Closed",
    });
    expect(response.status).toBe(403);
  });
});
