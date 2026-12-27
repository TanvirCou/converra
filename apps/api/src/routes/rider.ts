import { db } from "@converra/database";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { createLogger, formatError } from "../lib/logger.js";
import { rateLimitConfig, rateLimitStore } from "../lib/rate-limit-store.js";
import { createConditionalRateLimiter } from "../middleware/rate-limit.js";
import { getEntitlements } from "../services/billing/entitlements.service.js";
import { getSalesDb, SalesError } from "../services/sales/context.js";
import {
  findRiderBySecret,
  getRiderDay,
  updateDelivery,
} from "../services/sales/riders.service.js";

const logger = createLogger("RiderRoutes");

/**
 * A rider's own page. The secret in their link is all they have: it opens the
 * deliveries given to them and nothing else. It comes in a header, so it stays
 * out of addresses and logs.
 */
export const riderRoutes = new Hono();

riderRoutes.use(
  "*",
  createConditionalRateLimiter(
    {
      store: rateLimitStore,
      tier: { requests: 120, windowSeconds: 60 },
      keyStrategy: "ip",
      keyPrefix: "rider",
    },
    rateLimitConfig.enabled,
  ),
  bodyLimit({ maxSize: 16 * 1024 }),
);

const id = z.string().uuid();
const step = z.discriminatedUnion("step", [
  z.object({ step: z.literal("start") }),
  z.object({
    step: z.literal("deliver"),
    cashBdt: z.number().min(0).max(999_999_999),
  }),
  z.object({
    step: z.literal("fail"),
    reason: z.string().trim().min(1, "Say why.").max(500),
  }),
]);

async function openPage(c: Context, writes: boolean) {
  const closed = new SalesError(
    "This link no longer works. Ask the shop for a new one.",
    401,
  );
  const companyId = c.req.param("companyId") ?? "";
  const secret = (c.req.header("authorization") ?? "").replace(
    /^Bearer\s+/i,
    "",
  );
  if (!id.safeParse(companyId).success || !secret) throw closed;
  const company = await db
    .selectFrom("companies")
    .select(["name", "status"])
    .where("id", "=", companyId)
    .executeTakeFirst();
  if (!company || company.status !== "active") throw closed;
  const scope = { companyId, db: getSalesDb(companyId) };
  const rider = await findRiderBySecret(scope, secret);
  if (!rider) throw closed;
  const entitlements = await getEntitlements(companyId);
  if (
    entitlements.state === "suspended" ||
    !entitlements.features.includes("sales") ||
    (writes && !entitlements.canWrite)
  ) {
    // The reason is between the shop and us.
    throw new SalesError("The shop cannot use this page now. Call them.", 403);
  }
  return { scope, rider, shopName: company.name };
}

const answer =
  (run: (c: Context) => Promise<unknown>) =>
  async (c: Context): Promise<Response> => {
    c.header("Cache-Control", "no-store");
    try {
      return c.json(await run(c));
    } catch (error) {
      if (error instanceof AppError) {
        return c.json(
          { error: error.message },
          error.statusCode as ContentfulStatusCode,
        );
      }
      logger.error({ err: formatError(error) }, "Rider page failed");
      return c.json({ error: "Something went wrong. Please try again." }, 500);
    }
  };

riderRoutes.get(
  "/:companyId",
  answer(async (c) => {
    const { scope, rider, shopName } = await openPage(c, false);
    return getRiderDay(scope, rider.id, shopName);
  }),
);

riderRoutes.post(
  "/:companyId/orders/:orderId",
  answer(async (c) => {
    const { scope, rider } = await openPage(c, true);
    const orderId = id.safeParse(c.req.param("orderId"));
    const input = step.safeParse(await c.req.json().catch(() => null));
    if (!orderId.success) throw new SalesError("Order not found.", 404);
    if (!input.success) {
      throw new SalesError(input.error.issues[0].message);
    }
    return updateDelivery(scope, orderId.data, input.data, rider.id);
  }),
);
