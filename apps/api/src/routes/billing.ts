import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { successData } from "../lib/response.js";
import { zValidator } from "../lib/validator.js";
import { authMiddleware } from "../middleware/auth.js";
import { getRouteContext } from "../middleware/context.js";
import { tenantMiddleware } from "../middleware/tenant.js";
import { createAuditLog, getClientIp } from "../services/audit.service.js";
import {
  getBillingOverview,
  listPlans,
  submitPayment,
} from "../services/billing/billing.service.js";
import {
  createCheckout,
  getCompanyCheckout,
  getReturnUrl,
  settleCheckout,
} from "../services/billing/checkout.service.js";
import { getEntitlements } from "../services/billing/entitlements.service.js";

// Billing must work while a workspace is read-only, or it could never renew.
const workspace = tenantMiddleware({ skipSubscriptionCheck: true });
const ownerWorkspace = tenantMiddleware({
  skipSubscriptionCheck: true,
  requiredRole: "owner",
});

const paymentSchema = z.object({
  planCode: z.string().max(40),
  billingCycle: z.enum(["monthly", "yearly"]),
  method: z.enum(["bkash", "nagad", "rocket", "bank", "cash"]),
  reference: z.string().trim().min(4).max(100),
  payerNote: z.string().max(500).optional(),
});

const checkoutSchema = z.object({
  planCode: z.string().max(40),
  billingCycle: z.enum(["monthly", "yearly"]),
  // PayStation needs a Bangladeshi mobile number.
  phone: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, "").replace(/^\+?88/, ""))
    .pipe(
      z
        .string()
        .regex(/^01[3-9]\d{8}$/, "Enter an 11-digit mobile number, like 017…"),
    ),
});
const invoiceSchema = z.string().regex(/^OS[0-9A-F]{20}$/);

/**
 * PayStation sends the customer's browser here. Nothing in the request is
 * trusted: the payment is checked with PayStation before anything changes.
 */
async function returnFromGateway(c: Context) {
  const invoice = invoiceSchema.safeParse(c.req.param("invoice"));
  if (!invoice.success) return c.json({ error: "Not Found" }, 404);
  // The result page checks again, so a slow gateway only delays the answer.
  await settleCheckout(invoice.data).catch((err) => {
    if (!(err instanceof AppError)) throw err;
  });
  return c.redirect(await getReturnUrl(invoice.data), 303);
}

export const billingRoutes = new Hono()
  .get("/paystation/return/:invoice", returnFromGateway)
  .post("/paystation/return/:invoice", returnFromGateway)
  // Merchant IPN. A failure answers 5xx, and PayStation then tries again.
  .post("/paystation/ipn", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
    const body = await c.req.json().catch(() => null);
    const invoice = invoiceSchema.safeParse(body?.invoice_number);
    if (!invoice.success) return c.json({ error: "Not Found" }, 404);
    await settleCheckout(invoice.data);
    return c.json({ status: "success" });
  })
  .get("/plans", async (c) => successData(c, await listPlans()))
  .get("/status", authMiddleware, workspace, async (c) =>
    successData(c, await getEntitlements(getRouteContext(c).companyId)),
  )
  .get("/", authMiddleware, ownerWorkspace, async (c) =>
    successData(c, await getBillingOverview(getRouteContext(c).companyId)),
  )
  .post(
    "/checkouts",
    authMiddleware,
    ownerWorkspace,
    zValidator("json", checkoutSchema),
    async (c) => {
      const { companyId, user } = getRouteContext(c);
      const input = c.req.valid("json");
      const checkout = await createCheckout(companyId, user, input);
      await createAuditLog({
        companyId,
        userId: user.id,
        action: "billing.checkout_started",
        entityType: "payment",
        details: { planCode: input.planCode, invoice: checkout.invoice },
        ipAddress: getClientIp(c),
      });
      return successData(c, checkout);
    },
  )
  .get(
    "/checkouts/:invoice",
    authMiddleware,
    ownerWorkspace,
    zValidator("param", z.object({ invoice: invoiceSchema })),
    async (c) =>
      successData(
        c,
        await getCompanyCheckout(
          getRouteContext(c).companyId,
          c.req.valid("param").invoice,
        ),
      ),
  )
  .post(
    "/payments",
    authMiddleware,
    ownerWorkspace,
    zValidator("json", paymentSchema),
    async (c) => {
      const { companyId, user } = getRouteContext(c);
      const input = c.req.valid("json");
      const payment = await submitPayment(companyId, user.id, input);
      await createAuditLog({
        companyId,
        userId: user.id,
        action: "billing.payment_submitted",
        entityType: "payment",
        entityId: payment.id,
        details: { planCode: input.planCode, amountBdt: payment.amountBdt },
        ipAddress: getClientIp(c),
      });
      return successData(c, payment);
    },
  );
