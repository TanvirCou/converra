import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getEntitlements } from "../services/billing/entitlements.service.js";
import { getSalesDb } from "../services/sales/context.js";
import {
  findWebhookCompany,
  handleSteadfastWebhook,
  isWebhookAuthorized,
  recordEvent,
} from "../services/sales/courier.service.js";

/**
 * Public courier webhooks. The unguessable key in the address names the
 * workspace; an optional secret adds a second check.
 */
export const salesWebhookRoutes = new Hono();

const limit = bodyLimit({
  maxSize: 64 * 1024,
  onError: (c) => c.json({ error: "Payload too large" }, 413),
});

salesWebhookRoutes.get("/steadfast/:key", async (c) =>
  (await findWebhookCompany(c.req.param("key")))
    ? c.json({ status: "ok", service: "Steadfast webhook" })
    : c.json({ error: "Not Found" }, 404),
);

salesWebhookRoutes.post("/steadfast/:key", limit, async (c) => {
  const companyId = await findWebhookCompany(c.req.param("key"));
  if (!companyId) return c.json({ error: "Not Found" }, 404);
  const entitlements = await getEntitlements(companyId);
  if (
    entitlements.state === "suspended" ||
    !entitlements.features.includes("courier")
  ) {
    return c.json({ error: "Courier integration is not available" }, 403);
  }

  const payload = await c.req.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }
  const ctx = { companyId, entitlements, db: getSalesDb(companyId) };
  const bearer = (c.req.header("authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  const provided = bearer || c.req.header("x-webhook-secret") || "";
  if (!(await isWebhookAuthorized(ctx, provided))) {
    await recordEvent(ctx.db, {
      provider: "steadfast",
      eventType: "unauthorized_attempt",
      payload: {},
      status: "failed",
      error:
        "The auth token is missing or does not match the one in Sales settings.",
    });
    return c.json({ error: "Unauthorized" }, 401);
  }
  const result = await handleSteadfastWebhook(ctx, payload);
  return c.json({ status: "success", ...result });
});
