import { randomBytes } from "node:crypto";
import { db } from "@converra/database";
import type { Context, Next } from "hono";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../lib/errors.js";
import { hashToken } from "../../lib/security.js";
import { createTotpSecret, matchTotpStep, totpUri } from "../../lib/totp.js";
import { confirmPassword } from "../auth.service.js";
import { openSecret, sealSecret } from "../sales/secrets.js";

/** How long one code keeps the console open on a device. */
const VERIFIED_FOR_MS = 12 * 60 * 60 * 1000;
const RECOVERY_CODES = 8;

/** What the console still needs: enrolment, a code, or nothing. */
export type TwoFactorState = "setup" | "code" | "ok";

const readAdmin = (userId: string) =>
  db
    .selectFrom("platform_admins")
    .selectAll()
    .where("user_id", "=", userId)
    .executeTakeFirst();

/** Null for anyone who is not a platform admin. */
export async function getTwoFactorState(
  userId: string,
  sessionId: string,
): Promise<TwoFactorState | null> {
  const admin = await readAdmin(userId);
  if (!admin) return null;
  if (!admin.totp_confirmed_at) return "setup";
  const session = await db
    .selectFrom("user_sessions")
    .select("admin_verified_at")
    .where("id", "=", sessionId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  const verifiedAt = session?.admin_verified_at?.getTime() ?? 0;
  // A check made before the current authenticator was set up does not count.
  return verifiedAt >= admin.totp_confirmed_at.getTime() &&
    verifiedAt > Date.now() - VERIFIED_FOR_MS
    ? "ok"
    : "code";
}

export async function requireAdminTwoFactor(c: Context, next: Next) {
  const state = await getTwoFactorState(c.get("user").id, c.get("session").id);
  if (state !== "ok") {
    return c.json(
      {
        error: "TWO_FACTOR_REQUIRED",
        message: "Enter a code from your authenticator app first.",
      },
      403,
    );
  }
  await next();
}

/** A new secret, unused until a code from it comes back. */
export async function startTwoFactor(
  user: { id: string; email: string },
  password: string,
): Promise<{ secret: string; uri: string }> {
  // A stolen session alone must not enrol the thief's phone.
  if (!(await confirmPassword(user.id, password))) {
    throw new ValidationError("That password is not right.");
  }
  const secret = createTotpSecret();
  const saved = await db
    .updateTable("platform_admins")
    .set({ totp_secret: sealSecret(user.id, "admin_totp", secret) })
    .where("user_id", "=", user.id)
    .where("totp_confirmed_at", "is", null)
    .executeTakeFirst();
  if (saved.numUpdatedRows === 0n) {
    throw new ConflictError("Two-step sign-in is already on.");
  }
  return { secret, uri: totpUri(secret, user.email) };
}

const wrongCode = () =>
  new AuthError(
    "That code is not right. Use the newest one in the app.",
    "INVALID_CODE",
    400,
  );

/**
 * Open the console on this session. The first code also turns two-step
 * sign-in on and returns the recovery codes, which are not shown again.
 */
export async function enterTwoFactorCode(
  userId: string,
  sessionId: string,
  input: string,
): Promise<{ recoveryCodes: string[] | null }> {
  const code = input.replace(/[\s-]/g, "").toLowerCase();
  return db.transaction().execute(async (trx) => {
    const admin = await trx
      .selectFrom("platform_admins")
      .selectAll()
      .where("user_id", "=", userId)
      .forUpdate()
      .executeTakeFirst();
    if (!admin) throw new NotFoundError("Page");
    if (!admin.totp_secret) {
      throw new ConflictError("Set up your authenticator app first.");
    }
    const step = matchTotpStep(
      openSecret(userId, "admin_totp", admin.totp_secret),
      code,
    );
    const now = new Date();
    const values: {
      totp_last_step?: string;
      totp_confirmed_at?: Date;
      recovery_code_hashes?: string[];
    } = {};
    let recoveryCodes: string[] | null = null;
    if (step !== null) {
      // Each code works once.
      if (step <= Number(admin.totp_last_step ?? 0)) throw wrongCode();
      values.totp_last_step = String(step);
      if (!admin.totp_confirmed_at) {
        recoveryCodes = Array.from({ length: RECOVERY_CODES }, () =>
          randomBytes(8).toString("hex"),
        );
        values.totp_confirmed_at = now;
        values.recovery_code_hashes = recoveryCodes.map(hashToken);
      }
    } else {
      const hash = hashToken(code);
      if (
        !admin.totp_confirmed_at ||
        !admin.recovery_code_hashes.includes(hash)
      ) {
        throw wrongCode();
      }
      values.recovery_code_hashes = admin.recovery_code_hashes.filter(
        (stored) => stored !== hash,
      );
    }
    await trx
      .updateTable("platform_admins")
      .set(values)
      .where("user_id", "=", userId)
      .execute();
    await trx
      .updateTable("user_sessions")
      .set({ admin_verified_at: now })
      .where("id", "=", sessionId)
      .where("user_id", "=", userId)
      .execute();
    return { recoveryCodes };
  });
}
