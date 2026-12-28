/**
 * Settings for the workspace's Meta (Facebook) app, used to connect Messenger
 * Pages and Instagram accounts. Owners and admins only. Secrets are stored encrypted and the app
 * secret is never sent back, only its last four characters.
 */

import { isAdminRole } from "@converra/shared";
import type { TenantDatabase } from "@converra/database";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { env } from "../lib/env.js";
import { forbidden } from "../lib/errors.js";
import { successData } from "../lib/response.js";
import { zValidator } from "../lib/validator.js";
import { authMiddleware } from "../middleware/auth.js";
import { getRouteContext } from "../middleware/context.js";
import { tenantMiddleware } from "../middleware/tenant.js";
import { createAuditLog, getClientIp } from "../services/audit.service.js";
import {
  ChannelCredentialKeyError,
  canStoreChannelCredentials,
} from "../services/channel-credential.service.js";
import {
  getChannelSpineWorkspaceAuthority,
  isChannelProviderEnabled,
} from "../services/channel-spine-authority.service.js";
import { isChannelSpineTenantReady } from "../services/channel-spine-readiness.service.js";
import {
  checkMetaAppCredentials,
  deleteMetaAppSettings,
  getMetaAppSettings,
  META_APP_ID_PATTERN,
  META_APP_SECRET_PATTERN,
  type MetaAppSettingsView,
  MetaAppValidationError,
  readMetaAppCredential,
  saveMetaAppSettings,
} from "../services/meta-app.service.js";
import {
  ensureInstagramWebhook,
  INSTAGRAM_WEBHOOK_FIELDS,
  MESSENGER_WEBHOOK_FIELDS,
} from "../services/meta-graph.js";
import {
  buildMetaLoginUrl,
  connectPages,
  exchangeCodeForPages,
  META_PROVIDER,
  MetaConnectError,
  metaOAuthRedirectUri,
  oauthStateChannel,
  openPagesTicket,
  verifyOAuthState,
} from "../services/meta-pages.service.js";
import { channelIngressBaseUrl } from "./channel-accounts.js";

const NO_KEYRING_ERROR =
  "This server has no channel credential encryption key configured, so it cannot store the app secret safely.";

const saveSchema = z.object({
  appId: z.string().trim().regex(META_APP_ID_PATTERN, "App ID must be digits"),
  appSecret: z
    .string()
    .trim()
    .regex(META_APP_SECRET_PATTERN, "App secret looks invalid")
    .optional(),
});

const checkSchema = z.object({
  appId: z.string().trim().regex(META_APP_ID_PATTERN).optional(),
  appSecret: z.string().trim().regex(META_APP_SECRET_PATTERN).optional(),
});

/**
 * Everything the Meta dashboard asks for that Converra can fill in itself, built
 * from this server's own addresses so it reads right in every environment
 * (a tunnel locally, the app domain in production).
 */
function setupValues() {
  const apiBase = channelIngressBaseUrl().replace(/\/$/, "");
  let appDomain = "";
  try {
    appDomain = new URL(env.APP_URL).hostname;
  } catch {
    appDomain = "";
  }
  return {
    appDomain,
    // Meta's App Domains only take effect with a Website platform whose Site
    // URL is on that domain.
    siteUrl: `${env.APP_URL.replace(/\/$/, "")}/`,
    privacyPolicyUrl: `${apiBase}/api/legal/privacy`,
    dataDeletionUrl: `${apiBase}/api/legal/data-deletion`,
    oauthRedirectUrl: metaOAuthRedirectUri(),
    webhookFields: [...MESSENGER_WEBHOOK_FIELDS],
    instagramWebhookFields: [...INSTAGRAM_WEBHOOK_FIELDS],
  };
}

function webhookUrl(settings: MetaAppSettingsView): string {
  return `${channelIngressBaseUrl()}/api/channel-ingress/meta_cloud/${settings.webhookKey}`;
}

function present(settings: MetaAppSettingsView | null) {
  if (!settings) return { configured: false as const };
  return {
    configured: true as const,
    appId: settings.appId,
    appSecretHint: settings.appSecretHint,
    verifyToken: settings.verifyToken,
    webhookUrl: webhookUrl(settings),
    updatedAt: settings.updatedAt.toISOString(),
    oauthRedirectUrl: metaOAuthRedirectUri(),
  };
}

/**
 * Why Pages cannot be connected in this workspace right now, or null when
 * they can. Mirrors the Telegram gate: the workspace must write through the
 * channel spine with `meta_cloud` enabled, and its tables must be ready.
 */
async function pagesUnavailableReason(
  companyId: string,
  tenantDb: Kysely<TenantDatabase>,
): Promise<string | null> {
  const authority = await getChannelSpineWorkspaceAuthority(companyId);
  if (authority.writeAuthority !== "neutral") {
    return "Messenger and Instagram are not available for this workspace yet";
  }
  if (!isChannelProviderEnabled(authority, META_PROVIDER)) {
    return "Messenger and Instagram are not enabled for this workspace";
  }
  if (!(await isChannelSpineTenantReady(tenantDb, companyId))) {
    return "Channel storage indexes are not ready";
  }
  return null;
}

/**
 * Set up the app's Instagram webhook. The accounts are already connected, so
 * a failure is explained rather than undoing them: the same fields can be
 * entered by hand in the Meta dashboard.
 */
async function instagramWebhookProblem(
  companyId: string,
  settings: MetaAppSettingsView,
): Promise<string | null> {
  const byHand =
    "Set it by hand: in the Meta app open Webhooks, choose Instagram, and paste the Callback URL and Verify token from the Instagram setup guide.";
  try {
    const appSecret = await readMetaAppCredential(companyId, "app_secret");
    if (!appSecret) return `The app secret could not be read. ${byHand}`;
    const outcome = await ensureInstagramWebhook({
      appId: settings.appId,
      appSecret,
      callbackUrl: webhookUrl(settings),
      verifyToken: settings.verifyToken,
    });
    return outcome === "ready"
      ? null
      : `The Meta app's Instagram webhook points to another address, so messages will not arrive here. ${byHand}`;
  } catch (error) {
    return `Meta did not accept the Instagram webhook (${error instanceof Error ? error.message : String(error)}). ${byHand}`;
  }
}

const exchangeSchema = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().min(1).max(1024),
});

const connectSchema = z.object({
  ticket: z.string().min(1).max(200_000),
  pageIds: z
    .array(z.string().regex(/^[0-9]{1,32}$/))
    .min(1)
    .max(50),
});

export const metaAppRoutes = new Hono();
metaAppRoutes.use("/*", authMiddleware);
metaAppRoutes.use("/*", tenantMiddleware());

metaAppRoutes.get("/", async (c) => {
  const { companyId, role } = getRouteContext(c);
  if (!isAdminRole(role)) return forbidden(c);
  if (!canStoreChannelCredentials()) {
    return successData(c, {
      configured: false as const,
      canStoreCredentials: false,
      setup: setupValues(),
    });
  }
  try {
    const settings = await getMetaAppSettings(companyId);
    const { tenantDb } = getRouteContext(c);
    return successData(c, {
      ...present(settings),
      canStoreCredentials: true,
      pagesUnavailableReason: await pagesUnavailableReason(companyId, tenantDb),
      setup: setupValues(),
    });
  } catch (error) {
    if (error instanceof ChannelCredentialKeyError) {
      return c.json({ error: NO_KEYRING_ERROR }, 503);
    }
    throw error;
  }
});

metaAppRoutes.put("/", zValidator("json", saveSchema), async (c) => {
  const { companyId, role, user } = getRouteContext(c);
  if (!isAdminRole(role)) return forbidden(c);
  if (!canStoreChannelCredentials()) {
    return c.json({ error: NO_KEYRING_ERROR }, 503);
  }
  const body = c.req.valid("json");
  try {
    const saved = await saveMetaAppSettings(companyId, user.id, body);
    await createAuditLog({
      companyId,
      userId: user.id,
      action: "meta_app.saved",
      entityType: "meta_app",
      entityId: companyId,
      // Never the secret itself; only whether it changed.
      details: {
        appId: saved.appId,
        appSecretChanged: Boolean(body.appSecret),
      },
      ipAddress: getClientIp(c),
    });
    return successData(c, {
      ...present(saved),
      canStoreCredentials: true,
      pagesUnavailableReason: await pagesUnavailableReason(
        companyId,
        getRouteContext(c).tenantDb,
      ),
      setup: setupValues(),
    });
  } catch (error) {
    if (error instanceof MetaAppValidationError) {
      return c.json({ error: error.message }, 400);
    }
    throw error;
  }
});

metaAppRoutes.post("/check", zValidator("json", checkSchema), async (c) => {
  const { companyId, role } = getRouteContext(c);
  if (!isAdminRole(role)) return forbidden(c);
  const body = c.req.valid("json");
  let appId = body.appId;
  let appSecret = body.appSecret;
  if (!appId || !appSecret) {
    if (!canStoreChannelCredentials()) {
      return c.json({ error: NO_KEYRING_ERROR }, 503);
    }
    const stored = await getMetaAppSettings(companyId);
    appId ??= stored?.appId;
    appSecret ??=
      (await readMetaAppCredential(companyId, "app_secret")) ?? undefined;
  }
  if (!appId || !appSecret) {
    return c.json({ error: "Enter the App ID and App secret first" }, 400);
  }
  return successData(c, await checkMetaAppCredentials(appId, appSecret));
});

metaAppRoutes.delete("/", async (c) => {
  const { companyId, role, user, tenantDb } = getRouteContext(c);
  if (!isAdminRole(role)) return forbidden(c);
  // Removing the app would strand connected Pages: their webhooks would point
  // at a URL that no longer exists and their replies could not be signed.
  const activePages = await tenantDb
    .selectFrom("channel_accounts")
    .select("id")
    .where("provider", "=", META_PROVIDER)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (activePages) {
    return c.json(
      {
        error:
          "Remove the connected Facebook Pages and Instagram accounts first, then remove the app.",
      },
      409,
    );
  }
  const deleted = await deleteMetaAppSettings(companyId);
  if (deleted) {
    await createAuditLog({
      companyId,
      userId: user.id,
      action: "meta_app.deleted",
      entityType: "meta_app",
      entityId: companyId,
      ipAddress: getClientIp(c),
    });
  }
  return successData(c, { configured: false as const, deleted });
});

/** Step 1: the Facebook login link, with a signed state. */
metaAppRoutes.post("/pages/login-url", async (c) => {
  const { companyId, role, user, tenantDb } = getRouteContext(c);
  if (!isAdminRole(role)) return forbidden(c);
  const channel =
    c.req.query("channel") === "instagram" ? "instagram" : "messenger";
  if (!canStoreChannelCredentials()) {
    return c.json({ error: NO_KEYRING_ERROR }, 503);
  }
  const reason = await pagesUnavailableReason(companyId, tenantDb);
  if (reason) return c.json({ error: reason }, 409);
  const settings = await getMetaAppSettings(companyId);
  if (!settings) {
    return c.json({ error: "Save the Meta app's ID and secret first" }, 409);
  }
  return successData(c, {
    url: buildMetaLoginUrl(
      settings.appId,
      { companyId, userId: user.id },
      channel,
    ),
  });
});

/** Step 2: Facebook's code for the user's Pages, sealed in a ticket. */
metaAppRoutes.post(
  "/pages/exchange",
  zValidator("json", exchangeSchema),
  async (c) => {
    const { companyId, role, user, tenantDb } = getRouteContext(c);
    if (!isAdminRole(role)) return forbidden(c);
    const body = c.req.valid("json");
    if (!verifyOAuthState(body.state, { companyId, userId: user.id })) {
      return c.json(
        {
          error:
            "This Facebook login link has expired or is not yours. Start again.",
        },
        400,
      );
    }
    const settings = await getMetaAppSettings(companyId);
    const appSecret = await readMetaAppCredential(companyId, "app_secret");
    if (!settings || !appSecret) {
      return c.json({ error: "Save the Meta app's ID and secret first" }, 409);
    }
    try {
      return successData(
        c,
        await exchangeCodeForPages({
          claims: { companyId, userId: user.id },
          app: { appId: settings.appId, appSecret },
          code: body.code,
          tenantDb,
          channel: oauthStateChannel(body.state),
        }),
      );
    } catch (error) {
      if (error instanceof MetaConnectError) {
        return c.json({ error: error.message }, error.status);
      }
      throw error;
    }
  },
);

/** Step 3: connect the Pages the user picked. */
metaAppRoutes.post(
  "/pages/connect",
  zValidator("json", connectSchema),
  async (c) => {
    const { companyId, role, user, tenantDb } = getRouteContext(c);
    if (!isAdminRole(role)) return forbidden(c);
    const reason = await pagesUnavailableReason(companyId, tenantDb);
    if (reason) return c.json({ error: reason }, 409);
    const settings = await getMetaAppSettings(companyId);
    if (!settings) {
      return c.json({ error: "Save the Meta app's ID and secret first" }, 409);
    }
    const body = c.req.valid("json");
    try {
      const available = openPagesTicket(body.ticket, {
        companyId,
        userId: user.id,
      });
      const wanted = new Set(body.pageIds);
      const pages = available.filter((page) => wanted.has(page.id));
      if (pages.length !== wanted.size) {
        return c.json(
          {
            error:
              "Some of the chosen Pages were not shared in the Facebook login",
          },
          400,
        );
      }
      const results = await connectPages({
        companyId,
        userId: user.id,
        appId: settings.appId,
        pages,
        tenantDb,
      });
      await createAuditLog({
        companyId,
        userId: user.id,
        action: "meta_pages.connected",
        entityType: "channel_account",
        entityId: companyId,
        details: {
          pages: results.map(({ pageId, name, status }) => ({
            pageId,
            name,
            status,
          })),
        },
        ipAddress: getClientIp(c),
      });
      const webhookWarning = pages.some((page) => page.instagram)
        ? await instagramWebhookProblem(companyId, settings)
        : null;
      return successData(c, { results, webhookWarning });
    } catch (error) {
      if (error instanceof MetaConnectError) {
        return c.json({ error: error.message }, error.status);
      }
      throw error;
    }
  },
);
