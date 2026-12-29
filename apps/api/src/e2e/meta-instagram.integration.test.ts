import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { db, reconcileChannelSpineConcurrentIndexes } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { splitInstagramText } from "../channel-spine/providers/meta-messenger/transport.js";
import { hashPassword } from "../lib/password.js";
import { getPrivateMediaReference } from "../lib/storage.js";
import { aiOrchestratorService } from "../services/ai-agent/ai-orchestrator.service.js";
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
const IG_ID = "17841400000002020";
const IGSID = "9900000000008002";
const PAGE_TOKEN = "EAAPageTokenThatMustNeverLeaveTheServer";
const realFetch = globalThis.fetch;
const realSchedule = aiOrchestratorService.scheduleInboundMessage;

afterEach(() => {
  globalThis.fetch = realFetch;
  aiOrchestratorService.scheduleInboundMessage = realSchedule;
});

interface GraphCall {
  method: string;
  path: string;
  body: Record<string, string>;
}

/** Meta's Graph API, with one Page linked to an Instagram account. */
function fakeGraph(): GraphCall[] {
  const calls: GraphCall[] = [];
  let counter = 0;
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== "graph.facebook.com") return realFetch(input, init);
    const method = init?.method ?? "GET";
    const body = Object.fromEntries(
      new URLSearchParams(String(init?.body ?? "")),
    );
    if (method !== "GET") calls.push({ method, path: url.pathname, body });
    switch (url.pathname) {
      case "/oauth/access_token":
        return Response.json({ access_token: "user-token" });
      case "/me/accounts":
        return Response.json({
          data: [
            {
              id: PAGE_ID,
              name: "Meghna Shop Page",
              access_token: PAGE_TOKEN,
              ...(url.searchParams.get("fields")?.includes("instagram")
                ? {
                    instagram_business_account: {
                      id: IG_ID,
                      username: "meghnashop",
                      name: "Meghna Shop",
                    },
                  }
                : {}),
            },
            { id: "303", name: "No Instagram", access_token: "other" },
          ],
        });
      case `/${APP_ID}/subscriptions`:
        return Response.json(
          method === "GET" ? { data: [] } : { success: true },
        );
      case `/${PAGE_ID}/subscribed_apps`:
        return Response.json({ success: true });
      case `/${PAGE_ID}/messages`:
        counter += 1;
        return Response.json({ message_id: `ig_out_${counter}` });
      case `/${IGSID}`:
        return Response.json({ name: "Karim Mia", username: "karim" });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return calls;
}

async function drainOutbox(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    if ((await dispatchNextChannelOutbound()) === 0) return;
  }
}

describe("Instagram (e2e)", () => {
  integrationTest(
    "connects through a Page, receives, replies, and shares the Page with Messenger",
    async () => {
      const userId = crypto.randomUUID();
      const email = `e2e-instagram-${userId}@example.com`;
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
        const company = await createCompany({ name: "Instagram e2e" }, userId);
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
        const graph = fakeGraph();
        const asked: Array<{ channel?: string; content?: string | null }> = [];
        aiOrchestratorService.scheduleInboundMessage = (ctx) => {
          asked.push(ctx);
        };
        const call = async (method: string, path: string, body?: unknown) => {
          const res = await app.request(`/api${path}`, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          return { status: res.status, body: await res.json() };
        };
        const connect = async (channel: "messenger" | "instagram") => {
          const login = await call(
            "POST",
            `/channel-apps/meta/pages/login-url?channel=${channel}`,
          );
          const state = new URL(login.body.data.url).searchParams.get("state");
          const exchanged = await call(
            "POST",
            "/channel-apps/meta/pages/exchange",
            { code: `code-${channel}`, state },
          );
          expect(exchanged.status).toBe(200);
          expect(JSON.stringify(exchanged.body)).not.toContain(PAGE_TOKEN);
          const { pages, ticket, pagesWithoutInstagram } = exchanged.body.data;
          const connected = await call(
            "POST",
            "/channel-apps/meta/pages/connect",
            { ticket, pageIds: [pages[0].id] },
          );
          expect(connected.status).toBe(200);
          return { pages, pagesWithoutInstagram, ...connected.body.data };
        };

        // The same Page serves Messenger and Instagram, as two accounts.
        const messenger = await connect("messenger");
        const instagram = await connect("instagram");
        expect(instagram.pagesWithoutInstagram).toEqual(["No Instagram"]);
        expect(instagram.pages).toEqual([
          {
            id: IG_ID,
            name: "Meghna Shop",
            pictureUrl: null,
            connected: false,
            username: "meghnashop",
          },
        ]);
        expect(instagram.webhookWarning).toBeNull();
        expect(
          graph.find((g) => g.path === `/${APP_ID}/subscriptions`)?.body,
        ).toMatchObject({
          object: "instagram",
          callback_url: expect.stringContaining(webhookPath),
        });
        const accountId = instagram.results[0].channelAccountId as string;
        const messengerId = messenger.results[0].channelAccountId as string;
        expect(accountId).not.toBe(messengerId);
        const listed = (await call("GET", "/channel-accounts")).body
          .data as Array<Record<string, unknown>>;
        expect(listed.find((a) => a.id === accountId)).toMatchObject({
          channel: "instagram",
          username: "meghnashop",
          status: "connected",
        });
        const offered = (await call("GET", "/channel-accounts/providers")).body
          .data as Array<Record<string, unknown>>;
        expect(offered.find((p) => p.channel === "instagram")?.available).toBe(
          true,
        );

        const webhook = async (
          messaging: unknown,
          object = "instagram",
          id = IG_ID,
        ) => {
          const raw = JSON.stringify({
            object,
            entry: [{ id, messaging: [messaging] }],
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
        const fromCustomer = (message: unknown) => ({
          sender: { id: IGSID },
          recipient: { id: IG_ID },
          timestamp: Date.now(),
          message,
        });
        // As Instagram sends them: an echo does not say which app wrote it.
        const echo = (message: Record<string, unknown>) =>
          webhook({
            sender: { id: IG_ID },
            recipient: { id: IGSID },
            timestamp: Date.now(),
            message: { ...message, is_echo: true },
          });

        await webhook(fromCustomer({ mid: "ig_in_1", text: "Dam koto?" }));
        const inbound = await tenantDb
          .selectFrom("messages")
          .select(["id", "conversation_id", "contact_id", "channel_account_id"])
          .where("external_message_id", "=", "ig_in_1")
          .executeTakeFirstOrThrow();
        expect(inbound.channel_account_id).toBe(accountId);
        const contact = await tenantDb
          .selectFrom("contacts")
          .select("push_name")
          .where("id", "=", inbound.contact_id as string)
          .executeTakeFirstOrThrow();
        expect(contact.push_name).toBe("Karim Mia");
        expect(asked).toHaveLength(1);
        expect(asked[0]).toMatchObject({
          channel: "instagram",
          content: "Dam koto?",
        });

        const conversationId = inbound.conversation_id as string;
        const send = (body: Record<string, unknown>) =>
          app.request(`/api/conversations/${conversationId}/messages`, {
            method: "POST",
            headers: { ...headers, "idempotency-key": crypto.randomUUID() },
            body: JSON.stringify(body),
          });
        const outbound = () =>
          tenantDb
            .selectFrom("messages")
            .select(["external_message_id", "status", "content"])
            .where("conversation_id", "=", conversationId)
            .where("direction", "=", "outbound")
            .orderBy("timestamp")
            .execute();
        const paused = async () =>
          (
            await tenantDb
              .selectFrom("contact_tags")
              .innerJoin("tags", "tags.id", "contact_tags.tag_id")
              .select("tags.name")
              .where("contact_tags.contact_id", "=", inbound.contact_id)
              .execute()
          ).some((tag) => tag.name === "ai-paused");

        // The AI's reply. Its echo arrives before the send has finished, then
        // again after; neither may repeat it nor pass for a teammate.
        const long = "Size M ache, dam 500 taka. ".repeat(60).trim();
        await (
          aiOrchestratorService as unknown as {
            deliverChannelReply: (
              target: Record<string, string>,
              contactId: string,
              inboundMessageId: string,
              part: { content: string },
              index: number,
              db: unknown,
            ) => Promise<void>;
          }
        ).deliverChannelReply(
          {
            provider: "meta_cloud",
            companyId,
            channelAccountId: accountId,
            conversationId,
          },
          inbound.contact_id as string,
          inbound.id,
          { content: long },
          0,
          tenantDb,
        );
        const parts = splitInstagramText(long);
        expect(parts.length).toBe(2);
        await echo({ mid: "ig_out_1", text: parts[0] });
        await drainOutbox();
        await echo({ mid: "ig_out_1", text: parts[0] });
        await echo({ mid: "ig_out_2", text: parts[1] });
        expect(await outbound()).toEqual([
          { external_message_id: "ig_out_1", status: "sent", content: long },
        ]);
        expect(await paused()).toBe(false);
        const sends = graph.filter((g) => g.body.message);
        expect(sends.map((g) => g.path)).toEqual([
          `/${PAGE_ID}/messages`,
          `/${PAGE_ID}/messages`,
        ]);
        expect(JSON.parse(sends[0]?.body.recipient ?? "{}")).toEqual({
          id: IGSID,
        });

        // A file type Instagram refuses is refused here, and says which work.
        const webp = await send({
          messageType: "image",
          mediaUrl: getPrivateMediaReference(`media/${companyId}/photo.webp`),
        });
        expect(webp.status).toBe(400);
        expect(JSON.stringify(await webp.json())).toContain("jpg");

        // An agent's reply from the inbox.
        expect(
          (await send({ content: "Ji", messageType: "text" })).status,
        ).toBe(202);
        await drainOutbox();
        expect(await outbound()).toHaveLength(2);

        // A person answering in the Instagram app does show, and pauses the AI.
        await echo({ mid: "ig_phone", text: "Ami dekhchi" });
        expect((await outbound()).map((m) => m.content)).toEqual([
          long,
          "Ji",
          "Ami dekhchi",
        ]);
        expect(await paused()).toBe(true);

        // Unsent by the customer: gone from the inbox as well.
        await webhook(fromCustomer({ mid: "ig_in_1", is_deleted: true }));
        expect(
          (
            await tenantDb
              .selectFrom("messages")
              .select("deleted_by_sender")
              .where("id", "=", inbound.id)
              .executeTakeFirstOrThrow()
          ).deleted_by_sender,
        ).toBe(true);

        // Messenger on the same Page still works, in its own account.
        await webhook(
          {
            sender: { id: IGSID },
            recipient: { id: PAGE_ID },
            timestamp: Date.now(),
            message: { mid: "fb_in_1", text: "Hello" },
          },
          "page",
          PAGE_ID,
        );
        expect(
          (
            await tenantDb
              .selectFrom("messages")
              .select("channel_account_id")
              .where("external_message_id", "=", "fb_in_1")
              .executeTakeFirstOrThrow()
          ).channel_account_id,
        ).toBe(messengerId);

        // Pausing Instagram must not cut Messenger off the shared Page; only
        // the last account using the Page unsubscribes it.
        const unsubscribed = () =>
          graph.filter((g) => g.method === "DELETE").length;
        expect(
          (await call("POST", `/channel-accounts/${accountId}/disconnect`))
            .status,
        ).toBe(200);
        expect(unsubscribed()).toBe(0);
        await webhook(fromCustomer({ mid: "ig_paused", text: "Achen?" }));
        expect(
          await tenantDb
            .selectFrom("messages")
            .select("id")
            .where("external_message_id", "=", "ig_paused")
            .execute(),
        ).toEqual([]);
        expect(
          (await call("POST", `/channel-accounts/${accountId}/resume`)).status,
        ).toBe(200);
        expect(
          (await call("DELETE", `/channel-accounts/${messengerId}`)).status,
        ).toBe(200);
        expect(unsubscribed()).toBe(0);
        expect(
          (await call("DELETE", `/channel-accounts/${accountId}`)).status,
        ).toBe(200);
        expect(unsubscribed()).toBe(1);

        // Linked again, the account comes back with its conversations.
        const again = await connect("instagram");
        expect(again.results[0].channelAccountId).toBe(accountId);
        expect(await outbound()).toHaveLength(3);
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
