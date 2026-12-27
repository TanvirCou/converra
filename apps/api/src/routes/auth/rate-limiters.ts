import { rateLimitConfig, rateLimitStore } from "../../lib/rate-limit-store.js";
import { hashToken } from "../../lib/security.js";
import { createConditionalRateLimiter } from "../../middleware/rate-limit.js";

// Login rate limiter: 5 attempts per 15 minutes
export const loginRateLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: rateLimitConfig.tiers.auth.login,
    keyStrategy: "ip",
    keyPrefix: "auth-login",
  },
  rateLimitConfig.enabled,
);

/**
 * Per account, whatever the address it comes from: many machines guessing one
 * password. Wider than the limit per address, so one person's typing mistakes
 * do not lock the account. Runs after the body is validated.
 */
export const accountLoginRateLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: {
      requests: rateLimitConfig.tiers.auth.login.requests * 4,
      windowSeconds: rateLimitConfig.tiers.auth.login.windowSeconds,
    },
    keyStrategy: "ip",
    generateKey: (c) => {
      const { email } = c.req.valid("json" as never) as { email: string };
      return `auth-login-account:${hashToken(email.trim().toLowerCase())}`;
    },
  },
  rateLimitConfig.enabled,
);

// Register rate limiter: 3 attempts per hour
export const registerRateLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: rateLimitConfig.tiers.auth.register,
    keyStrategy: "ip",
    keyPrefix: "auth-register",
  },
  rateLimitConfig.enabled,
);

// Verification resend rate limiter: 3 attempts per hour
export const resendVerificationRateLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: rateLimitConfig.tiers.auth.resendVerification,
    keyStrategy: "ip",
    keyPrefix: "auth-resend-verification",
  },
  rateLimitConfig.enabled,
);

// Forgot password rate limiter: 3 attempts per hour
export const forgotPasswordRateLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: rateLimitConfig.tiers.auth.forgotPassword,
    keyStrategy: "ip",
    keyPrefix: "auth-forgot-password",
  },
  rateLimitConfig.enabled,
);

// Refresh token rate limiter: 20 attempts per minute
export const refreshRateLimiter = createConditionalRateLimiter(
  {
    store: rateLimitStore,
    tier: rateLimitConfig.tiers.auth.refresh,
    keyStrategy: "ip",
    keyPrefix: "auth-refresh",
  },
  rateLimitConfig.enabled,
);
