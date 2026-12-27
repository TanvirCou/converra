import { describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { createCompany } from "../services/company/core.js";
import {
  clearTenantConnection,
  getSchemaName,
} from "../services/tenant.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

const PASSWORD = "Correct-Horse-123!";
const SECRET = "abcdef0123456789abcdef0123456789";

async function createUser(
  label: string,
): Promise<{ id: string; email: string }> {
  const id = crypto.randomUUID();
  const email = `e2e-meta-${label}-${id}@example.com`;
  await db
    .insertInto("users")
    .values({
      id,
      email,
      name: `Meta ${label}`,
      password_hash: await hashPassword(PASSWORD),
      email_verified_at: new Date(),
    })
    .execute();
  return { id, email };
}

async function login(email: string): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { tokens: { accessToken: string } };
  return body.tokens.accessToken;
}

describe("Meta app settings API", () => {
  integrationTest(
    "an owner saves, reads and removes the app; the secret never comes back; members are refused",
    async () => {
      const owner = await createUser("owner");
      const member = await createUser("member");
      let companyId: string | undefined;
      try {
        const company = await createCompany({ name: "Meta e2e" }, owner.id);
        companyId = company.id;
        await db
          .insertInto("company_members")
          .values({ company_id: companyId, user_id: member.id, role: "member" })
          .execute();

        const ownerToken = await login(owner.email);
        const headers = {
          authorization: `Bearer ${ownerToken}`,
          "x-company-id": companyId,
          "content-type": "application/json",
        };
        const call = (method: string, path = "", body?: unknown) =>
          app.request(`/api/channel-apps/meta${path}`, {
            method,
            headers,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });

        const empty = await call("GET");
        expect(empty.status).toBe(200);
        // A workspace without Messenger enabled is told why it cannot
        // connect Pages yet, before anything is saved.
        const emptyData = (await empty.json()).data;
        expect(emptyData).toMatchObject({
          configured: false,
          canStoreCredentials: true,
          pagesUnavailableReason:
            "Messenger and Instagram are not available for this workspace yet",
        });
        // The values the Meta dashboard needs are there before anything is saved.
        expect(emptyData.setup.privacyPolicyUrl).toMatch(
          /\/api\/legal\/privacy$/,
        );
        expect(emptyData.setup.dataDeletionUrl).toMatch(
          /\/api\/legal\/data-deletion$/,
        );
        expect(emptyData.setup.oauthRedirectUrl).toMatch(
          /\/oauth\/meta\/callback$/,
        );
        expect(emptyData.setup.webhookFields).toContain("messages");

        // The first save needs the secret.
        expect(
          (await call("PUT", "", { appId: "123456789012345" })).status,
        ).toBe(400);
        // Malformed values never reach storage.
        expect(
          (await call("PUT", "", { appId: "abc", appSecret: SECRET })).status,
        ).toBe(400);

        const saved = await call("PUT", "", {
          appId: "123456789012345",
          appSecret: SECRET,
        });
        expect(saved.status).toBe(200);
        const savedText = await saved.text();
        expect(savedText).not.toContain(SECRET);
        const savedData = JSON.parse(savedText).data;
        expect(savedData).toMatchObject({
          configured: true,
          appId: "123456789012345",
          appSecretHint: "6789",
        });
        expect(savedData.webhookUrl).toMatch(
          /\/api\/channel-ingress\/meta_cloud\/[A-Za-z0-9_-]{43}$/,
        );
        expect(savedData.verifyToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

        // Reading back shows the same URL and still no secret.
        const read = await call("GET");
        const readText = await read.text();
        expect(readText).not.toContain(SECRET);
        expect(JSON.parse(readText).data.webhookUrl).toBe(savedData.webhookUrl);

        // Every change is audited, without the secret.
        const audit = await sql<{ action: string; details: unknown }>`
          SELECT action, details FROM ${sql.raw(`"${getSchemaName(companyId)}".audit_logs`)}
          WHERE action LIKE 'meta_app.%'
        `.execute(db);
        expect(audit.rows.map((row) => row.action)).toEqual(["meta_app.saved"]);
        expect(JSON.stringify(audit.rows)).not.toContain(SECRET);

        // Members cannot see or change the app.
        const memberToken = await login(member.email);
        const memberHeaders = {
          authorization: `Bearer ${memberToken}`,
          "x-company-id": companyId,
          "content-type": "application/json",
        };
        expect(
          (
            await app.request("/api/channel-apps/meta", {
              headers: memberHeaders,
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await app.request("/api/channel-apps/meta", {
              method: "PUT",
              headers: memberHeaders,
              body: JSON.stringify({ appId: "999999999", appSecret: SECRET }),
            })
          ).status,
        ).toBe(403);

        const removed = await call("DELETE");
        expect(removed.status).toBe(200);
        expect((await removed.json()).data.deleted).toBe(true);
        expect((await (await call("GET")).json()).data.configured).toBe(false);
      } finally {
        if (companyId) {
          await clearTenantConnection(companyId);
          await sql
            .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
            .execute(db);
          await db
            .deleteFrom("companies")
            .where("id", "=", companyId)
            .execute();
        }
        await db
          .deleteFrom("users")
          .where("id", "in", [owner.id, member.id])
          .execute();
      }
    },
    60_000,
  );
});
