import { db } from "@converra/database";
import { sql } from "kysely";
import { ConflictError, NotFoundError } from "../../lib/errors.js";
import { forgotPassword } from "../auth.service.js";
import { writePlatformAudit } from "./audit.js";
import { likeTerm } from "./billing.service.js";

export async function listUsers(params: {
  q?: string;
  filter?: "admins" | "suspended" | "unverified";
  page: number;
  limit: number;
}) {
  let query = db
    .selectFrom("users as u")
    .leftJoin("platform_admins as a", "a.user_id", "u.id");
  if (params.q?.trim()) {
    const term = likeTerm(params.q);
    query = query.where((eb) =>
      eb.or([eb("u.email", "ilike", term), eb("u.name", "ilike", term)]),
    );
  }
  if (params.filter === "admins") {
    query = query.where("a.user_id", "is not", null);
  } else if (params.filter === "suspended") {
    query = query.where("u.suspended_at", "is not", null);
  } else if (params.filter === "unverified") {
    query = query.where("u.email_verified_at", "is", null);
  }
  const [{ count }, rows] = await Promise.all([
    query
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow(),
    query
      .select([
        "u.id",
        "u.name",
        "u.email",
        "u.email_verified_at",
        "u.suspended_at",
        "u.suspended_reason",
        "u.created_at",
        "a.user_id as admin_id",
        sql<string[]>`ARRAY(
          SELECT c.name FROM public.company_members m
          JOIN public.companies c ON c.id = m.company_id
          WHERE m.user_id = u.id AND c.status = 'active'
          ORDER BY m.joined_at LIMIT 5
        )`.as("workspaces"),
        sql<Date | null>`(
          SELECT max(s.last_active_at) FROM public.user_sessions s
          WHERE s.user_id = u.id
        )`.as("last_active_at"),
      ])
      .orderBy("u.created_at", "desc")
      .orderBy("u.id")
      .limit(params.limit)
      .offset((params.page - 1) * params.limit)
      .execute(),
  ]);
  const iso = (value: Date | null) =>
    value ? new Date(value).toISOString() : null;
  return {
    total: Number(count),
    users: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      isPlatformAdmin: Boolean(row.admin_id),
      emailVerified: Boolean(row.email_verified_at),
      suspendedAt: iso(row.suspended_at),
      suspendedReason: row.suspended_reason,
      workspaces: row.workspaces,
      lastActiveAt: iso(row.last_active_at),
      createdAt: iso(row.created_at),
    })),
  };
}

export type UserChange =
  | { action: "suspend"; reason: string }
  | { action: "restore" }
  | { action: "verify_email" }
  | { action: "grant_admin" }
  | { action: "revoke_admin" }
  | { action: "send_password_reset" };

export async function changeUser(
  userId: string,
  actorId: string,
  change: UserChange,
): Promise<void> {
  // Otherwise the last operator could lock everyone out of the console.
  if (
    userId === actorId &&
    (change.action === "suspend" || change.action === "revoke_admin")
  ) {
    throw new ConflictError("Ask another platform admin to do this for you.");
  }
  const email = await db.transaction().execute(async (trx) => {
    const user = await trx
      .selectFrom("users")
      .select(["id", "email"])
      .where("id", "=", userId)
      .forUpdate()
      .executeTakeFirst();
    if (!user) throw new NotFoundError("User");
    const setUser = (values: {
      suspended_at?: Date | null;
      suspended_reason?: string | null;
      email_verified_at?: Date;
    }) =>
      trx
        .updateTable("users")
        .set({ ...values, updated_at: new Date() })
        .where("id", "=", userId)
        .execute();

    if (change.action === "suspend") {
      const admin = await trx
        .selectFrom("platform_admins")
        .select("user_id")
        .where("user_id", "=", userId)
        .executeTakeFirst();
      if (admin) {
        throw new ConflictError(
          "Remove this person's admin access before suspending them.",
        );
      }
      await setUser({
        suspended_at: new Date(),
        suspended_reason: change.reason,
      });
      await trx
        .deleteFrom("user_sessions")
        .where("user_id", "=", userId)
        .execute();
    } else if (change.action === "restore") {
      await setUser({ suspended_at: null, suspended_reason: null });
    } else if (change.action === "verify_email") {
      await setUser({ email_verified_at: new Date() });
    } else if (change.action === "grant_admin") {
      await trx
        .insertInto("platform_admins")
        .values({ user_id: userId })
        .onConflict((oc) => oc.doNothing())
        .execute();
    } else if (change.action === "revoke_admin") {
      await trx
        .deleteFrom("platform_admins")
        .where("user_id", "=", userId)
        .execute();
    }
    await writePlatformAudit(trx, {
      actorId,
      action: `user.${change.action}`,
      details: {
        email: user.email,
        ...("reason" in change && { reason: change.reason }),
      },
    });
    return user.email;
  });
  if (change.action === "send_password_reset") await forgotPassword(email);
}
