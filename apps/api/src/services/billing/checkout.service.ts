import { randomBytes } from "node:crypto";
import {
  type BillingCheckoutsTable,
  type BillingCycle,
  type Database,
  db,
} from "@converra/database";
import { type Selectable, sql, type Transaction } from "kysely";
import { sendEmail } from "../../lib/email.js";
import {
  type BrandedEmailContent,
  renderBrandedEmail,
  renderPlainTextEmail,
} from "../../lib/email-template.js";
import { env } from "../../lib/env.js";
import { getSupportEmail } from "./settings.service.js";
import {
  AppError,
  ConflictError,
  NotFoundError,
  TooManyRequestsError,
  ValidationError,
} from "../../lib/errors.js";
import { createLogger, formatError } from "../../lib/logger.js";
import { openSecret } from "../sales/secrets.js";
import { writePlatformAudit } from "./audit.js";
import { activateSubscription, getPayablePlan } from "./billing.service.js";
import {
  createGatewayPayment,
  readGatewayTransaction,
  SANDBOX_ACCOUNT,
} from "./paystation.js";
import { getSealedGatewayPassword, getSettings } from "./settings.service.js";

const logger = createLogger("Checkout");
const HOUR_MS = 3_600_000;
/** After this an unpaid checkout is closed; a late payment still counts. */
const OPEN_HOURS = 48;

type Checkout = Selectable<BillingCheckoutsTable>;

export const formatCheckout = (row: Checkout) => ({
  id: row.id,
  invoice: row.invoice,
  planCode: row.plan_code,
  billingCycle: row.billing_cycle,
  amountBdt: row.amount_bdt,
  mode: row.mode,
  status: row.status,
  transactionId: row.gateway_trx_id,
  paidWith: row.gateway_method,
  note: row.note,
  createdAt: row.created_at.toISOString(),
});

/** Start an online payment. The price always comes from the plan, never the browser. */
export async function createCheckout(
  companyId: string,
  user: { id: string; email: string; name: string | null },
  input: { planCode: string; billingCycle: BillingCycle; phone: string },
): Promise<{ invoice: string; paymentUrl: string }> {
  const settings = await getSettings("payments");
  if (settings.gateway === "off") {
    throw new ValidationError("Online payment is not available right now.");
  }
  const mode = settings.gateway;
  const account =
    mode === "sandbox"
      ? SANDBOX_ACCOUNT
      : {
          merchantId: settings.merchantId,
          password: openSecret(
            "platform",
            "paystation_password",
            await getSealedGatewayPassword(),
          ),
        };
  const { plan, amountBdt } = await getPayablePlan(companyId, input);
  if (amountBdt < 1) {
    throw new ValidationError("This plan has no price to pay online.");
  }
  const recent = await db
    .selectFrom("billing_checkouts")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("company_id", "=", companyId)
    .where("created_at", ">", new Date(Date.now() - HOUR_MS / 6))
    .executeTakeFirstOrThrow();
  if (Number(recent.count) >= 10) {
    throw new TooManyRequestsError(
      "Too many payment attempts. Please wait a few minutes.",
    );
  }

  // Unguessable, because the return address carries it without a session.
  const invoice = `OS${randomBytes(10).toString("hex").toUpperCase()}`;
  await db
    .insertInto("billing_checkouts")
    .values({
      invoice,
      company_id: companyId,
      plan_code: plan.code,
      billing_cycle: input.billingCycle,
      amount_bdt: amountBdt,
      mode,
      merchant_id: account.merchantId,
      created_by: user.id,
    })
    .execute();
  try {
    const paymentUrl = await createGatewayPayment(mode, account, {
      invoice,
      amountBdt,
      customerPaysCharge: settings.customerPaysCharge,
      item: `${plan.name} plan (${input.billingCycle})`,
      customer: {
        name: user.name?.trim() || user.email.split("@")[0],
        phone: input.phone,
        email: user.email,
      },
      callbackUrl: `${env.API_URL}/api/billing/paystation/return/${invoice}`,
    });
    return { invoice, paymentUrl };
  } catch (error) {
    await db
      .updateTable("billing_checkouts")
      .set({
        status: "failed",
        note: "The payment page could not be opened.",
        updated_at: new Date(),
      })
      .where("invoice", "=", invoice)
      .execute();
    throw error;
  }
}

/** Turn a checkout into an approved payment and extend the subscription. */
async function recordPaid(
  trx: Transaction<Database>,
  checkout: Checkout,
  paid: { trxId: string; method: string | null },
  actorId: string | null,
  note: string | null = null,
) {
  const now = new Date();
  const payment = await trx
    .insertInto("billing_payments")
    .values({
      company_id: checkout.company_id,
      plan_code: checkout.plan_code,
      billing_cycle: checkout.billing_cycle,
      amount_bdt: checkout.amount_bdt,
      method: "paystation",
      reference: paid.trxId,
      payer_note: paid.method,
      status: "approved",
      submitted_by: checkout.created_by,
      reviewed_by: actorId,
      reviewed_at: now,
      review_note: note,
      is_test: checkout.mode === "sandbox",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await activateSubscription(trx, {
    companyId: checkout.company_id,
    planCode: checkout.plan_code,
    billingCycle: checkout.billing_cycle,
  });
  await trx
    .updateTable("billing_checkouts")
    .set({
      status: "paid",
      gateway_trx_id: checkout.gateway_trx_id ?? paid.trxId,
      gateway_method: paid.method,
      payment_id: payment.id,
      note,
      checked_at: now,
      updated_at: now,
    })
    .where("id", "=", checkout.id)
    .execute();
  await writePlatformAudit(trx, {
    actorId,
    companyId: checkout.company_id,
    action: "payment.online",
    details: {
      invoice: checkout.invoice,
      planCode: checkout.plan_code,
      amountBdt: checkout.amount_bdt,
      mode: checkout.mode,
      ...(note && { note }),
    },
  });
}

const findCheckout = (invoice: string) =>
  db
    .selectFrom("billing_checkouts")
    .selectAll()
    .where("invoice", "=", invoice)
    .executeTakeFirst();

/**
 * Ask PayStation about a checkout and act on the answer. Safe to call any
 * number of times, by anyone who knows the invoice: a checkout is paid once.
 */
export async function settleCheckout(invoice: string): Promise<Checkout> {
  const known = await findCheckout(invoice);
  if (!known) throw new NotFoundError("Payment");
  if (known.status === "paid") return known;
  const answer = await readGatewayTransaction(
    known.mode,
    known.merchant_id,
    invoice,
  );

  const paidNow = await db.transaction().execute(async (trx) => {
    const checkout = await trx
      .selectFrom("billing_checkouts")
      .selectAll()
      .where("invoice", "=", invoice)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (checkout.status === "paid") return false;

    const update = (values: { status?: Checkout["status"]; note?: string }) =>
      trx
        .updateTable("billing_checkouts")
        .set({
          ...values,
          ...(answer?.trxId && { gateway_trx_id: answer.trxId }),
          ...(answer?.method && { gateway_method: answer.method }),
          checked_at: new Date(),
          updated_at: new Date(),
        })
        .where("id", "=", checkout.id)
        .execute();

    if (answer?.status === "success") {
      const used = await trx
        .selectFrom("billing_payments")
        .select("id")
        .where("method", "=", "paystation")
        .where(sql`lower(reference)`, "=", answer.trxId.toLowerCase())
        .executeTakeFirst();
      const problem = !answer.trxId
        ? "PayStation gave no transaction ID."
        : !(answer.amount >= checkout.amount_bdt)
          ? `PayStation received ৳${answer.amount}, not ৳${checkout.amount_bdt}.`
          : used
            ? "This transaction already paid for another invoice."
            : null;
      if (problem) {
        await update({ status: "review", note: problem });
        return false;
      }
      await recordPaid(
        trx,
        checkout,
        { trxId: answer.trxId, method: answer.method || null },
        null,
      );
      return true;
    }
    // A payment held for an operator stays held until money is confirmed.
    if (checkout.status === "review") await update({});
    else if (answer?.status === "failed") {
      await update({
        status: "failed",
        note: "The payment did not go through.",
      });
    } else if (answer?.status === "refund") {
      await update({ status: "failed", note: "The payment was refunded." });
    } else await update({});
    return false;
  });

  const settled = await findCheckout(invoice);
  if (!settled) throw new NotFoundError("Payment");
  if (paidNow) {
    void sendReceipt(settled).catch((err) => {
      logger.error({ invoice, err: formatError(err) }, "Receipt not sent");
    });
  }
  return settled;
}

async function sendReceipt(checkout: Checkout): Promise<void> {
  if (!checkout.created_by) return;
  const row = await db
    .selectFrom("company_subscriptions as s")
    .innerJoin("companies as c", "c.id", "s.company_id")
    .innerJoin("plans as p", "p.code", "s.plan_code")
    .innerJoin("users as u", (join) =>
      join.on("u.id", "=", checkout.created_by),
    )
    .select([
      "u.email",
      "c.name as workspace",
      "p.name as plan",
      "s.current_period_end",
    ])
    .where("s.company_id", "=", checkout.company_id)
    .executeTakeFirst();
  if (!row) return;
  const amount = `BDT ${checkout.amount_bdt.toLocaleString("en-US")}`;
  const content: BrandedEmailContent = {
    preheader: `We received ${amount} for ${row.workspace}.`,
    eyebrow: checkout.mode === "sandbox" ? "Test payment" : "Receipt",
    title: "Payment received",
    paragraphs: [`${row.workspace} is now on the ${row.plan} plan.`],
    details: [
      { label: "Amount", value: amount },
      { label: "Invoice", value: checkout.invoice },
      { label: "Transaction", value: checkout.gateway_trx_id ?? "" },
      {
        label: "Active until",
        value: row.current_period_end.toLocaleDateString("en-GB", {
          dateStyle: "long",
          timeZone: "Asia/Dhaka",
        }),
      },
    ],
    note: "Keep this email as your record of payment.",
  };
  const support = await getSupportEmail();
  await sendEmail({
    to: row.email,
    subject: `Payment received: ${row.plan} plan`,
    html: renderBrandedEmail(content, support),
    text: renderPlainTextEmail(content, support),
  });
}

/** The owner's view of one checkout, freshly checked while it is open. */
export async function getCompanyCheckout(companyId: string, invoice: string) {
  let checkout = await findCheckout(invoice);
  if (!checkout || checkout.company_id !== companyId) {
    throw new NotFoundError("Payment");
  }
  if (checkout.status !== "paid") {
    // The page still shows what we know when PayStation cannot be reached.
    checkout = await settleCheckout(invoice).catch((err) => {
      if (err instanceof AppError) return checkout as Checkout;
      throw err;
    });
  }
  return formatCheckout(checkout);
}

/** Where the browser goes after PayStation, whatever the outcome. */
export async function getReturnUrl(invoice: string): Promise<string> {
  const checkout = await findCheckout(invoice);
  return checkout
    ? `${env.APP_URL}/w/${checkout.company_id}/billing/payment/${invoice}`
    : `${env.APP_URL}/pricing`;
}

/** Catch payments whose customer closed the tab before coming back. */
export async function settleOpenCheckouts(now = new Date()): Promise<void> {
  await db
    .updateTable("billing_checkouts")
    .set({ status: "expired", updated_at: now })
    .where("status", "=", "started")
    .where("created_at", "<", new Date(now.getTime() - OPEN_HOURS * HOUR_MS))
    .execute();
  const recheckBefore = new Date(now.getTime() - 4 * 60_000);
  const open = await db
    .selectFrom("billing_checkouts")
    .select("invoice")
    .where("status", "=", "started")
    .where("created_at", "<", recheckBefore)
    .where((eb) =>
      eb.or([
        eb("checked_at", "is", null),
        eb("checked_at", "<", recheckBefore),
      ]),
    )
    .orderBy("checked_at", (ob) => ob.asc().nullsFirst())
    .limit(25)
    .execute();
  for (const { invoice } of open) {
    try {
      await settleCheckout(invoice);
    } catch (err) {
      logger.warn({ invoice, err: formatError(err) }, "Checkout check failed");
      // PayStation is probably down; the next cycle tries again.
      return;
    }
  }
}

export async function listCheckouts(params: {
  status?: Checkout["status"];
  page: number;
  limit: number;
}) {
  const query = db
    .selectFrom("billing_checkouts as b")
    .innerJoin("companies as c", "c.id", "b.company_id")
    .leftJoin("users as u", "u.id", "b.created_by")
    .$if(Boolean(params.status), (qb) =>
      qb.where("b.status", "=", params.status as Checkout["status"]),
    );
  const [{ count }, rows] = await Promise.all([
    query
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow(),
    query
      .selectAll("b")
      .select(["c.name as company_name", "u.email as created_by_email"])
      .orderBy("b.created_at", "desc")
      .orderBy("b.id")
      .limit(params.limit)
      .offset((params.page - 1) * params.limit)
      .execute(),
  ]);
  return {
    total: Number(count),
    checkouts: rows.map((row) => ({
      ...formatCheckout(row),
      companyId: row.company_id,
      companyName: row.company_name,
      submittedByEmail: row.created_by_email,
    })),
  };
}

/** Decide a checkout PayStation confirmed but the amount did not match. */
export async function resolveCheckout(
  id: string,
  actorId: string,
  decision: { approve: boolean; note: string },
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const checkout = await trx
      .selectFrom("billing_checkouts")
      .selectAll()
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!checkout) throw new NotFoundError("Payment");
    if (checkout.status !== "review") {
      throw new ConflictError("This payment does not need a decision.");
    }
    if (decision.approve) {
      await recordPaid(
        trx,
        checkout,
        {
          // The invoice stands in when the transaction ID is already used.
          trxId: checkout.invoice,
          method: checkout.gateway_method,
        },
        actorId,
        decision.note,
      );
      return;
    }
    await trx
      .updateTable("billing_checkouts")
      .set({ status: "failed", note: decision.note, updated_at: new Date() })
      .where("id", "=", id)
      .execute();
    await writePlatformAudit(trx, {
      actorId,
      companyId: checkout.company_id,
      action: "payment.rejected",
      details: { invoice: checkout.invoice, note: decision.note },
    });
  });
}
