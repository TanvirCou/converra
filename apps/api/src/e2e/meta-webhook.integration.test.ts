import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { db, reconcileChannelSpineConcurrentIndexes } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { aiOrchestratorService } from "../services/ai-agent/ai-orchestrator.service.js";
import { dispatchNextChannelAttachmentFetch } from "../services/channel-attachment-fetch.service.js";
import { storeChannelCredential } from "../services/channel-credential.service.js";
import { createCompany } from "../services/company/core.js";
import {
  clearTenantConnection,
  getSchemaName,
  getTenantConnection,
} from "../services/tenant.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

const PASSWORD = "Correct-Horse-123!";
const APP_ID = "123456789012345";
const APP_SECRET = "abcdef0123456789abcdef0123456789";
const PAGE_ID = "1010";
const PSID = "7001";
const realFetch = globalThis.fetch;
const realSchedule = aiOrchestratorService.scheduleInboundMessage;
// A tiny valid PNG, as Meta's CDN would serve a photo.
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  ),
);

afterEach(() => {
  globalThis.fetch = realFetch;
  aiOrchestratorService.scheduleInboundMessage = realSchedule;
});

/** Meta's Graph API, answering only the customer profile lookup. */
function fakeGraph(): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname.endsWith("fbcdn.net")) {
      return new Response(PNG, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }
    if (url.hostname !== "graph.facebook.com") return realFetch(input, init);
    asked.push(url.pathname);
    if (url.pathname === `/${PSID}`) {
      return new Response(
        JSON.stringify({ first_name: "Rahim", last_name: "Uddin" }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return asked;
}

function signed(body: unknown, secret = APP_SECRET) {
  const raw = JSON.stringify(body);
  return {
    raw,
    signature: `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`,
  };
}

const pageEvent = (...messaging: unknown[]) => ({
  object: "page",
  entry: [{ id: PAGE_ID, time: Date.now(), messaging }],
});

describe("Messenger webhook (e2e)", () => {
  integrationTest(
    "verifies, checks signatures, and brings messages into the inbox",
    async () => {
      const userId = crypto.randomUUID();
      const email = `e2e-meta-webhook-${userId}@example.com`;
      let companyId: string | undefined;
      try {
        await db
          .insertInto("users")
          .values({
            id: userId,
            email,
            name: "Webhook owner",
            password_hash: await hashPassword(PASSWORD),
            email_verified_at: new Date(),
          })
          .execute();
        const company = await createCompany({ name: "Webhook e2e" }, userId);
        companyId = company.id;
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
            created_by: userId,
            updated_by: userId,
          })
          .execute();

        const login = await app.request("/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password: PASSWORD }),
        });
        const accessToken = (
          (await login.json()) as { tokens: { accessToken: string } }
        ).tokens.accessToken;
        const saved = await app.request("/api/channel-apps/meta", {
          method: "PUT",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "x-company-id": companyId,
            "content-type": "application/json",
          },
          body: JSON.stringify({ appId: APP_ID, appSecret: APP_SECRET }),
        });
        const settings = (await saved.json()).data as {
          webhookUrl: string;
          verifyToken: string;
        };
        const path = new URL(settings.webhookUrl).pathname;

        // A connected Page, as the connect flow leaves it.
        const tenantDb = getTenantConnection(companyId);
        const accountId = crypto.randomUUID();
        await tenantDb
          .insertInto("channel_accounts")
          .values({
            id: accountId,
            channel: "messenger",
            provider: "meta_cloud",
            display_name: "Meghna Shop",
            external_account_id: PAGE_ID,
            external_scope_id: "facebook-page",
            status: "connected",
            provider_status: null,
            capabilities_revision: "meta-messenger:v1",
            provider_metadata: {},
            legacy_whatsapp_connection_id: null,
            connected_by: userId,
            connected_at: new Date(),
            last_sync_at: null,
            archived_at: null,
          })
          .execute();
        await storeChannelCredential(
          tenantDb,
          companyId,
          accountId,
          "meta_page_access_token",
          "page-token",
        );

        // GET: Meta's callback check.
        const verify = (token: string) =>
          app.request(
            `${path}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=4242`,
          );
        const ok = await verify(settings.verifyToken);
        expect(ok.status).toBe(200);
        expect(await ok.text()).toBe("4242");
        expect((await verify("wrong-token")).status).toBe(403);
        expect(
          (
            await app.request(
              `/api/channel-ingress/meta_cloud/${"x".repeat(43)}?hub.mode=subscribe&hub.verify_token=a&hub.challenge=1`,
            )
          ).status,
        ).toBe(404);

        const post = (body: unknown, secret?: string) => {
          const { raw, signature } = signed(body, secret);
          return app.request(path, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-hub-signature-256": signature,
            },
            body: raw,
          });
        };

        const text = pageEvent({
          sender: { id: PSID },
          recipient: { id: PAGE_ID },
          timestamp: Date.now(),
          message: { mid: "m_text_1", text: "Dam koto?" },
        });
        // A body signed with anything but the app secret is refused.
        expect((await post(text, "not-the-secret")).status).toBe(401);
        expect(
          (
            await app.request(path, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(text),
            })
          ).status,
        ).toBe(401);

        const graph = fakeGraph();
        // What the AI is asked to answer, without running a real model.
        const askedAi: Array<{
          rawMessageId?: string;
          messageType?: string;
          mediaUrl?: string | null;
        }> = [];
        aiOrchestratorService.scheduleInboundMessage = (ctx) => {
          askedAi.push(ctx);
        };
        expect((await post(text)).status).toBe(200);
        // Meta resends on timeouts; the second copy changes nothing.
        expect((await post(text)).status).toBe(200);

        const messages = await tenantDb
          .selectFrom("messages")
          .select([
            "external_message_id",
            "content",
            "direction",
            "conversation_id",
            "contact_id",
          ])
          .where("channel_account_id", "=", accountId)
          .execute();
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
          external_message_id: "m_text_1",
          content: "Dam koto?",
          direction: "inbound",
        });
        expect(messages[0]?.conversation_id).toBeTruthy();
        const endpoint = await tenantDb
          .selectFrom("contact_endpoints")
          .select(["display_name", "identity_scope"])
          .where("external_id", "=", PSID)
          .executeTakeFirstOrThrow();
        expect(endpoint).toEqual({
          display_name: "Rahim Uddin",
          identity_scope: `facebook-psid:${PAGE_ID}`,
        });
        // The name is asked once, then reused.
        expect(graph.filter((p) => p === `/${PSID}`)).toHaveLength(1);

        // A teammate replying from Meta Business Suite shows as outbound;
        // an echo of this workspace's own app is skipped.
        expect(
          (
            await post(
              pageEvent(
                {
                  sender: { id: PAGE_ID },
                  recipient: { id: PSID },
                  timestamp: Date.now(),
                  message: {
                    mid: "m_echo_inbox",
                    text: "500 taka",
                    is_echo: true,
                    app_id: 263902037430900,
                  },
                },
                {
                  sender: { id: PAGE_ID },
                  recipient: { id: PSID },
                  timestamp: Date.now(),
                  message: {
                    mid: "m_echo_ours",
                    text: "ours",
                    is_echo: true,
                    app_id: Number(APP_ID),
                  },
                },
                // A reaction to a message we never saw must not break the rest.
                {
                  sender: { id: PSID },
                  recipient: { id: PAGE_ID },
                  timestamp: Date.now(),
                  reaction: { mid: "m_unknown", action: "react", emoji: "😍" },
                },
                {
                  sender: { id: PSID },
                  recipient: { id: PAGE_ID },
                  timestamp: Date.now(),
                  message: {
                    mid: "m_photo",
                    attachments: [
                      {
                        type: "image",
                        payload: { url: "https://scontent.xx.fbcdn.net/p.jpg" },
                      },
                    ],
                  },
                },
              ),
            )
          ).status,
        ).toBe(200);

        // The teammate's reply from the Page inbox paused the AI for them.
        const paused = await tenantDb
          .selectFrom("contact_tags")
          .innerJoin("tags", "tags.id", "contact_tags.tag_id")
          .innerJoin(
            "contact_endpoints",
            "contact_endpoints.contact_id",
            "contact_tags.contact_id",
          )
          .select("tags.name")
          .where("contact_endpoints.external_id", "=", PSID)
          .execute();
        expect(paused.map((row) => row.name)).toContain("ai-paused");

        const after = await tenantDb
          .selectFrom("messages")
          .select(["external_message_id", "direction", "id"])
          .where("channel_account_id", "=", accountId)
          .orderBy("external_message_id")
          .execute();
        expect(after.map((m) => [m.external_message_id, m.direction])).toEqual([
          ["m_echo_inbox", "outbound"],
          ["m_photo", "inbound"],
          ["m_text_1", "inbound"],
        ]);
        const photo = after.find((m) => m.external_message_id === "m_photo");
        const attachment = await tenantDb
          .selectFrom("message_attachments")
          .select(["status", "provider_attachment_id"])
          .where("message_id", "=", photo?.id as string)
          .executeTakeFirstOrThrow();
        expect(attachment).toEqual({
          status: "pending",
          provider_attachment_id: "https://scontent.xx.fbcdn.net/p.jpg",
        });

        // Text is answered at once; the photo waits for its file.
        expect(askedAi.map((ctx) => ctx.rawMessageId)).toContain("m_text_1");
        expect(askedAi.map((ctx) => ctx.rawMessageId)).not.toContain("m_photo");
        for (let i = 0; i < 10; i++) {
          if ((await dispatchNextChannelAttachmentFetch()) === 0) break;
        }
        const stored = await tenantDb
          .selectFrom("message_attachments")
          .select("status")
          .where("message_id", "=", photo?.id as string)
          .executeTakeFirstOrThrow();
        expect(stored.status).toBe("available");
        const photoAsk = askedAi.find((ctx) => ctx.rawMessageId === "m_photo");
        expect(photoAsk?.messageType).toBe("image");
        expect(photoAsk?.mediaUrl).toBeTruthy();

        // Events for a Page this workspace has not connected are dropped.
        expect(
          (
            await post({
              object: "page",
              entry: [
                {
                  id: "9999",
                  messaging: [
                    {
                      sender: { id: "1" },
                      recipient: { id: "9999" },
                      message: { mid: "m_other", text: "hi" },
                    },
                  ],
                },
              ],
            })
          ).status,
        ).toBe(200);
        const count = await tenantDb
          .selectFrom("messages")
          .select((eb) => eb.fn.countAll<string>().as("n"))
          .where("external_message_id", "=", "m_other")
          .executeTakeFirstOrThrow();
        expect(Number(count.n)).toBe(0);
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
        await db.deleteFrom("users").where("id", "=", userId).execute();
      }
    },
    120_000,
  );
});
