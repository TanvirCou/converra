import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { rateLimitConfig, rateLimitStore } from "../lib/rate-limit-store.js";
import { successData } from "../lib/response.js";
import { zValidator } from "../lib/validator.js";
import { createConditionalRateLimiter } from "../middleware/rate-limit.js";
import {
  CONTACT_TOPICS,
  submitContactMessage,
} from "../services/billing/contact.service.js";
import { getPublicSite } from "../services/billing/settings.service.js";

const contactLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: { requests: 5, windowSeconds: 600 },
    keyStrategy: "ip",
    keyPrefix: "site-contact",
  },
  rateLimitConfig.enabled,
);

const contactSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).optional(),
  company: z.string().trim().max(120).optional(),
  topic: z.enum(CONTACT_TOPICS),
  message: z.string().trim().min(10).max(5000),
  /** Hidden from people; only bots fill it in. */
  website: z.string().max(200).optional(),
});

/** The public website: no session. */
export const siteRoutes = new Hono()
  .get("/", async (c) => successData(c, await getPublicSite()))
  .post(
    "/contact",
    contactLimiter,
    bodyLimit({ maxSize: 32 * 1024 }),
    zValidator("json", contactSchema),
    async (c) => {
      const { website, ...message } = c.req.valid("json");
      if (!website) await submitContactMessage(message);
      return successData(c, { success: true });
    },
  );
