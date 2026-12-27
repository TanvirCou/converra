import { zValidator } from "../../lib/validator.js";
import { Hono } from "hono";
import { sendAccountExistsEmail } from "../../lib/email.js";
import { AuthError } from "../../lib/errors.js";
import { createLogger, formatError } from "../../lib/logger.js";
import { validatePasswordStrength } from "../../lib/password.js";
import {
  createdWithMessage,
  successWithMessage,
  validationError,
} from "../../lib/response.js";
import {
  registerSchema,
  resendVerificationSchema,
  verifyEmailSchema,
} from "../../lib/schemas/index.js";
import { getClientIp } from "../../services/audit.service.js";
import {
  type AuthUser,
  register,
  resendVerification,
  toAuthUserResponse,
  verifyEmail,
} from "../../services/auth.service.js";
import {
  registerRateLimiter,
  resendVerificationRateLimiter,
} from "./rate-limiters.js";
import { handleAuthError } from "./utils.js";

const logger = createLogger("AuthRoutes:Register");

export const registerRoutes = new Hono();

/**
 * Create the account. An address that already has one gets the same answer and
 * a different email, so the form cannot be used to look up who has an account.
 */
async function registerQuietly(body: {
  email: string;
  password: string;
  name?: string;
  invitationToken?: string;
}): Promise<{ user: AuthUser; verificationEmailSent: boolean }> {
  try {
    return await register(
      body.email,
      body.password,
      body.name,
      undefined,
      body.invitationToken,
    );
  } catch (error) {
    // Whoever holds the invitation already knows about the address.
    if (
      body.invitationToken ||
      !(error instanceof AuthError) ||
      error.code !== "EMAIL_EXISTS"
    ) {
      throw error;
    }
    const email = body.email.trim().toLowerCase();
    const now = new Date();
    const sent = await sendAccountExistsEmail(email).catch(() => null);
    return {
      user: {
        id: crypto.randomUUID(),
        email,
        name: body.name || null,
        avatarKey: null,
        emailVerifiedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      verificationEmailSent: Boolean(sent?.success),
    };
  }
}

/**
 * POST /register
 * Register a new user with email and password
 * Rate limit: 3 attempts per hour per IP
 */
registerRoutes.post(
  "/register",
  registerRateLimiter,
  zValidator("json", registerSchema),
  async (c) => {
    try {
      const body = c.req.valid("json");

      // Additional password strength validation
      const passwordCheck = validatePasswordStrength(body.password);
      if (!passwordCheck.isValid) {
        return validationError(c, [
          {
            field: "password",
            message: passwordCheck.message ?? "Password is not strong enough",
          },
        ]);
      }

      const { user, verificationEmailSent } = await registerQuietly(body);
      const publicUser = await toAuthUserResponse(user);

      return createdWithMessage(
        c,
        verificationEmailSent
          ? "Registration successful. Please check your email to verify your account."
          : "Registration successful, but we could not send the verification email. Please retry from the sign-in page.",
        {
          user: {
            id: user.id,
            email: publicUser.email,
            name: publicUser.name,
            avatarUrl: publicUser.avatarUrl,
            gravatarUrl: publicUser.gravatarUrl,
            hasCustomAvatar: publicUser.hasCustomAvatar,
            emailVerified: publicUser.emailVerified,
            createdAt: user.createdAt,
          },
          verificationEmailSent,
        },
      );
    } catch (error) {
      return handleAuthError(
        c,
        error,
        logger,
        formatError,
        "Registration error",
      );
    }
  },
);

/**
 * POST /resend-verification
 * Reissue a verification link after checking the account password.
 */
registerRoutes.post(
  "/resend-verification",
  resendVerificationRateLimiter,
  zValidator("json", resendVerificationSchema),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const result = await resendVerification(
        body.email,
        body.password,
        undefined,
        body.invitationToken,
      );
      return successWithMessage(
        c,
        result.alreadyVerified
          ? "Your email is already verified. You can sign in."
          : "A new verification email has been sent.",
        result,
      );
    } catch (error) {
      return handleAuthError(
        c,
        error,
        logger,
        formatError,
        "Verification resend error",
      );
    }
  },
);

/**
 * POST /verify-email
 * Verify email with token
 */
registerRoutes.post(
  "/verify-email",
  zValidator("json", verifyEmailSchema),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const updatedUser = await verifyEmail(body.token, body.invitationToken, {
        ipAddress: getClientIp(c),
      });

      return successWithMessage(c, "Email verified successfully", {
        user: {
          id: updatedUser.id,
          email: updatedUser.email,
          emailVerified: !!updatedUser.emailVerifiedAt,
        },
        invitationAccepted: Boolean(updatedUser.joinedCompanyId),
        companyId: updatedUser.joinedCompanyId,
      });
    } catch (error) {
      return handleAuthError(
        c,
        error,
        logger,
        formatError,
        "Email verification error",
      );
    }
  },
);
