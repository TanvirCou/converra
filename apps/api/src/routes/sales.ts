import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { AppError, ForbiddenError } from "../lib/errors.js";
import { createLogger, formatError } from "../lib/logger.js";
import { rateLimitConfig, rateLimitStore } from "../lib/rate-limit-store.js";
import { authMiddleware } from "../middleware/auth.js";
import { getRouteContext } from "../middleware/context.js";
import { createConditionalRateLimiter } from "../middleware/rate-limit.js";
import { hasContactVisibility } from "../middleware/resource-visibility.js";
import { tenantMiddleware } from "../middleware/tenant.js";
import { createAuditLog, getClientIp } from "../services/audit.service.js";
import { confirmPassword } from "../services/auth.service.js";
import {
  assertCanWrite,
  assertFeature,
  getEntitlements,
} from "../services/billing/entitlements.service.js";
import { salesActions } from "../services/sales/actions.js";
import { getSalesDb, SalesError } from "../services/sales/context.js";

const logger = createLogger("SalesRoutes");

export const salesRoutes = new Hono();

const findAction = (name = "") =>
  Object.hasOwn(salesActions, name) ? salesActions[name] : undefined;

const passwordLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: rateLimitConfig.tiers.auth.login,
    keyStrategy: "user",
    keyPrefix: "sales-password",
    skip: (c) => !findAction(c.req.param("name"))?.confirmsPassword,
  },
  rateLimitConfig.enabled,
);

/** Arrays cannot carry undefined over JSON, so a missing argument is null. */
function toArguments(body: unknown, length: number): unknown[] {
  const args = (body as { args?: unknown })?.args;
  const given = Array.isArray(args) ? args.slice(0, length) : [];
  return Array.from({ length }, (_, i) => given[i] ?? undefined);
}

/**
 * One endpoint for every sales screen, addressed by action name. Reads are
 * POSTs too, so the subscription is checked here from the action itself.
 */
salesRoutes.post(
  "/actions/:name",
  authMiddleware,
  tenantMiddleware({ skipSubscriptionCheck: true }),
  passwordLimiter,
  async (c) => {
    const name = c.req.param("name");
    const action = findAction(name);
    if (!action) {
      return c.json({ success: false, error: "Unknown sales action." }, 404);
    }
    const { user, companyId, permissions, role } = getRouteContext(c);
    try {
      if (![action.permission].flat().some((key) => permissions[key])) {
        throw new ForbiddenError("You do not have permission to do this.");
      }
      const entitlements = await getEntitlements(companyId);
      if (action.write || entitlements.state === "suspended") {
        assertCanWrite(entitlements);
      }
      await assertFeature(companyId, action.feature, entitlements);

      const parsed = action.args.safeParse(
        toArguments(
          await c.req.json().catch(() => null),
          action.args.items.length,
        ),
      );
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        const field = issue.path.slice(1).join(".");
        throw new SalesError(
          field ? `${issue.message} (${field})` : issue.message,
        );
      }
      if (action.confirmsPassword) {
        const input = parsed.data.at(-1) as { password: string };
        if (!(await confirmPassword(user.id, input.password))) {
          throw new SalesError("That password is not correct.", 403);
        }
      }

      const result = await action.run(
        {
          companyId,
          userId: user.id,
          role,
          permissions,
          entitlements,
          db: getSalesDb(companyId),
          canSeeContact: (contactId) => hasContactVisibility(c, contactId),
        },
        ...(parsed.data as unknown as never[]),
      );
      if (action.write) {
        const [target] = parsed.data as unknown[];
        await createAuditLog({
          companyId,
          userId: user.id,
          action: `sales.${name}`,
          entityType: "sales",
          entityId: typeof target === "string" ? target : undefined,
          // Input may hold keys or customer data, so only sizes are recorded.
          details: Array.isArray(target) ? { count: target.length } : undefined,
          ipAddress: getClientIp(c),
        });
      }
      return c.json(result ?? null);
    } catch (error) {
      if (error instanceof AppError) {
        const extra = error instanceof SalesError ? error.extra : {};
        return c.json(
          { ...extra, success: false, error: error.message },
          error.statusCode as ContentfulStatusCode,
        );
      }
      if ((error as { code?: string }).code === "23505") {
        return c.json(
          { success: false, error: "That order ID is already in use." },
          409,
        );
      }
      if ((error as { code?: string }).code === "23503") {
        return c.json(
          {
            success: false,
            error: "A record this refers to no longer exists. Reload the page.",
          },
          409,
        );
      }
      logger.error(
        { companyId, action: name, err: formatError(error) },
        "Sales action failed",
      );
      return c.json(
        { success: false, error: "Something went wrong. Please try again." },
        500,
      );
    }
  },
);
