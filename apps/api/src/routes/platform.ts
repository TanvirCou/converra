import { type Context, Hono, type Next } from "hono";
import { z } from "zod";
import { NotFoundError } from "../lib/errors.js";
import { successData } from "../lib/response.js";
import { zValidator } from "../lib/validator.js";
import { authMiddleware } from "../middleware/auth.js";
import { rateLimitConfig, rateLimitStore } from "../lib/rate-limit-store.js";
import { createConditionalRateLimiter } from "../middleware/rate-limit.js";
import {
  enterTwoFactorCode,
  getTwoFactorState,
  requireAdminTwoFactor,
  startTwoFactor,
} from "../services/billing/admin-two-factor.service.js";
import * as billing from "../services/billing/billing.service.js";
import * as checkouts from "../services/billing/checkout.service.js";
import * as contact from "../services/billing/contact.service.js";
import { PLAN_FEATURES } from "../services/billing/entitlements.service.js";
import * as settings from "../services/billing/settings.service.js";
import { changeUser, listUsers } from "../services/billing/users.service.js";

/** The console of whoever runs this service, across all workspaces. */
async function requirePlatformAdmin(c: Context, next: Next) {
  // 404, so an ordinary account cannot tell the console exists.
  if (!(await billing.isPlatformAdmin(c.get("user").id))) {
    throw new NotFoundError("Page");
  }
  await next();
}

const codeLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: { requests: 10, windowSeconds: 900 },
    keyStrategy: "user",
    keyPrefix: "admin-two-factor",
  },
  rateLimitConfig.enabled,
);

const uuidParam = zValidator("param", z.object({ id: z.string().uuid() }));
const limit = z.number().int().min(1).max(1_000_000);
const price = z.number().int().min(1).max(100_000_000);
const PAGE_SIZE = 25;
const page = z.coerce.number().int().min(1).max(100_000).default(1);
const search = z.string().max(200).optional();
const note = z.string().trim().max(500);

const planSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300),
  priceMonthlyBdt: price,
  priceYearlyBdt: price,
  limits: z.object({
    members: limit.nullable(),
    connections: z.number().int().min(0).max(1000),
    businesses: limit.nullable(),
    ordersPerMonth: limit.nullable(),
  }),
  features: z.array(z.enum(PLAN_FEATURES)),
  isActive: z.boolean(),
  isFeatured: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
});

const userChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suspend"), reason: note.min(3) }),
  z.object({ action: z.literal("restore") }),
  z.object({ action: z.literal("verify_email") }),
  z.object({ action: z.literal("grant_admin") }),
  z.object({ action: z.literal("revoke_admin") }),
  z.object({ action: z.literal("send_password_reset") }),
]);

export const platformRoutes = new Hono()
  .use("*", authMiddleware)
  .get("/me", async (c) => {
    const twoFactor = await getTwoFactorState(
      c.get("user").id,
      c.get("session").id,
    );
    return successData(c, { isPlatformAdmin: twoFactor !== null, twoFactor });
  })
  .use("*", requirePlatformAdmin)
  .post(
    "/two-factor/setup",
    codeLimiter,
    zValidator("json", z.object({ password: z.string().min(1).max(200) })),
    async (c) =>
      successData(
        c,
        await startTwoFactor(c.get("user"), c.req.valid("json").password),
      ),
  )
  .post(
    "/two-factor/code",
    codeLimiter,
    zValidator("json", z.object({ code: z.string().min(6).max(40) })),
    async (c) =>
      successData(
        c,
        await enterTwoFactorCode(
          c.get("user").id,
          c.get("session").id,
          c.req.valid("json").code,
        ),
      ),
  )
  .use("*", requireAdminTwoFactor)
  .get("/overview", async (c) =>
    successData(c, await billing.getPlatformOverview()),
  )
  .get(
    "/companies",
    zValidator("query", z.object({ q: search, page })),
    async (c) =>
      successData(
        c,
        await billing.listCompanies({
          ...c.req.valid("query"),
          limit: PAGE_SIZE,
        }),
      ),
  )
  .get("/companies/:id", uuidParam, async (c) =>
    successData(c, await billing.getCompanyDetail(c.req.valid("param").id)),
  )
  .put(
    "/companies/:id/subscription",
    uuidParam,
    zValidator(
      "json",
      z.object({
        planCode: z.string().max(40),
        currentPeriodEnd: z.coerce.date(),
        note: note.optional(),
      }),
    ),
    async (c) => {
      await billing.setSubscription(
        c.req.valid("param").id,
        c.get("user").id,
        c.req.valid("json"),
      );
      return successData(c, { success: true });
    },
  )
  .post(
    "/companies/:id/suspend",
    uuidParam,
    zValidator("json", z.object({ reason: note.min(3) })),
    async (c) => {
      await billing.suspendCompany(
        c.req.valid("param").id,
        c.get("user").id,
        c.req.valid("json").reason,
      );
      return successData(c, { success: true });
    },
  )
  .post("/companies/:id/reactivate", uuidParam, async (c) => {
    await billing.reactivateCompany(c.req.valid("param").id, c.get("user").id);
    return successData(c, { success: true });
  })
  .get(
    "/payments",
    zValidator(
      "query",
      z.object({
        status: z.enum(["pending", "approved", "rejected"]).optional(),
        q: search,
        page,
      }),
    ),
    async (c) =>
      successData(
        c,
        await billing.listPayments({
          ...c.req.valid("query"),
          limit: PAGE_SIZE,
        }),
      ),
  )
  .get(
    "/checkouts",
    zValidator(
      "query",
      z.object({
        status: z
          .enum(["started", "paid", "failed", "expired", "review"])
          .optional(),
        page,
      }),
    ),
    async (c) =>
      successData(
        c,
        await checkouts.listCheckouts({
          ...c.req.valid("query"),
          limit: PAGE_SIZE,
        }),
      ),
  )
  .post("/checkouts/:invoice/check", async (c) =>
    successData(
      c,
      checkouts.formatCheckout(
        await checkouts.settleCheckout(c.req.param("invoice")),
      ),
    ),
  )
  .post(
    "/checkouts/:id/resolve",
    uuidParam,
    zValidator("json", z.object({ approve: z.boolean(), note: note.min(3) })),
    async (c) => {
      await checkouts.resolveCheckout(
        c.req.valid("param").id,
        c.get("user").id,
        c.req.valid("json"),
      );
      return successData(c, { success: true });
    },
  )
  .post(
    "/payments/:id/review",
    uuidParam,
    zValidator(
      "json",
      z
        .object({ approve: z.boolean(), note: note.optional() })
        .refine((value) => value.approve || Boolean(value.note), {
          message: "Say why the payment is rejected.",
          path: ["note"],
        }),
    ),
    async (c) => {
      await billing.reviewPayment(
        c.req.valid("param").id,
        c.get("user").id,
        c.req.valid("json"),
      );
      return successData(c, { success: true });
    },
  )
  .get("/plans", async (c) =>
    successData(c, await billing.listPlans({ includeInactive: true })),
  )
  .post(
    "/plans",
    zValidator(
      "json",
      planSchema.extend({
        code: z
          .string()
          .regex(/^[a-z0-9_]{2,40}$/, "Use small letters, numbers and _"),
      }),
    ),
    async (c) => {
      const { code, ...plan } = c.req.valid("json");
      await billing.createPlan(code, c.get("user").id, plan);
      return successData(c, { success: true });
    },
  )
  .put("/plans/:code", zValidator("json", planSchema), async (c) => {
    await billing.updatePlan(
      c.req.param("code"),
      c.get("user").id,
      c.req.valid("json"),
    );
    return successData(c, { success: true });
  })
  .get(
    "/users",
    zValidator(
      "query",
      z.object({
        q: search,
        filter: z.enum(["admins", "suspended", "unverified"]).optional(),
        page,
      }),
    ),
    async (c) =>
      successData(
        c,
        await listUsers({ ...c.req.valid("query"), limit: PAGE_SIZE }),
      ),
  )
  .post(
    "/users/:id",
    uuidParam,
    zValidator("json", userChangeSchema),
    async (c) => {
      await changeUser(
        c.req.valid("param").id,
        c.get("user").id,
        c.req.valid("json"),
      );
      return successData(c, { success: true });
    },
  )
  .get(
    "/messages",
    zValidator(
      "query",
      z.object({ handled: z.enum(["true", "false"]).default("false"), page }),
    ),
    async (c) => {
      const query = c.req.valid("query");
      return successData(
        c,
        await contact.listContactMessages({
          handled: query.handled === "true",
          page: query.page,
          limit: PAGE_SIZE,
        }),
      );
    },
  )
  .put(
    "/messages/:id",
    uuidParam,
    zValidator("json", z.object({ handled: z.boolean() })),
    async (c) => {
      await contact.setContactMessageHandled(
        c.req.valid("param").id,
        c.req.valid("json").handled,
      );
      return successData(c, { success: true });
    },
  )
  .get("/settings", async (c) =>
    successData(c, await settings.getAllSettings()),
  )
  .put(
    "/settings/site",
    zValidator("json", settings.settingsSchemas.site),
    async (c) => {
      await settings.saveSettings(
        "site",
        c.get("user").id,
        c.req.valid("json"),
      );
      return successData(c, { success: true });
    },
  )
  .put(
    "/settings/billing",
    zValidator("json", settings.settingsSchemas.billing),
    async (c) => {
      await settings.saveSettings(
        "billing",
        c.get("user").id,
        c.req.valid("json"),
      );
      return successData(c, { success: true });
    },
  )
  .put(
    "/settings/payments",
    zValidator(
      "json",
      settings.settingsSchemas.payments.extend({
        password: z.string().trim().max(200).optional(),
      }),
    ),
    async (c) => {
      const { password, ...payments } = c.req.valid("json");
      await settings.saveSettings(
        "payments",
        c.get("user").id,
        payments,
        password,
      );
      return successData(c, { success: true });
    },
  )
  .get("/audit", zValidator("query", z.object({ page })), async (c) =>
    successData(
      c,
      await billing.listPlatformAudit({
        ...c.req.valid("query"),
        limit: PAGE_SIZE,
      }),
    ),
  );
