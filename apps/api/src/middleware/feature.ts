import type { Context, Next } from "hono";
import {
  assertFeature,
  type PlanFeature,
} from "../services/billing/entitlements.service.js";

/** Require a plan feature. Use after tenantMiddleware. */
export function requireFeature(feature: PlanFeature) {
  return async (c: Context, next: Next) => {
    await assertFeature(c.get("companyId"), feature);
    await next();
  };
}
