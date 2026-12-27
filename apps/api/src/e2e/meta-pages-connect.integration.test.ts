import { afterEach, describe, expect, test } from "bun:test";
import { db, reconcileChannelSpineConcurrentIndexes } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { createCompany } from "../services/company/core.js";
import {
  clearTenantConnection,
  getSchemaName,
  getTenantConnection,
} from "../services/tenant.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

const PASSWORD = "Correct-Horse-123!";
const PAGE_TOKEN = "EAAPageTokenThatMustNeverLeaveTheServer123";
const realFetch = globalThis.fetch;

interface GraphCall {
  method: string;
  path: string;
}

/** Stands in for graph.facebook.com; every other request goes through. */
function fakeFacebook(): GraphCall[] {
  const calls: GraphCall[] = [];
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== "graph.facebook.com") return realFetch(input, init);
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname });
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200 });
    if (url.pathname === "/oauth/access_token") {
      return json({
        access_token: url.searchParams.get("code")
          ? "short-user-token"
          : "long-user-token",
      });
    }
    if (url.pathname === "/me/accounts") {
      return json({
        data: [
          { id: "101", name: "Meghna Shop", access_token: PAGE_TOKEN },
          { id: "202", name: "Second Page", access_token: `${PAGE_TOKEN}2` },
        ],
      });
    }
    if (url.pathname.endsWith("/subscribed_apps"))
      return json({ success: true });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function createUser(label: string) {
  const id = crypto.randomUUID();
  const email = `e2e-meta-pages-${label}-${id}@example.com`;
  await db
    .insertInto("users")
    .values({
      id,
      email,
      name: `Pages ${label}`,
      password_hash: await hashPassword(PASSWORD),
      email_verified_at: new Date(),
    })
    .execute();
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { tokens: { accessToken: string } };
  return { id, token: body.tokens.accessToken };
}

describe("Connecting Facebook Pages (e2e)", () => {
  integrationTest(
    "login link, code exchange, connect, pause, resume and remove",
    async () => {
      const owner = await createUser("owner");
      const other = await createUser("other");
      let companyId: string | undefined;
      try {
        const company = await createCompany({ name: "Pages e2e" }, owner.id);
        companyId = company.id;
        await db
          .insertInto("company_members")
          .values({ company_id: companyId, user_id: other.id, role: "admin" })
          .execute();
        await reconcileChannelSpineConcurrentIndexes(
          db,
          getSchemaName(companyId),
        );
        const stamp = `e2e:${Date.now()}`;
        await db
          .insertInto("channel_spine_workspace_flags")
          .values({
            company_id: companyId,
            dual_write_enabled: true,
            dual_write_revision: stamp,
            shadow_normalization_enabled: true,
            shadow_normalization_revision: stamp,
            neutral_reads_enabled: true,
            neutral_read_revision: stamp,
            write_authority: "neutral",
            write_authority_revision: stamp,
            enabled_providers: sql<string[]>`${["meta_cloud"]}::text[]`,
            provider_enable_revision: stamp,
            revision: "1",
            created_by: owner.id,
            updated_by: owner.id,
          })
          .execute();

        const as = (token: string) => ({
          authorization: `Bearer ${token}`,
          "x-company-id": companyId as string,
          "content-type": "application/json",
        });
        const call = (
          token: string,
          method: string,
          path: string,
          body?: unknown,
        ) =>
          app.request(`/api${path}`, {
            method,
            headers: as(token),
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });

        // Without the app saved there is nothing to log in to.
        expect(
          (
            await call(
              owner.token,
              "POST",
              "/channel-apps/meta/pages/login-url",
            )
          ).status,
        ).toBe(409);

        expect(
          (
            await call(owner.token, "PUT", "/channel-apps/meta", {
              appId: "123456789012345",
              appSecret: "abcdef0123456789abcdef0123456789",
            })
          ).status,
        ).toBe(200);
        const settings = (
          await (await call(owner.token, "GET", "/channel-apps/meta")).json()
        ).data;
        expect(settings.pagesUnavailableReason).toBeNull();
        expect(settings.oauthRedirectUrl).toMatch(/\/oauth\/meta\/callback$/);

        const providers = (
          await (
            await call(owner.token, "GET", "/channel-accounts/providers")
          ).json()
        ).data as Array<{ provider: string; available: boolean }>;
        expect(
          providers.find((p) => p.provider === "meta_cloud")?.available,
        ).toBe(true);

        const login = (
          await (
            await call(
              owner.token,
              "POST",
              "/channel-apps/meta/pages/login-url",
            )
          ).json()
        ).data as { url: string };
        const loginUrl = new URL(login.url);
        expect(loginUrl.searchParams.get("client_id")).toBe("123456789012345");
        expect(loginUrl.searchParams.get("redirect_uri")).toBe(
          settings.oauthRedirectUrl,
        );
        const state = loginUrl.searchParams.get("state") as string;

        const graph = fakeFacebook();

        // Another admin cannot use someone else's login.
        expect(
          (
            await call(
              other.token,
              "POST",
              "/channel-apps/meta/pages/exchange",
              {
                code: "fb-code",
                state,
              },
            )
          ).status,
        ).toBe(400);

        const exchanged = await call(
          owner.token,
          "POST",
          "/channel-apps/meta/pages/exchange",
          { code: "fb-code", state },
        );
        expect(exchanged.status).toBe(200);
        const exchangedText = await exchanged.text();
        expect(exchangedText).not.toContain(PAGE_TOKEN);
        const { pages, ticket } = JSON.parse(exchangedText).data as {
          pages: Array<{ id: string; name: string; connected: boolean }>;
          ticket: string;
        };
        expect(pages.map((p) => [p.id, p.connected])).toEqual([
          ["101", false],
          ["202", false],
        ]);

        // A Page that was not shared in the login cannot be smuggled in.
        expect(
          (
            await call(
              owner.token,
              "POST",
              "/channel-apps/meta/pages/connect",
              {
                ticket,
                pageIds: ["999"],
              },
            )
          ).status,
        ).toBe(400);
        // Nor can another admin replay this user's ticket.
        expect(
          (
            await call(
              other.token,
              "POST",
              "/channel-apps/meta/pages/connect",
              {
                ticket,
                pageIds: ["101"],
              },
            )
          ).status,
        ).toBe(400);

        const connected = await call(
          owner.token,
          "POST",
          "/channel-apps/meta/pages/connect",
          { ticket, pageIds: ["101"] },
        );
        expect(connected.status).toBe(200);
        const [result] = (await connected.json()).data.results;
        expect(result).toMatchObject({
          pageId: "101",
          name: "Meghna Shop",
          status: "connected",
        });
        expect(graph).toContainEqual({
          method: "POST",
          path: "/101/subscribed_apps",
        });

        const tenantDb = getTenantConnection(companyId);
        const account = await tenantDb
          .selectFrom("channel_accounts")
          .selectAll()
          .where("id", "=", result.channelAccountId)
          .executeTakeFirstOrThrow();
        expect(account).toMatchObject({
          channel: "messenger",
          provider: "meta_cloud",
          external_account_id: "101",
          status: "connected",
        });
        const credential = await tenantDb
          .selectFrom("channel_account_credentials")
          .selectAll()
          .where("channel_account_id", "=", account.id)
          .executeTakeFirstOrThrow();
        expect(credential.credential_kind).toBe("meta_page_access_token");
        expect(
          Buffer.from(credential.encrypted_value).toString("utf8"),
        ).not.toContain(PAGE_TOKEN);

        const listed = (
          await (await call(owner.token, "GET", "/channel-accounts")).json()
        ).data as Array<{ id: string; channel: string }>;
        expect(listed.find((a) => a.id === account.id)?.channel).toBe(
          "messenger",
        );

        // The app cannot be removed while a Page depends on it.
        expect(
          (await call(owner.token, "DELETE", "/channel-apps/meta")).status,
        ).toBe(409);

        expect(
          (
            await call(
              owner.token,
              "POST",
              `/channel-accounts/${account.id}/disconnect`,
            )
          ).status,
        ).toBe(200);
        expect(graph).toContainEqual({
          method: "DELETE",
          path: "/101/subscribed_apps",
        });
        expect(
          (
            await tenantDb
              .selectFrom("channel_accounts")
              .select("status")
              .where("id", "=", account.id)
              .executeTakeFirstOrThrow()
          ).status,
        ).toBe("disabled");

        expect(
          (
            await call(
              owner.token,
              "POST",
              `/channel-accounts/${account.id}/resume`,
            )
          ).status,
        ).toBe(200);
        expect(
          (
            await tenantDb
              .selectFrom("channel_accounts")
              .select("status")
              .where("id", "=", account.id)
              .executeTakeFirstOrThrow()
          ).status,
        ).toBe("connected");

        const removed = await call(
          owner.token,
          "DELETE",
          `/channel-accounts/${account.id}`,
        );
        expect(removed.status).toBe(200);
        expect((await removed.json()).webhookRemoved).toBe(true);
        expect(
          await tenantDb
            .selectFrom("channel_account_credentials")
            .select("credential_kind")
            .where("channel_account_id", "=", account.id)
            .execute(),
        ).toEqual([]);

        // Connected again, it is the same account rather than a second one.
        const again = await call(
          owner.token,
          "POST",
          "/channel-apps/meta/pages/connect",
          { ticket, pageIds: ["101"] },
        );
        expect((await again.json()).data.results[0]).toMatchObject({
          channelAccountId: account.id,
          status: "connected",
        });
        expect(
          await tenantDb
            .selectFrom("channel_accounts")
            .select(["id", "status", "archived_at"])
            .execute(),
        ).toEqual([{ id: account.id, status: "connected", archived_at: null }]);
        expect(
          (await call(owner.token, "DELETE", `/channel-accounts/${account.id}`))
            .status,
        ).toBe(200);

        // With the Page gone, the app can be removed.
        expect(
          (await call(owner.token, "DELETE", "/channel-apps/meta")).status,
        ).toBe(200);

        const audit = await sql<{ action: string; details: unknown }>`
          SELECT action, details FROM ${sql.raw(`"${getSchemaName(companyId)}".audit_logs`)}
          WHERE action = 'meta_pages.connected'
        `.execute(db);
        expect(audit.rows).toHaveLength(2);
        expect(JSON.stringify(audit.rows)).not.toContain(PAGE_TOKEN);
      } finally {
        globalThis.fetch = realFetch;
        if (companyId) {
          await db
            .deleteFrom("channel_spine_workspace_flags")
            .where("company_id", "=", companyId)
            .execute();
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
          .where("id", "in", [owner.id, other.id])
          .execute();
      }
    },
    120_000,
  );
});
