import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { db, reconcileChannelSpineConcurrentIndexes } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { env } from "../lib/env.js";
import { hashPassword } from "../lib/password.js";
import { aiOrchestratorService } from "../services/ai-agent/ai-orchestrator.service.js";
import { SYSTEM_AI_USER_ID } from "../services/ai-agent/constants.js";
import { handoffService } from "../services/ai-agent/conversation/handoff.service.js";
import { storeChannelCredential } from "../services/channel-credential.service.js";
import { dispatchNextChannelOutbound } from "../services/channel-outbound.service.js";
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
const PAGE_ID = "2020";
const PSID = "8002";
const realFetch = globalThis.fetch;
const realSchedule = aiOrchestratorService.scheduleInboundMessage;

afterEach(() => {
  globalThis.fetch = realFetch;
  aiOrchestratorService.scheduleInboundMessage = realSchedule;
});

interface GraphSend {
  path: string;
  body: Record<string, string>;
}

/** Meta's Graph API: names customers and accepts Page messages. */
function fakeGraph(): GraphSend[] {
  const sends: GraphSend[] = [];
  let counter = 0;
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== "graph.facebook.com") return realFetch(input, init);
    if (url.pathname === `/${PAGE_ID}/messages`) {
      const body = Object.fromEntries(new URLSearchParams(String(init?.body)));
      sends.push({ path: url.pathname, body });
      if (body.sender_action) return Response.json({ recipient_id: PSID });
      counter += 1;
      return Response.json({
        recipient_id: PSID,
        message_id: `m_out_${counter}`,
      });
    }
    if (url.pathname === `/${PSID}`) {
      return Response.json({ first_name: "Karim", last_name: "Mia" });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return sends;
}

async function drainOutbox(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    if ((await dispatchNextChannelOutbound()) === 0) return;
  }
}

describe("Replying on Messenger (e2e)", () => {
  integrationTest(
    "an agent and the AI reply inside 24 hours; outside it the send is refused",
    async () => {
      const userId = crypto.randomUUID();
      const email = `e2e-meta-send-${userId}@example.com`;
      let companyId: string | undefined;
      try {
        await db
          .insertInto("users")
          .values({
            id: userId,
            email,
            name: "Send owner",
            password_hash: await hashPassword(PASSWORD),
            email_verified_at: new Date(),
          })
          .execute();
        const company = await createCompany({ name: "Send e2e" }, userId);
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
        const headers = {
          authorization: `Bearer ${accessToken}`,
          "x-company-id": companyId,
          "content-type": "application/json",
        };
        const saved = await app.request("/api/channel-apps/meta", {
          method: "PUT",
          headers,
          body: JSON.stringify({ appId: APP_ID, appSecret: APP_SECRET }),
        });
        const webhookPath = new URL(
          ((await saved.json()).data as { webhookUrl: string }).webhookUrl,
        ).pathname;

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

        const graph = fakeGraph();
        // The AI's own pipeline would call a real model; this test drives
        // the Messenger delivery step directly instead.
        aiOrchestratorService.scheduleInboundMessage = () => {};
        const webhook = async (messaging: unknown) => {
          const raw = JSON.stringify({
            object: "page",
            entry: [{ id: PAGE_ID, messaging: [messaging] }],
          });
          const res = await app.request(webhookPath, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(raw).digest("hex")}`,
            },
            body: raw,
          });
          expect(res.status).toBe(200);
        };
        await webhook({
          sender: { id: PSID },
          recipient: { id: PAGE_ID },
          timestamp: Date.now(),
          message: { mid: "m_in_1", text: "Dam koto?" },
        });
        const inbound = await tenantDb
          .selectFrom("messages")
          .select(["id", "conversation_id", "contact_id"])
          .where("external_message_id", "=", "m_in_1")
          .executeTakeFirstOrThrow();
        const conversationId = inbound.conversation_id as string;

        // The agent replies from the inbox.
        const send = (content: string) =>
          app.request(`/api/conversations/${conversationId}/messages`, {
            method: "POST",
            headers: { ...headers, "idempotency-key": crypto.randomUUID() },
            body: JSON.stringify({ content, messageType: "text" }),
          });
        const sent = await send("Ji, 500 taka");
        expect(sent.status).toBeLessThan(300);
        await drainOutbox();

        const replies = () =>
          tenantDb
            .selectFrom("messages")
            .select([
              "external_message_id",
              "status",
              "content",
              "sent_by_user_id",
            ])
            .where("conversation_id", "=", conversationId)
            .where("direction", "=", "outbound")
            .orderBy("timestamp")
            .execute();
        expect(await replies()).toMatchObject([
          {
            external_message_id: "m_out_1",
            status: "sent",
            content: "Ji, 500 taka",
            sent_by_user_id: userId,
          },
        ]);
        const textSend = graph.find((call) => call.body.message);
        expect(JSON.parse(textSend?.body.recipient ?? "{}")).toEqual({
          id: PSID,
        });
        expect(JSON.parse(textSend?.body.message ?? "{}")).toEqual({
          text: "Ji, 500 taka",
        });
        expect(textSend?.body.messaging_type).toBe("RESPONSE");

        // Meta echoes our own send back; it must not appear twice.
        await webhook({
          sender: { id: PAGE_ID },
          recipient: { id: PSID },
          timestamp: Date.now(),
          message: {
            mid: "m_out_1",
            text: "Ji, 500 taka",
            is_echo: true,
            app_id: Number(APP_ID),
          },
        });
        expect(await replies()).toHaveLength(1);

        // The AI answers the same way, as the AI.
        const deliver = (
          aiOrchestratorService as unknown as {
            deliverChannelReply: (
              target: {
                provider: "meta_cloud";
                companyId: string;
                channelAccountId: string;
                conversationId: string;
              },
              contactId: string,
              inboundMessageId: string,
              part: {
                content: string;
                picture?: { reference: string; url: string };
              },
              index: number,
              db: unknown,
            ) => Promise<void>;
          }
        ).deliverChannelReply.bind(aiOrchestratorService);
        const target = {
          provider: "meta_cloud" as const,
          companyId,
          channelAccountId: accountId,
          conversationId,
        };
        await deliver(
          target,
          inbound.contact_id as string,
          inbound.id,
          { content: "Assalamu alaikum! Size M ache." },
          0,
          tenantDb,
        );
        await drainOutbox();
        const afterAi = await replies();
        expect(afterAi).toHaveLength(2);
        expect(afterAi[1]).toMatchObject({
          external_message_id: "m_out_2",
          status: "sent",
          sent_by_user_id: SYSTEM_AI_USER_ID,
        });

        // The customer asks for a person: the AI stops, the team is told, and
        // the customer hears so on Messenger, not only on WhatsApp.
        const escalation = await handoffService.executeEscalation({
          companyId,
          contactId: inbound.contact_id as string,
          reason: "human_requested",
          customerHandoverText: "Ekjon team member apnar sathe jogajog korben.",
          language: "banglish",
          connectionId: accountId,
          contactJid: PSID,
          providedDb: tenantDb,
          channelTarget: {
            companyId,
            channelAccountId: accountId,
            conversationId,
            inboundMessageId: inbound.id,
          },
        });
        expect(escalation.handoverSent).toBe(true);
        expect(escalation.appliedTags).toContain("ai-paused");
        await drainOutbox();
        const afterHandoff = await replies();
        expect(afterHandoff).toHaveLength(3);
        expect(afterHandoff[2]).toMatchObject({
          content: "Ekjon team member apnar sathe jogajog korben.",
          status: "sent",
          sent_by_user_id: SYSTEM_AI_USER_ID,
        });

        // A product picture: Messenger has no captions, so the name and price
        // follow it. The same customer message gets it once.
        const reference = `s3://${env.S3_BUCKET}/media/${companyId}/tea.jpg`;
        const before = graph.length;
        await deliver(
          target,
          inbound.contact_id as string,
          inbound.id,
          {
            content: "Tea\n৳210 / pack",
            picture: { reference, url: "https://files.example/tea.jpg" },
          },
          1,
          tenantDb,
        );
        await drainOutbox();
        const afterPicture = await replies();
        expect(afterPicture).toHaveLength(4);
        expect(afterPicture[3]).toMatchObject({
          content: "Tea\n৳210 / pack",
          status: "sent",
        });
        const pictureSends = graph
          .slice(before)
          .flatMap(({ body }) =>
            body.message ? [JSON.parse(body.message)] : [],
          );
        expect(pictureSends).toHaveLength(2);
        expect(pictureSends[0].attachment.type).toBe("image");
        expect(pictureSends[0].attachment.payload.url).toContain("/tea.jpg");
        expect(pictureSends[1].text).toBe("Tea\n৳210 / pack");

        // Two days later the window is closed: the send is refused, and why.
        await tenantDb
          .updateTable("messages")
          .set({ timestamp: new Date(Date.now() - 2 * 24 * 3600_000) })
          .where("id", "=", inbound.id)
          .execute();
        const late = await send("Ar kichu lagbe?");
        expect(late.status).toBe(400);
        expect(JSON.stringify(await late.json())).toContain("24 hours");
        expect(await replies()).toHaveLength(4);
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
