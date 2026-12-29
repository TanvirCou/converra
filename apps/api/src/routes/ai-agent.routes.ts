/**
 * AI Agent Routes
 *
 * Provides endpoints for controlling and monitoring the AI assistant:
 * - POST /contacts/:id/pause - Pause AI replies for a contact
 * - POST /contacts/:id/resume - Resume AI replies for a contact
 * - GET /contacts/:id/status - Get current AI status and tags for a contact
 * - GET /connections/overview - Get list of all WhatsApp connections with AI configuration
 * - GET /connections/:connectionId/settings - Get AI settings and custom instructions for a WhatsApp connection
 * - PUT /connections/:connectionId/settings - Save AI settings and custom instructions for a WhatsApp connection
 * - DELETE /connections/:connectionId/settings - Put a line back on the rules for all lines
 * - GET, PUT /connections/all/settings - The rules for all lines
 * - DELETE /connections/own-settings - Put every line back on the rules for all lines
 */

import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { badRequest, notFound } from "../lib/errors.js";
import { successData } from "../lib/response.js";
import { env } from "../lib/env.js";
import {
  fetchAvailableGeminiModels,
  GeminiClient,
} from "../services/ai-agent/gemini/gemini.client.js";
import { type GeminiModelDescriptor } from "../services/ai-agent/constants.js";
import {
  buildSystemPrompt,
  detectCustomerLanguage,
} from "../services/ai-agent/gemini/prompts.js";
import {
  genderFromName,
  statedGender,
} from "../services/ai-agent/conversation/customer-gender.js";
import {
  detectClientHonorific,
  spaced,
} from "../services/ai-agent/conversation/honorific-detector.js";
import { authMiddleware } from "../middleware/auth.js";
import { getRouteContext } from "../middleware/context.js";
import { requireContactVisibility } from "../middleware/resource-visibility.js";
import { requirePermission, tenantMiddleware } from "../middleware/tenant.js";
import { createAuditLog } from "../services/audit.service.js";
import { normalizeBdPhoneNumber } from "../services/ai-agent/conversation/slot-filler.js";
import { handoffService } from "../services/ai-agent/conversation/handoff.service.js";
import { merchantKnowledgeService } from "../services/ai-agent/merchant-knowledge.service.js";
import { PERMISSIONS } from "../services/permission.service.js";

export const aiAgentRoutes = new Hono();

const canChangeChat = requirePermission(PERMISSIONS.CAN_SEND_MESSAGES);

// All AI agent routes require authentication and tenant context
aiAgentRoutes.use("/*", authMiddleware);
aiAgentRoutes.use("/*", tenantMiddleware());

// Visibility checks for contact-specific operations
aiAgentRoutes.use("/contacts/:id/*", requireContactVisibility());
aiAgentRoutes.use("/contacts/:id", requireContactVisibility());

function maskApiKey(key: string | null | undefined): string {
  if (!key || key.trim().length === 0) return "";
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

const updateCompanyAiSettingsSchema = z.object({
  isMuted: z.boolean().optional(),
  geminiApiKey: z.string().max(255).optional().nullable(),
  primaryModel: z.string().max(100).optional(),
  fallbackModel: z.string().max(100).optional(),
});

const toggleMuteSchema = z.object({
  isMuted: z.boolean(),
});

const bkashNumberSchema = z.object({ bkashNumber: z.string().max(30) });

const testApiKeySchema = z.object({
  apiKey: z.string().min(10).max(255),
  model: z.string().max(100).optional(),
});

/**
 * GET /settings
 * Retrieve workspace AI settings (mute status, custom API key, models)
 */
aiAgentRoutes.get(
  "/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    const { companyId } = getRouteContext(c);
    const settings =
      await merchantKnowledgeService.getCompanyAiSettings(companyId);
    const systemHasKey = Boolean(
      env.GEMINI_API_KEY || process.env.GEMINI_API_KEY,
    );

    return successData(c, {
      companyId,
      isMuted: settings.isMuted,
      hasCustomApiKey: Boolean(settings.geminiApiKey?.trim()),
      geminiApiKeyMasked: maskApiKey(settings.geminiApiKey),
      systemHasApiKey: systemHasKey,
      primaryModel: settings.primaryModel,
      fallbackModel: settings.fallbackModel,
      updatedAt: settings.updatedAt?.toISOString() || null,
    });
  },
);

/**
 * PUT /settings
 * Save workspace AI settings (mute status, custom API key, models)
 */
aiAgentRoutes.put(
  "/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator("json", updateCompanyAiSettingsSchema),
  async (c) => {
    const { companyId, user } = getRouteContext(c);
    const body = c.req.valid("json");

    let apiKeyToSave: string | null | undefined = undefined;
    if (body.geminiApiKey !== undefined) {
      if (body.geminiApiKey === null || body.geminiApiKey.trim() === "") {
        apiKeyToSave = null;
      } else if (!body.geminiApiKey.includes("...")) {
        apiKeyToSave = body.geminiApiKey.trim();
      }
    }

    const saved = await merchantKnowledgeService.saveCompanyAiSettings(
      companyId,
      {
        isMuted: body.isMuted,
        geminiApiKey: apiKeyToSave,
        primaryModel: body.primaryModel,
        fallbackModel: body.fallbackModel,
      },
      user.id,
    );

    const systemHasKey = Boolean(
      env.GEMINI_API_KEY || process.env.GEMINI_API_KEY,
    );

    return successData(c, {
      companyId,
      isMuted: saved.isMuted,
      hasCustomApiKey: Boolean(saved.geminiApiKey?.trim()),
      geminiApiKeyMasked: maskApiKey(saved.geminiApiKey),
      systemHasApiKey: systemHasKey,
      primaryModel: saved.primaryModel,
      fallbackModel: saved.fallbackModel,
      updatedAt: saved.updatedAt?.toISOString() || null,
    });
  },
);

/**
 * GET and PUT /bkash-number
 * The bKash number the AI gives this workspace's customers
 */
aiAgentRoutes.get(
  "/bkash-number",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    const { companyId } = getRouteContext(c);
    return successData(c, {
      bkashNumber: await merchantKnowledgeService.getBkashNumber(companyId),
    });
  },
);

aiAgentRoutes.put(
  "/bkash-number",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator("json", bkashNumberSchema),
  async (c) => {
    const { companyId, user } = getRouteContext(c);
    // Empty removes the number; anything else must be a Bangladeshi mobile.
    const input = c.req.valid("json").bkashNumber.trim();
    const checked = input ? normalizeBdPhoneNumber(input) : null;
    if (checked && !checked.isValid) {
      return badRequest(
        c,
        "Enter an 11-digit bKash number, such as 01XXXXXXXXX.",
      );
    }
    const bkashNumber = checked?.normalizedPhone ?? null;
    const previous = await merchantKnowledgeService.getBkashNumber(companyId);
    await merchantKnowledgeService.saveBkashNumber(
      companyId,
      bkashNumber,
      user.id,
    );
    if (previous !== bkashNumber) {
      await createAuditLog({
        companyId,
        userId: user.id,
        action: "company.updated",
        entityType: "company",
        entityId: companyId,
        details: { setting: "bkashNumber", from: previous, to: bkashNumber },
      });
    }
    return successData(c, { bkashNumber });
  },
);

/**
 * POST /toggle-mute
 * Instantly mute or unmute AI autonomous responses for this workspace
 */
aiAgentRoutes.post(
  "/toggle-mute",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator("json", toggleMuteSchema),
  async (c) => {
    const { companyId, user } = getRouteContext(c);
    const { isMuted } = c.req.valid("json");

    const saved = await merchantKnowledgeService.saveCompanyAiSettings(
      companyId,
      { isMuted },
      user.id,
    );

    return successData(c, {
      success: true,
      isMuted: saved.isMuted,
    });
  },
);

/**
 * POST /test-api-key
 * Test and validate a Gemini API key against Google's API before saving
 */
aiAgentRoutes.post(
  "/test-api-key",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator("json", testApiKeySchema),
  async (c) => {
    const { apiKey, model } = c.req.valid("json");
    const trimmedKey = apiKey.trim();

    // 1. Validate key and discover real available models from Google's ModelService
    let models: GeminiModelDescriptor[];
    try {
      models = await fetchAvailableGeminiModels(trimmedKey, true);
    } catch (err: any) {
      return successData(c, {
        valid: false,
        error: `API key validation failed: ${err.message || "Could not query Gemini models"}`,
      });
    }

    if (!models || models.length === 0) {
      return successData(c, {
        valid: false,
        error:
          "No compatible Gemini text generation models are enabled for this API key/project.",
      });
    }

    // 2. Select target model from the verified live model list
    let targetModel = model?.trim();
    if (!targetModel || !models.some((m) => m.id === targetModel)) {
      const preferred =
        models.find((m) => m.id === "gemini-2.5-flash") ||
        models.find((m) => m.isRecommended) ||
        models[0];
      targetModel = preferred.id;
    }

    // 3. Select fallback model that actually exists in this key's available models
    const fallbackModel =
      models.find((m) => m.id !== targetModel)?.id || targetModel;

    try {
      const client = new GeminiClient({
        apiKey: trimmedKey,
        primaryModel: targetModel,
        fallbackModel,
      });

      const res = await client.generateChatResponse({
        messages: [
          { role: "user", content: "Reply with 'OK' if you can read this." },
        ],
        temperature: 0.1,
        maxOutputTokens: 20,
      });

      return successData(c, {
        valid: true,
        message: "Gemini API key is verified and operational!",
        modelUsed: res.modelUsed,
        models,
        latencyMs: res.latencyMs,
      });
    } catch (err: any) {
      return successData(c, {
        valid: false,
        error: err.message || "Failed to validate Gemini API key",
        models,
      });
    }
  },
);

/**
 * GET /models & POST /models
 * Fetch dynamically available Gemini generation models for this workspace or with a provided API key
 */
aiAgentRoutes.get(
  "/models",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    const { companyId } = getRouteContext(c);
    const settings =
      await merchantKnowledgeService.getCompanyAiSettings(companyId);
    const models = await fetchAvailableGeminiModels(
      settings.geminiApiKey || env.GEMINI_API_KEY || "",
    );
    return successData(c, { models });
  },
);

aiAgentRoutes.post(
  "/models",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator(
    "json",
    z.object({
      apiKey: z.string().optional(),
    }),
  ),
  async (c) => {
    const { apiKey } = c.req.valid("json");
    const companyId = getRouteContext(c).companyId;

    let keyToUse = apiKey?.trim();
    if (!keyToUse) {
      const settings =
        await merchantKnowledgeService.getCompanyAiSettings(companyId);
      keyToUse = settings.geminiApiKey || env.GEMINI_API_KEY || "";
    }

    const models = await fetchAvailableGeminiModels(keyToUse);
    return successData(c, { models });
  },
);

/**
 * Validation schema for updating per-connection AI instructions and settings
 */
const updateConnectionAiSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  personaName: z.string().min(1).max(100).optional(),
  personaTone: z.enum(["friendly", "formal", "enthusiastic"]).optional(),
  storeName: z.string().max(200).optional(),
  customInstructions: z.string().max(10000).optional(),
  insideDhakaFee: z.number().min(0).max(10000).optional(),
  subDhakaFee: z.number().min(0).max(10000).optional(),
  outsideDhakaFee: z.number().min(0).max(10000).optional(),
  outsideDhakaAdvanceRequired: z.boolean().optional(),
  outsideDhakaAdvanceAmount: z.number().min(0).max(10000).optional(),
  faqs: z
    .array(
      z.object({
        question: z.string().min(1).max(500),
        answer: z.string().min(1).max(2000),
      }),
    )
    .optional(),
});

/**
 * GET /connections/overview
 * List all WhatsApp numbers with their AI configuration status
 */
aiAgentRoutes.get(
  "/connections/overview",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    const { companyId } = getRouteContext(c);
    const overview =
      await merchantKnowledgeService.listAllConnectionSettings(companyId);
    return successData(c, overview);
  },
);

/**
 * The rules for all lines. A line follows them until it gets its own.
 * Registered before the routes of one line, which would take "all" for an id.
 */
aiAgentRoutes.get(
  "/connections/all/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) =>
    successData(
      c,
      await merchantKnowledgeService.getSharedSettings(
        getRouteContext(c).companyId,
      ),
    ),
);

aiAgentRoutes.put(
  "/connections/all/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator("json", updateConnectionAiSettingsSchema),
  async (c) =>
    successData(
      c,
      await merchantKnowledgeService.saveSharedSettings(
        getRouteContext(c).companyId,
        c.req.valid("json"),
      ),
    ),
);

/** Drops every line's own rules, so that all of them follow the shared ones. */
aiAgentRoutes.delete(
  "/connections/own-settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    await merchantKnowledgeService.dropOwnSettings(
      getRouteContext(c).companyId,
    );
    return successData(c, { success: true });
  },
);

/** Drops one line's own rules. */
aiAgentRoutes.delete(
  "/connections/:connectionId/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    const { tenantDb, companyId } = getRouteContext(c);
    const connectionId = c.req.param("connectionId");
    if (!connectionId || !(await findAiTarget(tenantDb, connectionId))) {
      return notFound(c, "Line");
    }
    await merchantKnowledgeService.dropOwnSettings(companyId, connectionId);
    return successData(c, { success: true });
  },
);

/**
 * What per-connection AI settings can belong to: a linked WhatsApp number or
 * a channel account such as a Messenger Page. The AI already looks settings
 * up by the account a message arrived on, so a Page's instructions apply to
 * its conversations exactly as a number's do.
 */
async function findAiTarget(
  tenantDb: ReturnType<typeof getRouteContext>["tenantDb"],
  id: string,
): Promise<{
  name: string | null;
  phone_number: string | null;
  jid: string | null;
  status: string;
} | null> {
  const connection = await tenantDb
    .selectFrom("whatsapp_connections")
    .select(["name", "phone_number", "jid", "status"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (connection) return connection;
  const account = await tenantDb
    .selectFrom("channel_accounts")
    .select(["display_name", "status"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .where("legacy_whatsapp_connection_id", "is", null)
    .executeTakeFirst();
  return account
    ? {
        name: account.display_name,
        phone_number: null,
        jid: null,
        status: account.status,
      }
    : null;
}

/**
 * GET /connections/:connectionId/settings
 * Retrieve AI instructions and settings for a specific WhatsApp connection
 */
aiAgentRoutes.get(
  "/connections/:connectionId/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  async (c) => {
    const { tenantDb, companyId } = getRouteContext(c);
    const connectionId = c.req.param("connectionId");
    if (!connectionId) {
      return notFound(c, "WhatsApp connection");
    }

    // A WhatsApp number or another channel account (a Messenger Page)
    const connection = await findAiTarget(tenantDb, connectionId);

    if (!connection) {
      return notFound(c, "WhatsApp connection");
    }

    const settings = await merchantKnowledgeService.getConnectionSettings(
      companyId,
      connectionId,
    );

    return successData(c, {
      ...settings,
      connectionName: connection.name,
      phoneNumber: connection.phone_number,
      jid: connection.jid,
      status: connection.status,
    });
  },
);

/**
 * PUT /connections/:connectionId/settings
 * Save AI instructions and settings for a specific WhatsApp connection
 */
aiAgentRoutes.put(
  "/connections/:connectionId/settings",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator("json", updateConnectionAiSettingsSchema),
  async (c) => {
    const { tenantDb, companyId } = getRouteContext(c);
    const connectionId = c.req.param("connectionId");
    if (!connectionId) {
      return notFound(c, "WhatsApp connection");
    }
    const body = c.req.valid("json");

    // A WhatsApp number or another channel account (a Messenger Page)
    const connection = await findAiTarget(tenantDb, connectionId);

    if (!connection) {
      return notFound(c, "WhatsApp connection");
    }

    const saved = await merchantKnowledgeService.saveConnectionSettings(
      companyId,
      connectionId,
      body,
    );

    return successData(c, {
      ...saved,
      connectionName: connection.name,
      phoneNumber: connection.phone_number,
      jid: connection.jid,
      status: connection.status,
    });
  },
);

/**
 * POST /connections/:connectionId/test-simulate
 * Simulate a customer message and get AI response using this connection's instructions
 */
aiAgentRoutes.post(
  "/connections/:connectionId/test-simulate",
  requirePermission(PERMISSIONS.CAN_MANAGE_CONNECTIONS),
  zValidator(
    "json",
    z.object({
      message: z.string().min(1).max(1000),
      clientName: z.string().optional(),
      history: z
        .array(
          z.object({
            role: z.enum(["user", "model"]),
            content: z.string(),
          }),
        )
        .optional(),
    }),
  ),
  async (c) => {
    const { companyId } = getRouteContext(c);
    const connectionId = c.req.param("connectionId");
    if (!connectionId) {
      return notFound(c, "WhatsApp connection");
    }
    const { message, clientName, history } = c.req.valid("json");

    const promptContext = await merchantKnowledgeService.buildPromptContext(
      companyId,
      connectionId,
    );
    const detectedLang = detectCustomerLanguage(message);

    const companySettings =
      await merchantKnowledgeService.getCompanyAiSettings(companyId);
    const apiKey =
      companySettings.geminiApiKey ||
      env.GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY;
    const honorificProfile = detectClientHonorific(
      clientName,
      statedGender(message) ?? "neutral",
      promptContext.personaTone,
    );
    if (!apiKey) {
      const sampleReply =
        detectedLang === "bangla"
          ? `জি${spaced(honorificProfile.salutationBangla)}, ${promptContext.storeName}-এ আপনাকে স্বাগতম! কীভাবে সাহায্য করতে পারি বলুন?`
          : detectedLang === "english"
            ? `Hello${spaced(honorificProfile.salutationEnglish)}! Welcome to ${promptContext.storeName}. How can I assist you today?`
            : `Ji${spaced(honorificProfile.salutationBanglish)}, ${promptContext.storeName}-e apnake shagotom. Apnake kivabe sahajjo korte pari bolun?`;

      return successData(c, {
        replyText: sampleReply,
        detectedLang,
        personaName: promptContext.personaName,
        storeName: promptContext.storeName,
        simulated: true,
      });
    }

    try {
      const geminiClient = new GeminiClient({
        apiKey,
        primaryModel:
          companySettings.primaryModel ||
          env.GEMINI_PRIMARY_MODEL ||
          process.env.GEMINI_PRIMARY_MODEL,
        fallbackModel:
          companySettings.fallbackModel ||
          env.GEMINI_FALLBACK_MODEL ||
          process.env.GEMINI_FALLBACK_MODEL,
      });

      const gender =
        statedGender(message) ??
        (clientName
          ? await genderFromName(geminiClient, clientName)
          : "neutral");
      const profile = detectClientHonorific(
        clientName,
        gender,
        promptContext.personaTone,
      );
      promptContext.customerName = profile.detectedFirstName || clientName;
      promptContext.customerHonorificProfile = profile;
      const systemInstruction = buildSystemPrompt(promptContext);

      const messages = [
        ...(history || []).map((h) => ({
          role: h.role,
          content: h.content,
        })),
        { role: "user" as const, content: message },
      ];

      const res = await geminiClient.generateChatResponse({
        messages,
        systemInstruction,
        temperature: 0.6,
      });

      return successData(c, {
        replyText: res.text,
        detectedLang,
        personaName: promptContext.personaName,
        storeName: promptContext.storeName,
        modelUsed: res.modelUsed,
        latencyMs: res.latencyMs,
        simulated: false,
      });
    } catch (err: any) {
      return successData(c, {
        replyText: `[Simulator Fallback - API error: ${err.message}] Ji bhaiya, ami ${promptContext.personaName}! Apnar proshner uttor amader policy onushare deya hocche.`,
        detectedLang,
        personaName: promptContext.personaName,
        storeName: promptContext.storeName,
        simulated: true,
      });
    }
  },
);

/**
 * POST /contacts/:id/pause
 * Pause AI autonomous replies for a contact
 */
aiAgentRoutes.post("/contacts/:id/pause", canChangeChat, async (c) => {
  const { tenantDb, companyId, user } = getRouteContext(c);
  const contactId = c.req.param("id")!;

  // Verify contact exists
  const contact = await tenantDb
    .selectFrom("contacts")
    .select(["id"])
    .where("id", "=", contactId)
    .executeTakeFirst();

  if (!contact) {
    return notFound(c, "Contact");
  }

  let reason = "manual_pause";
  try {
    const body = await c.req.json();
    if (body?.reason) {
      reason = String(body.reason);
    }
  } catch {
    // Empty body is allowed
  }

  const result = await handoffService.pauseAi(
    companyId,
    contactId,
    reason,
    user.id,
    tenantDb,
  );

  return successData(c, {
    success: true,
    isPaused: result.isPaused,
    tags: result.tags,
    reason,
  });
});

/**
 * POST /contacts/:id/resume
 * Resume AI autonomous replies for a contact
 */
aiAgentRoutes.post("/contacts/:id/resume", canChangeChat, async (c) => {
  const { tenantDb, companyId, user } = getRouteContext(c);
  const contactId = c.req.param("id")!;

  // Verify contact exists
  const contact = await tenantDb
    .selectFrom("contacts")
    .select(["id"])
    .where("id", "=", contactId)
    .executeTakeFirst();

  if (!contact) {
    return notFound(c, "Contact");
  }

  const result = await handoffService.resumeAi(
    companyId,
    contactId,
    user.id,
    tenantDb,
  );

  return successData(c, {
    success: true,
    isPaused: result.isPaused,
    tags: result.tags,
  });
});

/**
 * GET /contacts/:id/status
 * Get current AI status, tags, and suppression reason for a contact
 */
aiAgentRoutes.get("/contacts/:id/status", async (c) => {
  const { tenantDb, companyId } = getRouteContext(c);
  const contactId = c.req.param("id");

  // Verify contact exists
  const contact = await tenantDb
    .selectFrom("contacts")
    .select(["id"])
    .where("id", "=", contactId)
    .executeTakeFirst();

  if (!contact) {
    return notFound(c, "Contact");
  }

  const status = await handoffService.getAiStatus(
    companyId,
    contactId,
    tenantDb,
  );

  return successData(c, status);
});
