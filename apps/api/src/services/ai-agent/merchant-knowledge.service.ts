/**
 * Merchant Persona, Business Hours, and FAQ Knowledge Service
 * Supports global company settings and granular per-WhatsApp-connection settings.
 */

import { type Database, db } from "@converra/database";
import type { SlaPolicy } from "@converra/shared";
import { type Selectable, sql } from "kysely";
import { createLogger, formatError } from "../../lib/logger.js";
import { canStoreChannelCredentials } from "../channel-credential.service.js";
import { openSecret, sealSecret } from "../sales/secrets.js";
import { isWithinBusinessHours } from "../sla-policy/calendar.js";
import { getCurrentSlaPolicy } from "../sla-policy/policy.service.js";
import { getTenantConnection } from "../tenant.service.js";
import {
  DEFAULT_DELIVERY_FEES,
  DEFAULT_FALLBACK_GEMINI_MODEL,
  DEFAULT_OUTSIDE_DHAKA_ADVANCE_AMOUNT,
  DEFAULT_PRIMARY_GEMINI_MODEL,
} from "./constants.js";
import type { MerchantPromptContext } from "./gemini/prompts.js";

const logger = createLogger("MerchantKnowledge");

export interface MerchantAiSettings {
  companyId: string;
  connectionId?: string;
  enabled: boolean;
  storeName: string;
  personaName: string;
  personaTone: "friendly" | "formal" | "enthusiastic";
  insideDhakaFee: number;
  subDhakaFee: number;
  outsideDhakaFee: number;
  outsideDhakaAdvanceRequired: boolean;
  outsideDhakaAdvanceAmount: number;
  paymentMethods: string[];
  customInstructions?: string;
  faqs?: MerchantFaq[];
}

export interface MerchantFaq {
  question: string;
  answer: string;
}

export interface CompanyAiSettings {
  companyId: string;
  isMuted: boolean;
  geminiApiKey?: string | null;
  primaryModel: string;
  fallbackModel: string;
  updatedBy?: string | null;
  updatedAt?: Date | null;
}

function sanitizeModelName(
  model: string | null | undefined,
  fallback: string,
): string {
  if (!model) return fallback;
  const trimmed = model.trim();
  // Upgrade legacy/deprecated models that Google returns 404 for
  if (
    trimmed === "gemini-2.0-flash" ||
    trimmed === "gemini-1.5-flash" ||
    trimmed === "gemini-1.5-pro" ||
    trimmed === "gemini-2.0-flash-lite"
  ) {
    return fallback;
  }
  return trimmed;
}

/** Marks a sealed key; one saved before keys were sealed has no mark. */
const SEALED = "sealed:";

const sealKey = (companyId: string, key: string) =>
  SEALED + sealSecret(companyId, "gemini_api_key", key);

/** The stored key, sealing one that is still in plain text. */
async function openKey(
  companyId: string,
  stored: string | null,
): Promise<string | null> {
  if (!stored) return null;
  try {
    if (stored.startsWith(SEALED)) {
      return openSecret(
        companyId,
        "gemini_api_key",
        stored.slice(SEALED.length),
      );
    }
    if (canStoreChannelCredentials()) {
      await db
        .updateTable("company_ai_settings")
        .set({ gemini_api_key: sealKey(companyId, stored) })
        .where("company_id", "=", companyId)
        .where("gemini_api_key", "=", stored)
        .execute();
    }
    return stored;
  } catch (error) {
    logger.error(
      { err: formatError(error), companyId },
      "Could not read or seal the workspace's Gemini key",
    );
    return stored.startsWith(SEALED) ? null : stored;
  }
}

/** A stored set of rules, without its store name: that has its own fallbacks. */
const fromRow = (
  row: Selectable<Database["connection_ai_settings"]>,
): Partial<MerchantAiSettings> => ({
  enabled: row.enabled,
  personaName: row.persona_name || undefined,
  personaTone:
    (row.persona_tone as MerchantAiSettings["personaTone"]) || undefined,
  insideDhakaFee: Number(row.inside_dhaka_fee),
  subDhakaFee: Number(row.sub_dhaka_fee),
  outsideDhakaFee: Number(row.outside_dhaka_fee),
  outsideDhakaAdvanceRequired: row.outside_dhaka_advance_required,
  outsideDhakaAdvanceAmount: Number(row.outside_dhaka_advance_amount),
  customInstructions: row.custom_instructions || undefined,
  faqs:
    Array.isArray(row.faqs) && row.faqs.length > 0
      ? (row.faqs as MerchantFaq[])
      : undefined,
});

/**
 * Rules live in `connection_ai_settings`, one row per line. The row whose
 * connection is the company's own id holds the rules for all lines.
 */
export class MerchantKnowledgeService {
  private customSettings = new Map<string, Partial<MerchantAiSettings>>();
  private companyAiSettingsCache = new Map<
    string,
    Partial<CompanyAiSettings>
  >();

  public setCompanyAiSettingsMock(
    companyId: string,
    settings: Partial<CompanyAiSettings>,
  ): void {
    this.companyAiSettingsCache.set(companyId, settings);
  }

  async getCompanyAiSettings(companyId: string): Promise<CompanyAiSettings> {
    const cached = this.companyAiSettingsCache.get(companyId);
    if (cached) {
      return {
        companyId,
        isMuted: cached.isMuted ?? false,
        geminiApiKey: cached.geminiApiKey ?? null,
        primaryModel: sanitizeModelName(
          cached.primaryModel,
          DEFAULT_PRIMARY_GEMINI_MODEL,
        ),
        fallbackModel: sanitizeModelName(
          cached.fallbackModel,
          DEFAULT_FALLBACK_GEMINI_MODEL,
        ),
        updatedBy: cached.updatedBy ?? null,
        updatedAt: cached.updatedAt ?? null,
      };
    }

    try {
      const row = await db
        .selectFrom("company_ai_settings")
        .selectAll()
        .where("company_id", "=", companyId)
        .executeTakeFirst();

      if (row) {
        return {
          companyId,
          isMuted: Boolean(row.is_muted),
          geminiApiKey: await openKey(companyId, row.gemini_api_key),
          primaryModel: sanitizeModelName(
            row.primary_model,
            DEFAULT_PRIMARY_GEMINI_MODEL,
          ),
          fallbackModel: sanitizeModelName(
            row.fallback_model,
            DEFAULT_FALLBACK_GEMINI_MODEL,
          ),
          updatedBy: row.updated_by ?? null,
          updatedAt: row.updated_at ? new Date(row.updated_at) : null,
        };
      }
    } catch {
      // Return defaults if table doesn't exist yet or query fails
    }

    return {
      companyId,
      isMuted: false,
      geminiApiKey: null,
      primaryModel: DEFAULT_PRIMARY_GEMINI_MODEL,
      fallbackModel: DEFAULT_FALLBACK_GEMINI_MODEL,
      updatedBy: null,
      updatedAt: null,
    };
  }

  /** Read from the database each time: a stale number costs customers money. */
  async getBkashNumber(companyId: string): Promise<string | null> {
    const row = await db
      .selectFrom("company_ai_settings")
      .select("bkash_number")
      .where("company_id", "=", companyId)
      .executeTakeFirst();
    return row?.bkash_number ?? null;
  }

  /** Throws when it cannot save, so nobody believes a number changed that did not. */
  async saveBkashNumber(
    companyId: string,
    bkashNumber: string | null,
    updatedBy: string,
  ): Promise<void> {
    const values = {
      bkash_number: bkashNumber,
      updated_by: updatedBy,
      updated_at: new Date(),
    };
    await db
      .insertInto("company_ai_settings")
      .values({
        company_id: companyId,
        primary_model: DEFAULT_PRIMARY_GEMINI_MODEL,
        fallback_model: DEFAULT_FALLBACK_GEMINI_MODEL,
        ...values,
      })
      .onConflict((oc) => oc.column("company_id").doUpdateSet(values))
      .execute();
  }

  async saveCompanyAiSettings(
    companyId: string,
    settings: Partial<CompanyAiSettings>,
    updatedBy?: string,
  ): Promise<CompanyAiSettings> {
    const current = await this.getCompanyAiSettings(companyId);
    const isMuted =
      settings.isMuted !== undefined ? settings.isMuted : current.isMuted;
    const newKey = settings.geminiApiKey?.trim() || null;
    const geminiApiKey =
      settings.geminiApiKey !== undefined ? newKey : current.geminiApiKey;
    // Outside the try below: a key that cannot be sealed must not be reported
    // as saved.
    const sealedKey = newKey && sealKey(companyId, newKey);
    const primaryModel = sanitizeModelName(
      settings.primaryModel || current.primaryModel,
      DEFAULT_PRIMARY_GEMINI_MODEL,
    );
    const fallbackModel = sanitizeModelName(
      settings.fallbackModel || current.fallbackModel,
      DEFAULT_FALLBACK_GEMINI_MODEL,
    );

    try {
      await sql`
        CREATE TABLE IF NOT EXISTS public.company_ai_settings (
          company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
          is_muted BOOLEAN NOT NULL DEFAULT false,
          gemini_api_key TEXT,
          primary_model VARCHAR(100) NOT NULL DEFAULT 'gemini-2.5-flash',
          fallback_model VARCHAR(100) NOT NULL DEFAULT 'gemini-3-flash-preview',
          updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `.execute(db);

      await sql`
        INSERT INTO public.company_ai_settings (
          company_id,
          is_muted,
          gemini_api_key,
          primary_model,
          fallback_model,
          updated_by,
          updated_at
        ) VALUES (
          ${companyId}::uuid,
          ${isMuted},
          ${sealedKey},
          ${primaryModel},
          ${fallbackModel},
          ${updatedBy ? sql`${updatedBy}::uuid` : null},
          now()
        )
        ON CONFLICT (company_id)
        DO UPDATE SET
          is_muted = EXCLUDED.is_muted,
          gemini_api_key = ${
            settings.geminiApiKey !== undefined
              ? sql`EXCLUDED.gemini_api_key`
              : sql`company_ai_settings.gemini_api_key`
          },
          primary_model = EXCLUDED.primary_model,
          fallback_model = EXCLUDED.fallback_model,
          updated_by = EXCLUDED.updated_by,
          updated_at = now()
      `.execute(db);
    } catch (err) {
      console.error("Failed to persist company AI settings:", err);
    }

    const updated: CompanyAiSettings = {
      companyId,
      isMuted,
      geminiApiKey,
      primaryModel,
      fallbackModel,
      updatedBy: updatedBy || current.updatedBy,
      updatedAt: new Date(),
    };

    this.companyAiSettingsCache.set(companyId, updated);
    return updated;
  }

  public setMerchantSettings(
    companyId: string,
    settings: Partial<MerchantAiSettings>,
  ): void {
    this.customSettings.set(companyId, settings);
  }

  public setConnectionSettings(
    companyId: string,
    connectionId: string,
    settings: Partial<MerchantAiSettings>,
  ): void {
    this.customSettings.set(`${companyId}:${connectionId}`, settings);
  }

  private mergeWithDefaults(
    companyId: string,
    connectionId?: string,
    custom?: Partial<MerchantAiSettings>,
  ): MerchantAiSettings {
    const defaultInsideDhaka = DEFAULT_DELIVERY_FEES.INSIDE_DHAKA;
    const defaultSubDhaka = DEFAULT_DELIVERY_FEES.SUB_DHAKA;
    const defaultOutsideDhaka = DEFAULT_DELIVERY_FEES.OUTSIDE_DHAKA;

    return {
      companyId,
      connectionId,
      enabled: custom?.enabled ?? true,
      storeName: custom?.storeName ?? "Converra Store",
      personaName: custom?.personaName ?? "Maya",
      personaTone: custom?.personaTone ?? "friendly",
      insideDhakaFee: custom?.insideDhakaFee ?? defaultInsideDhaka,
      subDhakaFee: custom?.subDhakaFee ?? defaultSubDhaka,
      outsideDhakaFee: custom?.outsideDhakaFee ?? defaultOutsideDhaka,
      outsideDhakaAdvanceRequired: custom?.outsideDhakaAdvanceRequired ?? true,
      outsideDhakaAdvanceAmount:
        custom?.outsideDhakaAdvanceAmount ??
        DEFAULT_OUTSIDE_DHAKA_ADVANCE_AMOUNT,
      paymentMethods: custom?.paymentMethods ?? [
        "Cash on Delivery (COD)",
        "bKash Merchant",
        "Nagad",
      ],
      customInstructions: custom?.customInstructions,
      faqs: custom?.faqs,
    };
  }

  /**
   * Retrieves merchant AI configuration from database or defaults for the company
   */
  async getMerchantSettings(companyId: string): Promise<MerchantAiSettings> {
    const custom = this.customSettings.get(companyId);
    const [shared] = await this.readRules(companyId);

    let storeName = "Converra Store";

    try {
      const tenantDb = getTenantConnection(companyId);
      const company = await tenantDb
        .selectFrom("whatsapp_connections")
        .select(["name"])
        .where("archived_at", "is", null)
        .limit(1)
        .executeTakeFirst();

      if (company?.name) {
        storeName = company.name;
      }
    } catch {
      // Fall back to default if tenant DB or connection query fails
    }

    return this.mergeWithDefaults(companyId, undefined, {
      ...(shared && fromRow(shared)),
      storeName: shared?.store_name || storeName,
      ...custom,
    });
  }

  /**
   * What the AI follows on one line: its own rules, else the rules for all
   * lines, else the defaults.
   */
  async getConnectionSettings(
    companyId: string,
    connectionId: string,
  ): Promise<MerchantAiSettings> {
    const inMemory = this.customSettings.get(`${companyId}:${connectionId}`);
    if (inMemory) {
      return this.mergeWithDefaults(companyId, connectionId, inMemory);
    }

    const rows = await this.readRules(companyId, connectionId);
    const row =
      rows.find((r) => r.connection_id === connectionId) ??
      rows.find((r) => r.connection_id === companyId);
    return this.mergeWithDefaults(companyId, connectionId, {
      ...(row && fromRow(row)),
      storeName:
        row?.store_name ||
        (await this.getLineName(companyId, connectionId)) ||
        "Converra Store",
    });
  }

  /**
   * The rules for all lines, which any line without its own follows. An empty
   * store name means each line goes by its own.
   */
  async getSharedSettings(companyId: string): Promise<MerchantAiSettings> {
    const [row] = await this.readRules(companyId);
    return this.mergeWithDefaults(companyId, undefined, {
      ...(row && fromRow(row)),
      storeName: row?.store_name ?? "",
    });
  }

  saveSharedSettings(
    companyId: string,
    settings: Partial<MerchantAiSettings>,
  ): Promise<MerchantAiSettings> {
    return this.saveRules(companyId, companyId, settings);
  }

  /** Puts one line, or every line, back on the rules for all lines. */
  async dropOwnSettings(
    companyId: string,
    connectionId?: string,
  ): Promise<void> {
    let query = db
      .deleteFrom("connection_ai_settings")
      .where("company_id", "=", companyId)
      .where("connection_id", "!=", companyId);
    if (connectionId) query = query.where("connection_id", "=", connectionId);
    await query.execute();
  }

  /** The rules for all lines and, when asked for, one line's own. */
  private async readRules(companyId: string, connectionId?: string) {
    try {
      return await db
        .selectFrom("connection_ai_settings")
        .selectAll()
        .where("company_id", "=", companyId)
        .where("connection_id", "in", [
          companyId,
          ...(connectionId ? [connectionId] : []),
        ])
        .execute();
    } catch {
      return [];
    }
  }

  /** What a WhatsApp number, Page, account or bot is called. */
  private async getLineName(companyId: string, connectionId: string) {
    try {
      const tenantDb = getTenantConnection(companyId);
      const number = await tenantDb
        .selectFrom("whatsapp_connections")
        .select("name")
        .where("id", "=", connectionId)
        .executeTakeFirst();
      if (number) return number.name;
      const account = await tenantDb
        .selectFrom("channel_accounts")
        .select("display_name")
        .where("id", "=", connectionId)
        .executeTakeFirst();
      return account?.display_name ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Persists AI configuration for a specific WhatsApp connection.
   */
  async saveConnectionSettings(
    companyId: string,
    connectionId: string,
    settings: Partial<MerchantAiSettings>,
  ): Promise<MerchantAiSettings> {
    return this.saveRules(companyId, connectionId, settings);
  }

  /** `target` is a line, or the company itself for the rules of all lines. */
  private async saveRules(
    companyId: string,
    target: string,
    settings: Partial<MerchantAiSettings>,
  ): Promise<MerchantAiSettings> {
    const shared = target === companyId;
    const current = shared
      ? await this.getSharedSettings(companyId)
      : await this.getConnectionSettings(companyId, target);
    const updated: MerchantAiSettings = {
      ...current,
      ...settings,
      companyId,
      connectionId: shared ? undefined : target,
    };

    const faqsJson = JSON.stringify(updated.faqs || []);

    await sql`
      INSERT INTO public.connection_ai_settings (
        company_id,
        connection_id,
        enabled,
        persona_name,
        persona_tone,
        store_name,
        custom_instructions,
        inside_dhaka_fee,
        sub_dhaka_fee,
        outside_dhaka_fee,
        outside_dhaka_advance_required,
        outside_dhaka_advance_amount,
        faqs,
        updated_at
      ) VALUES (
        ${companyId}::uuid,
        ${target}::uuid,
        ${updated.enabled},
        ${updated.personaName},
        ${updated.personaTone},
        ${updated.storeName},
        ${updated.customInstructions || null},
        ${updated.insideDhakaFee},
        ${updated.subDhakaFee},
        ${updated.outsideDhakaFee},
        ${updated.outsideDhakaAdvanceRequired},
        ${updated.outsideDhakaAdvanceAmount},
        ${faqsJson}::jsonb,
        now()
      )
      ON CONFLICT (company_id, connection_id)
      DO UPDATE SET
        enabled = EXCLUDED.enabled,
        persona_name = EXCLUDED.persona_name,
        persona_tone = EXCLUDED.persona_tone,
        store_name = EXCLUDED.store_name,
        custom_instructions = EXCLUDED.custom_instructions,
        inside_dhaka_fee = EXCLUDED.inside_dhaka_fee,
        sub_dhaka_fee = EXCLUDED.sub_dhaka_fee,
        outside_dhaka_fee = EXCLUDED.outside_dhaka_fee,
        outside_dhaka_advance_required = EXCLUDED.outside_dhaka_advance_required,
        outside_dhaka_advance_amount = EXCLUDED.outside_dhaka_advance_amount,
        faqs = EXCLUDED.faqs,
        updated_at = now()
    `.execute(db);

    // Read back from the database from now on: the rules for all lines, or a
    // line's return to them, may be saved by another process.
    this.customSettings.delete(`${companyId}:${target}`);
    return updated;
  }

  /**
   * Lists all WhatsApp connections in the workspace alongside their AI configuration.
   */
  async listAllConnectionSettings(companyId: string) {
    let connections: Array<{
      id: string;
      name: string | null;
      phone_number: string | null;
      jid: string | null;
      status: string;
      channel: "whatsapp" | "messenger" | "instagram" | "telegram";
    }> = [];

    try {
      const tenantDb = getTenantConnection(companyId);
      const numbers = await tenantDb
        .selectFrom("whatsapp_connections")
        .select(["id", "name", "phone_number", "jid", "status"])
        .where("archived_at", "is", null)
        .execute();
      connections = numbers.map((row) => ({
        ...row,
        channel: "whatsapp" as const,
      }));
      // Messenger Pages, Instagram accounts and Telegram bots are lines too: the AI answers their
      // chats and looks up their persona and instructions by account id.
      const accounts = await tenantDb
        .selectFrom("channel_accounts")
        .select(["id", "display_name", "status", "channel", "provider"])
        .where("provider", "in", ["meta_cloud", "telegram_bot"])
        .where("archived_at", "is", null)
        .execute();
      for (const account of accounts) {
        connections.push({
          id: account.id,
          name: account.display_name,
          phone_number: null,
          jid: null,
          status: account.status,
          channel:
            account.provider === "telegram_bot"
              ? "telegram"
              : account.channel === "instagram"
                ? "instagram"
                : "messenger",
        });
      }
    } catch {
      // Return empty if tenant error
    }

    let settingsRows: any[] = [];
    try {
      settingsRows = await db
        .selectFrom("connection_ai_settings")
        .selectAll()
        .where("company_id", "=", companyId)
        .execute();
    } catch {
      // Ignore
    }

    const settingsMap = new Map<string, any>();
    for (const row of settingsRows) {
      settingsMap.set(row.connection_id, row);
    }

    return connections.map((conn) => {
      const own = settingsMap.get(conn.id);
      const row = own ?? settingsMap.get(companyId);
      return {
        connectionId: conn.id,
        connectionName: conn.name,
        channel: conn.channel,
        phoneNumber: conn.phone_number,
        jid: conn.jid,
        status: conn.status,
        /** Off when the line follows the rules for all lines. */
        hasOwnRules: Boolean(own),
        enabled: row ? row.enabled : true,
        personaName: row?.persona_name || "Maya",
        personaTone: row?.persona_tone || "friendly",
        storeName: row?.store_name || conn.name || "Converra Store",
        customInstructions: row?.custom_instructions || "",
        insideDhakaFee: row
          ? Number(row.inside_dhaka_fee)
          : DEFAULT_DELIVERY_FEES.INSIDE_DHAKA,
        subDhakaFee: row
          ? Number(row.sub_dhaka_fee)
          : DEFAULT_DELIVERY_FEES.SUB_DHAKA,
        outsideDhakaFee: row
          ? Number(row.outside_dhaka_fee)
          : DEFAULT_DELIVERY_FEES.OUTSIDE_DHAKA,
        outsideDhakaAdvanceRequired: row
          ? row.outside_dhaka_advance_required
          : true,
        outsideDhakaAdvanceAmount: row
          ? Number(row.outside_dhaka_advance_amount)
          : DEFAULT_OUTSIDE_DHAKA_ADVANCE_AMOUNT,
        faqs: Array.isArray(row?.faqs) ? row.faqs : [],
        updatedAt: row?.updated_at || null,
      };
    });
  }

  /**
   * Checks company operational business hours via SLA policy calendar
   */
  async getBusinessHoursStatus(
    companyId: string,
    timestamp: Date = new Date(),
  ): Promise<{
    isWithin: boolean;
    description: string;
    timezone: string;
  }> {
    try {
      const policy: SlaPolicy = await getCurrentSlaPolicy(companyId);
      const isWithin = isWithinBusinessHours(policy, timestamp);

      return {
        isWithin,
        description:
          "Saturday to Thursday, 10:00 AM - 8:00 PM BST (Friday Closed)",
        timezone: policy.timezone || "Asia/Dhaka",
      };
    } catch {
      // If company has no SLA policy, check default BST schedule (Sat-Thu 10am-8pm)
      const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Dhaka",
        hour: "numeric",
        hour12: false,
        weekday: "short",
      });
      const parts = formatter.formatToParts(timestamp);
      const weekday = parts.find((p) => p.type === "weekday")?.value || "";
      const hour = Number.parseInt(
        parts.find((p) => p.type === "hour")?.value || "0",
        10,
      );

      // Friday closed (Fri); Sat-Thu open 10:00 to 20:00
      const isFriday = weekday.startsWith("Fri");
      const isWithin = !isFriday && hour >= 10 && hour < 20;

      return {
        isWithin,
        description:
          "Saturday to Thursday, 10:00 AM - 8:00 PM BST (Friday Closed)",
        timezone: "Asia/Dhaka",
      };
    }
  }

  /**
   * Default authentic Bangladeshi social commerce retail FAQs template
   */
  async getStoreFaqs(
    _companyId: string,
    advanceRequired = true,
  ): Promise<MerchantFaq[]> {
    return [
      {
        question: "Delivery charge koto pore? (What are delivery charges?)",
        answer: "Inside Dhaka ৳80, Dhaka Suburbs ৳120, and Outside Dhaka ৳150.",
      },
      {
        question: "Koto dine delivery pabo? (How long does delivery take?)",
        answer:
          "Inside Dhaka within 24-48 hours. Dhaka Suburbs within 2-3 days. Outside Dhaka 3-5 business days via courier.",
      },
      {
        question: "Cash on delivery ache ki? (Is Cash on Delivery available?)",
        answer: advanceRequired
          ? "Ji bhaiya, Cash on Delivery available ache. Outside Dhaka orders-er jonno delivery charge advance korte hoy, remaining product price Cash on Delivery-te dite parben."
          : "Ji bhaiya, shob jaygay Cash on Delivery available ache. Kono advance lagbe na.",
      },
      {
        question: "Product exchange kora jabe? (Can I exchange a product?)",
        answer:
          "Ji oboshshoi, amader exchange policy onujayi exchange facility paben.",
      },
      {
        question: "Payment kivabe kora jabe? (How can I pay?)",
        answer:
          "Apni Cash on Delivery, bKash athoba Nagad-er maddhome payment korte parben.",
      },
    ];
  }

  /**
   * Assembles full MerchantPromptContext for prompt generator.
   * If a connectionId is provided, uses that connection's specific AI instructions & settings.
   */
  async buildPromptContext(
    companyId: string,
    connectionId?: string,
  ): Promise<MerchantPromptContext> {
    const settings = connectionId
      ? await this.getConnectionSettings(companyId, connectionId)
      : await this.getMerchantSettings(companyId);

    const hours = await this.getBusinessHoursStatus(companyId);
    const faqs = Array.isArray(settings.faqs)
      ? settings.faqs
      : await this.getStoreFaqs(
          companyId,
          settings.outsideDhakaAdvanceRequired,
        );

    // Without a number the AI says the team will send one, which is safe.
    const bkashNumber = await this.getBkashNumber(companyId).catch((err) => {
      console.error("Failed to load the workspace bKash number:", err);
      return null;
    });

    return {
      storeName: settings.storeName,
      personaName: settings.personaName,
      personaTone: settings.personaTone,
      businessHoursText: hours.description,
      isWithinBusinessHours: hours.isWithin,
      insideDhakaFee: settings.insideDhakaFee,
      subDhakaFee: settings.subDhakaFee,
      outsideDhakaFee: settings.outsideDhakaFee,
      outsideDhakaAdvanceRequired: settings.outsideDhakaAdvanceRequired,
      outsideDhakaAdvanceAmount: settings.outsideDhakaAdvanceAmount,
      paymentMethods: settings.paymentMethods,
      bkashNumber,
      faqs,
      customInstructions: settings.customInstructions,
    };
  }
}

export const merchantKnowledgeService = new MerchantKnowledgeService();
