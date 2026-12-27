import { afterEach, expect, test } from "bun:test";
import { db } from "@converra/database";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { login, refreshSession } from "./auth.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const realSelectFrom = db.selectFrom;

afterEach(() => {
  db.selectFrom = realSelectFrom;
});

integrationTest(
  "a failing invitation check blocks neither login nor session refresh",
  async () => {
    // Importing the app loads the services in the order production does.
    expect(app).toBeDefined();
    const id = crypto.randomUUID();
    const email = `claim-failure-${id}@example.com`;
    const password = "Correct-Horse-123!";
    await db
      .insertInto("users")
      .values({
        id,
        email,
        name: "Claim failure",
        password_hash: await hashPassword(password),
        email_verified_at: new Date(),
      })
      .execute();
    try {
      let failures = 0;
      db.selectFrom = ((table: never) => {
        if (table === "invitations") {
          failures += 1;
          throw new Error("invitations unavailable");
        }
        return realSelectFrom.call(db, table);
      }) as typeof db.selectFrom;

      const signedIn = await login(email, password);
      expect(signedIn.user.id).toBe(id);
      const refreshed = await refreshSession(signedIn.tokens.refreshToken);
      expect(refreshed.tokens.accessToken).toBeTruthy();
      expect(failures).toBe(2);
    } finally {
      db.selectFrom = realSelectFrom;
      await db.deleteFrom("users").where("id", "=", id).execute();
    }
  },
  30_000,
);
