import { db } from "@converra/database";

/** Make a test user a platform admin whose sessions have given their code. */
export async function openConsole(userId: string): Promise<void> {
  const now = new Date();
  await db
    .insertInto("platform_admins")
    .values({ user_id: userId, totp_confirmed_at: now })
    .execute();
  await db
    .updateTable("user_sessions")
    .set({ admin_verified_at: now })
    .where("user_id", "=", userId)
    .execute();
}
