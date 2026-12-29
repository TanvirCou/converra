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
let sales: string;
let support: string;

async function createOwner(label: string): Promise<Session> {
  const userId = crypto.randomUUID();
  const email = `rules-${label}-${userId}@example.com`;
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
  const company = await createCompany({ name: `Rules ${label}` }, userId);
  return { userId, companyId: company.id, token: body.tokens.accessToken };
}

const addLine = async (session: Session, name: string) =>
  (
    await getTenantConnection(session.companyId)
      .insertInto("whatsapp_connections")
      .values({ name })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;

async function call(
  method: string,
  path: string,
  body?: object,
  companyId = a.companyId,
) {
  const response = await app.request(`/api/ai-agent/connections/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${a.token}`,
      "content-type": "application/json",
      "x-company-id": companyId,
    },
    body: body && JSON.stringify(body),
  });
  const json = (await response.json()) as { data?: unknown };
  return { status: response.status, data: json.data as never };
}

const followed = (session: Session, line: string) =>
  merchantKnowledgeService.buildPromptContext(session.companyId, line);

const ownRules = async () =>
  Object.fromEntries(
    (await merchantKnowledgeService.listAllConnectionSettings(a.companyId)).map(
      (line) => [line.connectionName, line.hasOwnRules],
    ),
  );

describe("AI rules for all lines", () => {
  beforeAll(async () => {
    if (!enabled) return;
    a = await createOwner("a");
    b = await createOwner("b");
    sales = await addLine(a, "Sales");
    support = await addLine(a, "Support");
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

  integrationTest("reach every line without its own", async () => {
    const saved = await call("PUT", "all/settings", {
      personaName: "Rina",
      customInstructions: "Be brief.",
      insideDhakaFee: 70,
      outsideDhakaAdvanceRequired: false,
      faqs: [{ question: "Open?", answer: "Yes." }],
      storeName: "",
    });
    expect(saved.status).toBe(200);
    for (const [line, storeName] of [
      [sales, "Sales"],
      [support, "Support"],
    ] as const) {
      // Without a shared store name each line goes by its own.
      expect(await followed(a, line)).toMatchObject({
        personaName: "Rina",
        customInstructions: "Be brief.",
        insideDhakaFee: 70,
        outsideDhakaAdvanceRequired: false,
        faqs: [{ question: "Open?", answer: "Yes." }],
        storeName,
      });
    }
    // A line linked later follows them as well.
    const later = await addLine(a, "Later");
    expect((await followed(a, later)).personaName).toBe("Rina");
    expect(await ownRules()).toEqual({
      Sales: false,
      Support: false,
      Later: false,
    });
    // Another workspace does not.
    const other = await addLine(b, "Other");
    expect((await followed(b, other)).personaName).toBe("Maya");
  });

  integrationTest("a line can have its own, and give them up", async () => {
    expect(
      (await call("PUT", `${sales}/settings`, { personaName: "Karim" })).status,
    ).toBe(200);
    await call("PUT", "all/settings", { personaName: "Mitu", enabled: false });
    // The rest of the line's rules stay what they were when it got its own.
    expect(await followed(a, sales)).toMatchObject({
      personaName: "Karim",
      insideDhakaFee: 70,
    });
    const settings = (line: string) =>
      merchantKnowledgeService.getConnectionSettings(a.companyId, line);
    expect(await settings(sales)).toMatchObject({ enabled: true });
    expect(await settings(support)).toMatchObject({
      enabled: false,
      personaName: "Mitu",
    });
    expect(await ownRules()).toMatchObject({ Sales: true, Support: false });

    expect((await call("DELETE", `${sales}/settings`)).status).toBe(200);
    expect(await settings(sales)).toMatchObject({
      enabled: false,
      personaName: "Mitu",
    });
  });

  integrationTest("can replace every line's own", async () => {
    for (const line of [sales, support]) {
      await call("PUT", `${line}/settings`, { personaName: "Own" });
    }
    expect(await ownRules()).toMatchObject({ Sales: true, Support: true });
    expect((await call("DELETE", "own-settings")).status).toBe(200);
    expect(await ownRules()).toMatchObject({ Sales: false, Support: false });
    // The shared rules themselves are still there.
    expect((await followed(a, sales)).personaName).toBe("Mitu");
  });

  integrationTest("stay inside their workspace", async () => {
    for (const [method, path] of [
      ["GET", "all/settings"],
      ["PUT", "all/settings"],
      ["DELETE", "own-settings"],
    ] as const) {
      const body = method === "PUT" ? { personaName: "X" } : undefined;
      const { status } = await call(method, path, body, b.companyId);
      expect(status).toBe(403);
    }
    expect(
      (await call("DELETE", `${crypto.randomUUID()}/settings`)).status,
    ).toBe(404);
  });
});
