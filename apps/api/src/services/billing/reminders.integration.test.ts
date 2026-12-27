import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { sql } from "kysely";
import type { EmailOptions } from "../../lib/email.js";
import { createCompany } from "../company/core.js";
import { clearTenantConnection, getSchemaName } from "../tenant.service.js";
import { activateSubscription } from "./billing.service.js";
import { reminderEmail, sendBillingReminders } from "./reminders.service.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1";
const integrationTest = enabled ? test : test.skip;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

test("the email names the last day of work and the price", () => {
  const reminder = {
    stage: "soon" as const,
    companyId: "c1",
    workspace: "Rafi Fashion",
    isTrial: false,
    planName: "Standard",
    billingCycle: "monthly" as const,
    priceBdt: 2490,
    periodEnd: new Date("2027-01-10T06:00:00Z"),
  };
  const { subject, content } = reminderEmail(reminder, 3);
  expect(subject).toBe("Your Standard plan ends on 10 January 2027");
  expect(content.paragraphs[0]).toContain("13 January 2027");
  expect(content.details?.[1].value).toBe("Standard, BDT 2,490 a month");
  expect(content.action?.url).toEndWith("/w/c1/billing");
  const trial = reminderEmail({ ...reminder, isTrial: true }, 0);
  expect(trial.subject).toBe("Your free trial ends on 10 January 2027");
  expect(trial.content.paragraphs[0]).not.toContain("until 10");
});

describe("billing reminders", () => {
  const userId = crypto.randomUUID();
  const email = `reminder-${userId}@example.com`;
  let companyId = "";
  let mails: EmailOptions[] = [];
  let accepts = true;
  const send = async (options: EmailOptions) => {
    mails.push(options);
    return { success: accepts };
  };
  const run = async (now: Date) => {
    mails = [];
    await sendBillingReminders({ now, send, companyIds: [companyId] });
    return mails.map((mail) => mail.subject);
  };
  const end = new Date(Date.now() + 10 * DAY_MS);
  const at = (days: number, hours = 0) =>
    new Date(end.getTime() + days * DAY_MS + hours * HOUR_MS);

  beforeAll(async () => {
    if (!enabled) return;
    await db
      .insertInto("users")
      .values({
        id: userId,
        email,
        name: "Owner",
        password_hash: "x",
        email_verified_at: new Date(),
      })
      .execute();
    companyId = (await createCompany({ name: "Reminder Shop" }, userId)).id;
    await db
      .updateTable("company_subscriptions")
      .set({
        current_period_end: end,
        created_at: new Date(Date.now() - DAY_MS),
      })
      .where("company_id", "=", companyId)
      .execute();
  });

  afterAll(async () => {
    if (!enabled) return;
    await clearTenantConnection(companyId);
    await sql`DROP SCHEMA IF EXISTS ${sql.id(getSchemaName(companyId))} CASCADE`.execute(
      db,
    );
    await db.deleteFrom("companies").where("id", "=", companyId).execute();
    await db.deleteFrom("users").where("id", "=", userId).execute();
  });

  integrationTest("writes once before, at and after the end", async () => {
    expect(await run(at(-4))).toEqual([]);

    // Not accepted: tried again an hour later, not every few minutes.
    accepts = false;
    expect(await run(at(-3, 1))).toHaveLength(1);
    accepts = true;
    expect(await run(at(-3, 1.5))).toEqual([]);
    const [soon] = await run(at(-3, 3));
    expect(soon).toStartWith("Your free trial ends on");
    expect(mails[0].to).toBe(email);
    expect(await run(at(-1))).toEqual([]);

    expect(await run(at(0, 1))).toEqual(["Your free trial has ended"]);
    expect(await run(at(1))).toEqual([]);
    expect(await run(at(3, 1))).toEqual(["Reminder Shop is now read-only"]);
    expect(await run(at(5))).toEqual([]);
  });

  integrationTest("two servers write to an owner once", async () => {
    await db
      .updateTable("company_subscriptions")
      .set({ reminder_stage: null, reminder_sent_at: null })
      .where("company_id", "=", companyId)
      .execute();
    mails = [];
    const options = { now: at(-2), send, companyIds: [companyId] };
    await Promise.all([
      sendBillingReminders(options),
      sendBillingReminders(options),
    ]);
    expect(mails).toHaveLength(1);
  });

  integrationTest(
    "waits for an approval and starts again after it",
    async () => {
      const payment = await db
        .insertInto("billing_payments")
        .values({
          company_id: companyId,
          plan_code: "standard",
          billing_cycle: "monthly",
          amount_bdt: 2490,
          method: "bkash",
          reference: `R${userId.slice(0, 8)}`,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      expect(await run(at(0, 1))).toEqual([]);
      await db
        .deleteFrom("billing_payments")
        .where("id", "=", payment.id)
        .execute();

      await db.transaction().execute((trx) =>
        activateSubscription(trx, {
          companyId,
          planCode: "standard",
          billingCycle: "monthly",
        }),
      );
      expect(await run(new Date())).toEqual([]);
      const { current_period_end: next } = await db
        .selectFrom("company_subscriptions")
        .select("current_period_end")
        .where("company_id", "=", companyId)
        .executeTakeFirstOrThrow();
      const [subject] = await run(new Date(next.getTime() - DAY_MS));
      expect(subject).toContain("plan ends on");

      await db
        .updateTable("company_subscriptions")
        .set({ suspended_at: new Date() })
        .where("company_id", "=", companyId)
        .execute();
      expect(await run(new Date(next.getTime() + HOUR_MS))).toEqual([]);
    },
  );
});
