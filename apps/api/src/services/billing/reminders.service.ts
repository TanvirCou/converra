import { type BillingCycle, db } from "@converra/database";
import { sql } from "kysely";
import { sendEmail } from "../../lib/email.js";
import {
  type BrandedEmailContent,
  emailHeaderText,
  renderBrandedEmail,
  renderPlainTextEmail,
} from "../../lib/email-template.js";
import { env } from "../../lib/env.js";
import { createLogger } from "../../lib/logger.js";
import { getSupportEmail } from "./settings.service.js";

const logger = createLogger("BillingReminders");
const DAY_MS = 86_400_000;
/** How long before the period ends the first email goes out. */
const NOTICE_DAYS = 3;
/** Later than this after writes stopped, an email would only surprise. */
const LATE_DAYS = 7;
const RETRY_AFTER_MS = 60 * 60_000;

export type ReminderStage = "soon" | "ended" | "read_only";

export interface Reminder {
  stage: ReminderStage;
  companyId: string;
  workspace: string;
  isTrial: boolean;
  planName: string;
  billingCycle: BillingCycle;
  priceBdt: number;
  periodEnd: Date;
}

const day = (date: Date) =>
  date.toLocaleDateString("en-GB", {
    dateStyle: "long",
    timeZone: "Asia/Dhaka",
  });

export function reminderEmail(
  reminder: Reminder,
  graceDays = env.BILLING_GRACE_DAYS,
): { subject: string; content: BrandedEmailContent } {
  const { stage, isTrial, workspace, planName } = reminder;
  const what = isTrial ? "free trial" : `${planName} plan`;
  const end = day(reminder.periodEnd);
  const writesEnd = day(
    new Date(reminder.periodEnd.getTime() + graceDays * DAY_MS),
  );
  const price = `BDT ${reminder.priceBdt.toLocaleString("en-US")} a ${
    reminder.billingCycle === "yearly" ? "year" : "month"
  }`;
  const text = {
    soon: {
      title: `Your ${what} ends on ${end}`,
      paragraphs: [
        graceDays > 0
          ? `Everything in ${workspace} keeps working until ${writesEnd}. After that you can still see all your data, but you cannot send messages or take orders until you pay.`
          : `After that you can still see all your data in ${workspace}, but you cannot send messages or take orders until you pay.`,
      ],
    },
    ended: {
      title: `Your ${what} has ended`,
      paragraphs: [
        `${workspace} still works until ${writesEnd}. Pay before then and your team will not notice anything.`,
      ],
    },
    read_only: {
      title: `${emailHeaderText(workspace)} is now read-only`,
      paragraphs: [
        `Your ${what} ended on ${end}, so your team cannot send messages or take orders. Your chats, customers and orders are all still there.`,
        "Everything works again as soon as a payment is confirmed.",
      ],
    },
  }[stage];
  return {
    subject: text.title,
    content: {
      preheader: text.paragraphs[0],
      eyebrow: "Plan & billing",
      ...text,
      details: [
        { label: "Workspace", value: workspace },
        ...(isTrial ? [] : [{ label: "Plan", value: `${planName}, ${price}` }]),
      ],
      action: {
        label: isTrial ? "Choose a plan" : "Pay now",
        url: new URL(
          `/w/${encodeURIComponent(reminder.companyId)}/billing`,
          env.APP_URL,
        ).toString(),
      },
      note: "You get this email because you own this workspace. Nothing is charged on its own.",
    },
  };
}

/** The periods an email of this stage is about. */
function endsWithin(stage: ReminderStage, now: Date): [Date, Date] {
  const at = (days: number) => new Date(now.getTime() + days * DAY_MS);
  const grace = env.BILLING_GRACE_DAYS;
  if (stage === "soon") return [now, at(NOTICE_DAYS)];
  if (stage === "ended") return [at(-grace), now];
  return [at(-grace - LATE_DAYS), at(-grace)];
}

/**
 * Email owners before their period ends, when it has ended and when the
 * workspace turns read-only, once each. A paid period starts the count again.
 */
export async function sendBillingReminders(
  options: { now?: Date; send?: typeof sendEmail; companyIds?: string[] } = {},
): Promise<number> {
  const { now = new Date(), send = sendEmail, companyIds } = options;
  let sent = 0;
  for (const stage of ["soon", "ended", "read_only"] as const) {
    const [after, until] = endsWithin(stage, now);
    // The update is the claim: only one API replica writes to an owner. One
    // that failed, or was cut off, is tried again later.
    const claimed = await db
      .updateTable("company_subscriptions as s")
      .set({
        reminder_stage: stage,
        reminder_for: sql`s.current_period_end`,
        reminder_tried_at: now,
        reminder_sent_at: null,
      })
      .where("s.current_period_end", ">", after)
      .where("s.current_period_end", "<=", until)
      .where("s.suspended_at", "is", null)
      .where("s.status", "!=", "unpaid")
      // Whoever signed up a moment ago for a short trial knows when it ends.
      .$if(stage === "soon", (qb) =>
        qb.where("s.created_at", "<", new Date(now.getTime() - DAY_MS)),
      )
      .$if(companyIds !== undefined, (qb) =>
        qb.where("s.company_id", "in", companyIds ?? []),
      )
      .where((eb) =>
        eb.or([
          sql<boolean>`s.reminder_stage IS DISTINCT FROM ${stage}`,
          sql<boolean>`s.reminder_for IS DISTINCT FROM s.current_period_end`,
          eb.and([
            eb("s.reminder_sent_at", "is", null),
            eb(
              "s.reminder_tried_at",
              "<",
              new Date(now.getTime() - RETRY_AFTER_MS),
            ),
          ]),
        ]),
      )
      // Whoever has paid by hand only waits for the approval.
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("billing_payments as p")
              .select("p.id")
              .whereRef("p.company_id", "=", "s.company_id")
              .where("p.status", "=", "pending"),
          ),
        ),
      )
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom("companies as c")
            .select("c.id")
            .whereRef("c.id", "=", "s.company_id")
            .where("c.status", "=", "active"),
        ),
      )
      .returning("s.company_id")
      .execute();
    for (const { company_id: companyId } of claimed) {
      if (await remind(companyId, stage, send)) sent++;
    }
  }
  return sent;
}

async function remind(
  companyId: string,
  stage: ReminderStage,
  send: typeof sendEmail,
): Promise<boolean> {
  try {
    const owners = await db
      .selectFrom("company_subscriptions as s")
      .innerJoin("plans as p", "p.code", "s.plan_code")
      .innerJoin("companies as c", "c.id", "s.company_id")
      .innerJoin("company_members as m", "m.company_id", "c.id")
      .innerJoin("users as u", "u.id", "m.user_id")
      .select([
        "u.email",
        "c.name as workspace",
        "p.name as plan_name",
        "p.price_monthly_bdt",
        "p.price_yearly_bdt",
        "s.status",
        "s.billing_cycle",
        "s.current_period_end",
      ])
      .where("s.company_id", "=", companyId)
      // Paid since the claim: there is nothing left to remind of.
      .whereRef("s.reminder_for", "=", "s.current_period_end")
      .where("m.role", "=", "owner")
      .where("u.email_verified_at", "is not", null)
      .execute();
    const support = await getSupportEmail();
    for (const row of owners) {
      const { subject, content } = reminderEmail({
        stage,
        companyId,
        workspace: row.workspace,
        isTrial: row.status === "trialing",
        planName: row.plan_name,
        billingCycle: row.billing_cycle,
        priceBdt:
          row.billing_cycle === "yearly"
            ? row.price_yearly_bdt
            : row.price_monthly_bdt,
        periodEnd: row.current_period_end,
      });
      const result = await send({
        to: row.email,
        subject,
        html: renderBrandedEmail(content, support),
        text: renderPlainTextEmail(content, support),
        signal: AbortSignal.timeout(10_000),
      });
      if (!result.success) throw new Error("The mail was not accepted");
    }
    await db
      .updateTable("company_subscriptions")
      .set({ reminder_sent_at: new Date() })
      .where("company_id", "=", companyId)
      .where("reminder_stage", "=", stage)
      .execute();
    return owners.length > 0;
  } catch {
    // Keep addresses and provider answers out of the log.
    logger.warn({ companyId, stage }, "Billing reminder will be tried again");
    return false;
  }
}
