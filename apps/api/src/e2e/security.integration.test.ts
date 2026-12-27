import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { currentTotpStep, totpCode } from "../lib/totp.js";
import { MerchantKnowledgeService } from "../services/ai-agent/merchant-knowledge.service.js";
import { createApiToken } from "../services/api-token.service.js";
import { MAX_UNPAID_WORKSPACES } from "../services/billing/entitlements.service.js";
import { createCompany } from "../services/company/core.js";
import {
  clearTenantConnection,
  getSchemaName,
} from "../services/tenant.service.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1";
const integrationTest = enabled ? test : test.skip;
const PASSWORD = "Correct-Horse-123!";

// biome-ignore lint/suspicious/noExplicitAny: loosely typed response bodies
type Body = any;
interface Session {
  id: string;
  email: string;
  token: string;
}

const users: string[] = [];
let owner: Session;
let member: Session;
let companyId: string;

async function request(
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Body }> {
  const response = await app.request(`/api${path}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(companyId && { "x-company-id": companyId }),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.startsWith("{") ? JSON.parse(text) : text,
  };
}

async function signIn(email: string): Promise<string> {
  const { body } = await request(null, "POST", "/auth/login", {
    email,
    password: PASSWORD,
  });
  return body.tokens.accessToken;
}

async function createUser(label: string): Promise<Session> {
  const id = crypto.randomUUID();
  const email = `security-${label}-${id}@example.com`;
  users.push(id);
  await db
    .insertInto("users")
    .values({
      id,
      email,
      name: label,
      password_hash: await hashPassword(PASSWORD),
      email_verified_at: new Date(),
    })
    .execute();
  return { id, email, token: await signIn(email) };
}

beforeAll(async () => {
  if (!enabled) return;
  owner = await createUser("owner");
  member = await createUser("member");
  companyId = (await createCompany({ name: "Security" }, owner.id)).id;
  await db
    .insertInto("company_members")
    .values({
      company_id: companyId,
      user_id: member.id,
      role: "member",
      permissions: { can_send_messages: false } as never,
    })
    .execute();
}, 60_000);

afterAll(async () => {
  if (!enabled) return;
  const owned = await db
    .selectFrom("company_members")
    .select("company_id")
    .where("user_id", "in", users)
    .execute();
  const ids = [...new Set(owned.map((row) => row.company_id))];
  for (const id of ids) {
    await sql`DROP SCHEMA IF EXISTS ${sql.id(getSchemaName(id))} CASCADE`.execute(
      db,
    );
    await clearTenantConnection(id);
  }
  if (ids.length)
    await db.deleteFrom("companies").where("id", "in", ids).execute();
  await db.deleteFrom("users").where("id", "in", users).execute();
}, 60_000);

describe("security", () => {
  integrationTest(
    "signing up says nothing about who has an account",
    async () => {
      const fresh = `security-new-${crypto.randomUUID()}@example.com`;
      const signUp = (email: string) =>
        request(null, "POST", "/auth/register", {
          email,
          password: PASSWORD,
          name: "Someone",
        });
      const known = await signUp(owner.email);
      const unknown = await signUp(fresh);
      const created = await db
        .selectFrom("users")
        .select("id")
        .where("email", "=", fresh)
        .executeTakeFirstOrThrow();
      users.push(created.id);

      expect(known.status).toBe(unknown.status);
      expect(known.body.message).toBe(unknown.body.message);
      expect(Object.keys(known.body.user)).toEqual(
        Object.keys(unknown.body.user),
      );
      expect(known.body.user.id).not.toBe(owner.id);
      // The existing password still works, so nothing was changed.
      expect(await signIn(owner.email)).toBeTruthy();

      const timed = async (email: string) => {
        const start = performance.now();
        await request(null, "POST", "/auth/login", {
          email,
          password: "Wrong",
        });
        return performance.now() - start;
      };
      // Without the same hashing work it would take a millisecond or two.
      expect(await timed("nobody-here@example.com")).toBeGreaterThan(
        (await timed(owner.email)) / 3,
      );
    },
    20_000,
  );

  integrationTest(
    "changing the password ends API tokens",
    async () => {
      const user = await createUser("token");
      const workspace = await createCompany({ name: "Tokens" }, user.id);
      const { token } = await createApiToken({
        userId: user.id,
        companyId: workspace.id,
        name: "script",
        scopes: ["read"],
      });
      const listTools = () =>
        request(token, "POST", "/mcp", {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        });
      expect((await listTools()).status).toBe(200);
      const changed = await request(
        user.token,
        "POST",
        "/auth/change-password",
        { currentPassword: PASSWORD, newPassword: "Another-Horse-456!" },
      );
      expect(changed.status).toBe(200);
      expect((await listTools()).status).toBe(401);
    },
    20_000,
  );

  integrationTest(
    "a member who may not send cannot change shared replies, tags or statuses",
    async () => {
      const autoReply = {
        enabled: false,
        quickReplyId: null,
        delayMinutes: 5,
        sendMode: "always",
      };
      for (const [method, path, body] of [
        ["PUT", "/quick-replies/auto-reply", autoReply],
        ["POST", "/quick-replies", { shortcut: "a", title: "A", content: "A" }],
        ["POST", "/tags", { name: "Tag", color: "#ff0000" }],
        ["POST", "/status", { type: "text", content: "Hi" }],
        ["POST", "/whatsapp/sync-reset", {}],
      ] as const) {
        const refused = await request(member.token, method, path, body);
        expect([path, refused.status]).toEqual([path, 403]);
        // No number is connected, so a status gets past the check and stops.
        const allowed = await request(owner.token, method, path, body);
        expect([path, allowed.status === 403]).toEqual([path, false]);
      }
      expect((await request(member.token, "GET", "/tags")).status).toBe(200);
    },
    20_000,
  );

  integrationTest(
    "an account opens a few unpaid workspaces, also all at once",
    async () => {
      const user = await createUser("many");
      const results = await Promise.all(
        Array.from({ length: MAX_UNPAID_WORKSPACES + 2 }, (_, index) =>
          request(user.token, "POST", "/companies", { name: `W${index}` }),
        ),
      );
      const statuses = results.map((result) => result.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(
        MAX_UNPAID_WORKSPACES,
      );
      expect(statuses.filter((status) => status === 402)).toHaveLength(2);

      // Paying for one makes room for another.
      const paid = results.find((result) => result.status === 201);
      await db
        .updateTable("company_subscriptions")
        .set({ status: "active" })
        .where("company_id", "=", paid?.body.data.id)
        .execute();
      const next = await request(user.token, "POST", "/companies", {
        name: "Next",
      });
      expect(next.status).toBe(201);
    },
    45_000,
  );

  integrationTest("the workspace's Gemini key is stored sealed", async () => {
    const key = "AIza-test-key-0123456789";
    const stored = async () =>
      (
        await db
          .selectFrom("company_ai_settings")
          .select("gemini_api_key")
          .where("company_id", "=", companyId)
          .executeTakeFirstOrThrow()
      ).gemini_api_key;
    const read = async () =>
      (await new MerchantKnowledgeService().getCompanyAiSettings(companyId))
        .geminiApiKey;

    const service = new MerchantKnowledgeService();
    await service.saveCompanyAiSettings(companyId, { geminiApiKey: key });
    expect(await stored()).toStartWith("sealed:");
    expect(await stored()).not.toContain(key);
    expect(await read()).toBe(key);
    // Another setting leaves the key alone.
    await service.saveCompanyAiSettings(companyId, { isMuted: true });
    expect(await read()).toBe(key);

    // One saved before keys were sealed is sealed when it is next read.
    await db
      .updateTable("company_ai_settings")
      .set({ gemini_api_key: key })
      .where("company_id", "=", companyId)
      .execute();
    expect(await read()).toBe(key);
    expect(await stored()).toStartWith("sealed:");

    await service.saveCompanyAiSettings(companyId, { geminiApiKey: null });
    expect(await stored()).toBeNull();
  });

  integrationTest(
    "the platform console needs an authenticator code",
    async () => {
      const admin = await createUser("admin");
      await db
        .insertInto("platform_admins")
        .values({ user_id: admin.id })
        .execute();
      const state = async (token = admin.token) =>
        (await request(token, "GET", "/platform/me")).body.data.twoFactor;
      const overview = async (token = admin.token) =>
        (await request(token, "GET", "/platform/overview")).status;
      const enter = (code: string, token = admin.token) =>
        request(token, "POST", "/platform/two-factor/code", { code });
      const setup = (password: string) =>
        request(admin.token, "POST", "/platform/two-factor/setup", {
          password,
        });

      expect(await state()).toBe("setup");
      expect(await overview()).toBe(403);
      expect((await setup("Wrong-Horse-123!")).status).toBe(400);
      const { secret, uri } = (await setup(PASSWORD)).body.data;
      expect(uri).toContain(secret);
      const row = await db
        .selectFrom("platform_admins")
        .select("totp_secret")
        .where("user_id", "=", admin.id)
        .executeTakeFirstOrThrow();
      expect(row.totp_secret).not.toContain(secret);

      const step = currentTotpStep();
      const wrong = totpCode(secret, step + 50);
      expect((await enter(wrong)).status).toBe(400);
      const code = totpCode(secret, step);
      const { recoveryCodes } = (await enter(code)).body.data;
      expect(recoveryCodes).toHaveLength(8);
      expect(await state()).toBe("ok");
      expect(await overview()).toBe(200);
      // Once on, a stolen session and password cannot replace it.
      expect((await setup(PASSWORD)).status).toBe(409);

      // Another device starts locked, and no code works twice.
      const second = await signIn(admin.email);
      expect(await state(second)).toBe("code");
      expect(await overview(second)).toBe(403);
      expect((await enter(code, second)).status).toBe(400);
      expect((await enter(recoveryCodes[0], second)).status).toBe(200);
      expect(await overview(second)).toBe(200);
      const third = await signIn(admin.email);
      expect((await enter(recoveryCodes[0], third)).status).toBe(400);

      // It asks again after some hours.
      await db
        .updateTable("user_sessions")
        .set({ admin_verified_at: new Date(Date.now() - 13 * 3_600_000) })
        .where("user_id", "=", admin.id)
        .execute();
      expect(await overview()).toBe(403);

      // Anyone else cannot tell the console exists.
      expect((await enter("123456", owner.token)).status).toBe(404);
      expect(await state(owner.token)).toBeNull();
    },
    30_000,
  );
});
