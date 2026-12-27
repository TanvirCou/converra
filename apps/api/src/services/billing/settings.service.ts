import { type Database, db } from "@converra/database";
import type { Kysely, Transaction } from "kysely";
import { z } from "zod";
import { env } from "../../lib/env.js";
import { ValidationError } from "../../lib/errors.js";
import { sealSecret } from "../sales/secrets.js";
import { writePlatformAudit } from "./audit.js";

type Db = Kysely<Database> | Transaction<Database>;

const text = (max: number) => z.string().trim().max(max);
// Shown as links on the public site, so nothing but a web address may pass.
const link = text(300).refine(
  (value) => value === "" || /^https?:\/\/\S+$/i.test(value),
  "Enter a full web address that starts with https://",
);

/** What an operator edits. Every field has a default, so an empty table works. */
export const settingsSchemas = {
  site: z.object({
    companyName: text(80).default(""),
    supportEmail: z.union([z.literal(""), text(254).email()]).default(""),
    supportPhone: text(40).default(""),
    whatsapp: text(40).default(""),
    address: text(300).default(""),
    announcement: text(160).default(""),
    facebookUrl: link.default(""),
    linkedinUrl: link.default(""),
    youtubeUrl: link.default(""),
  }),
  billing: z.object({
    signupsOpen: z.boolean().default(true),
    trialDays: z.number().int().min(1).max(365).default(env.BILLING_TRIAL_DAYS),
  }),
  payments: z.object({
    // The sandbox activates plans without real money, so production starts off.
    gateway: z
      .enum(["off", "sandbox", "live"])
      .default(env.NODE_ENV === "production" ? "off" : "sandbox"),
    merchantId: text(60).default(""),
    customerPaysCharge: z.boolean().default(false),
    manualPayments: z.boolean().default(true),
    instructions: text(2000).default(env.BILLING_PAYMENT_INSTRUCTIONS),
  }),
};

export type SettingsSection = keyof typeof settingsSchemas;
type Settings<K extends SettingsSection> = z.infer<(typeof settingsSchemas)[K]>;
const PASSWORD_KEY = "paystation_password";

async function readValue(key: string, executor: Db): Promise<unknown> {
  const row = await executor
    .selectFrom("platform_settings")
    .select("value")
    .where("key", "=", key)
    .executeTakeFirst();
  return row?.value;
}

export async function getSettings<K extends SettingsSection>(
  section: K,
  executor: Db = db,
): Promise<Settings<K>> {
  const stored = (await readValue(section, executor)) ?? {};
  return settingsSchemas[section].parse(stored) as Settings<K>;
}

/** The sealed merchant password; only the gateway client opens it. */
export async function getSealedGatewayPassword(): Promise<string | null> {
  const value = (await readValue(PASSWORD_KEY, db)) as
    | { sealed?: string }
    | undefined;
  return value?.sealed ?? null;
}

export async function getAllSettings() {
  const [site, billing, payments, password] = await Promise.all([
    getSettings("site"),
    getSettings("billing"),
    getSettings("payments"),
    getSealedGatewayPassword(),
  ]);
  return { site, billing, payments: { ...payments, hasPassword: !!password } };
}

/** Where customers write for help. Empty while nobody has set it. */
export async function getSupportEmail(): Promise<string> {
  // A mail must still go out when the settings cannot be read.
  const site = await getSettings("site").catch(() => null);
  return site?.supportEmail || env.LEGAL_CONTACT_EMAIL;
}

/** Everything the public site may know. */
export async function getPublicSite() {
  const { site, billing, payments } = await getAllSettings();
  return {
    ...site,
    companyName: site.companyName || env.LEGAL_COMPANY_NAME,
    supportEmail: site.supportEmail || env.LEGAL_CONTACT_EMAIL,
    ...billing,
    graceDays: env.BILLING_GRACE_DAYS,
    onlinePayments: payments.gateway !== "off",
  };
}

export async function saveSettings<K extends SettingsSection>(
  section: K,
  actorId: string,
  value: Settings<K>,
  password?: string,
): Promise<void> {
  if (section === "payments") {
    const payments = value as Settings<"payments">;
    const hasPassword = password || (await getSealedGatewayPassword());
    if (payments.gateway === "live" && !(payments.merchantId && hasPassword)) {
      throw new ValidationError(
        "Enter your PayStation merchant ID and password before going live.",
      );
    }
  }
  const rows: { key: string; value: string }[] = [
    { key: section, value: JSON.stringify(value) },
  ];
  if (password) {
    const sealed = sealSecret("platform", PASSWORD_KEY, password);
    rows.push({ key: PASSWORD_KEY, value: JSON.stringify({ sealed }) });
  }
  await db.transaction().execute(async (trx) => {
    for (const row of rows) {
      await trx
        .insertInto("platform_settings")
        .values(row)
        .onConflict((oc) =>
          oc
            .column("key")
            .doUpdateSet({ value: row.value, updated_at: new Date() }),
        )
        .execute();
    }
    await writePlatformAudit(trx, {
      actorId,
      action: `settings.${section}`,
      details: {
        ...(value as Record<string, unknown>),
        ...(password && { password: "changed" }),
      },
    });
  });
}
