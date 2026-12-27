import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { merchantKnowledgeService } from "../services/ai-agent/merchant-knowledge.service.js";
import { createCompany } from "../services/company/core.js";
import {
  clearTenantConnection,
  getSchemaName,
  getTenantConnection,
} from "../services/tenant.service.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1";
const integrationTest = enabled ? test : test.skip;
const PASSWORD = "Correct-Horse-123!";

interface Session {
  userId: string;
  companyId: string;
  token: string;
}
let a: Session;
let b: Session;

async function createOwner(label: string): Promise<Session> {
  const userId = crypto.randomUUID();
  const email = `bkash-${label}-${userId}@example.com`;
  await db
    .insertInto("users")
    .values({
      id: userId,
      email,
      name: label,
      password_hash: await hashPassword(PASSWORD),
      email_verified_at: new Date(),
    })
    .execute();
  const login = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const body = (await login.json()) as { tokens: { accessToken: string } };
  const company = await createCompany({ name: `bKash ${label}` }, userId);
  return { userId, companyId: company.id, token: body.tokens.accessToken };
}

const call = (session: Session, companyId: string, bkashNumber?: string) =>
  app.request("/api/ai-agent/bkash-number", {
    method: bkashNumber === undefined ? "GET" : "PUT",
    headers: {
      authorization: `Bearer ${session.token}`,
      "content-type": "application/json",
      "x-company-id": companyId,
    },
    body:
      bkashNumber === undefined ? undefined : JSON.stringify({ bkashNumber }),
  });

const promptNumber = async (session: Session) =>
  (await merchantKnowledgeService.buildPromptContext(session.companyId))
    .bkashNumber;

describe("Workspace bKash number", () => {
  beforeAll(async () => {
    if (!enabled) return;
    a = await createOwner("a");
    b = await createOwner("b");
  }, 60_000);

  afterAll(async () => {
    if (!enabled) return;
    for (const session of [a, b]) {
      if (!session) continue;
      clearTenantConnection(session.companyId);
      await db.schema
        .dropSchema(getSchemaName(session.companyId))
        .ifExists()
        .cascade()
        .execute();
      await db
        .deleteFrom("companies")
        .where("id", "=", session.companyId)
        .execute();
      await db.deleteFrom("users").where("id", "=", session.userId).execute();
    }
  }, 60_000);

  integrationTest("each workspace's AI gets its own number", async () => {
    expect(await promptNumber(a)).toBeNull();

    // Country code and Bangla digits are stored in one form.
    expect((await call(a, a.companyId, "+880 1711-000001")).status).toBe(200);
    expect((await call(b, b.companyId, "০১৮১১০০০০০২")).status).toBe(200);
    expect(await promptNumber(a)).toBe("01711000001");
    expect(await promptNumber(b)).toBe("01811000002");
  });

  integrationTest("other AI settings do not wipe it", async () => {
    await merchantKnowledgeService.saveCompanyAiSettings(
      a.companyId,
      { isMuted: true },
      a.userId,
    );
    expect(await promptNumber(a)).toBe("01711000001");
  });

  integrationTest(
    "wrong numbers and other workspaces are refused",
    async () => {
      expect((await call(a, a.companyId, "12345")).status).toBe(400);
      expect([403, 404]).toContain(
        (await call(b, a.companyId, "01811000002")).status,
      );
      expect(await promptNumber(a)).toBe("01711000001");
    },
  );

  integrationTest("a change is logged, and empty removes it", async () => {
    expect((await call(a, a.companyId, "")).status).toBe(200);
    expect(await promptNumber(a)).toBeNull();
    const logs = await getTenantConnection(a.companyId)
      .selectFrom("audit_logs")
      .select("details")
      .where("action", "=", "company.updated")
      .execute();
    expect(JSON.stringify(logs)).toContain("01711000001");
  });
});
