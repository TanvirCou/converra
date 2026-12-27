import { afterEach, describe, expect, test } from "bun:test";
import { db, reconcileChannelSpineConcurrentIndexes } from "@converra/database";
import { sql } from "kysely";
import { app } from "../app.js";
import { hashPassword } from "../lib/password.js";
import { aiOrchestratorService } from "../services/ai-agent/ai-orchestrator.service.js";
import { SYSTEM_AI_USER_ID } from "../services/ai-agent/constants.js";
import type {
  ChatMessage,
  GeminiClient,
} from "../services/ai-agent/gemini/gemini.client.js";
import type { VisionService } from "../services/ai-agent/gemini/vision.service.js";
import { merchantKnowledgeService } from "../services/ai-agent/merchant-knowledge.service.js";
import { dispatchNextChannelAttachmentFetch } from "../services/channel-attachment-fetch.service.js";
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
const BOT_TOKEN = `123456789:${"A".repeat(35)}`;
const CUSTOMER = { id: 7001, is_bot: false, first_name: "Karim" };
const realFetch = globalThis.fetch;
const realVision = aiOrchestratorService.getVisionService();

afterEach(() => {
  globalThis.fetch = realFetch;
  aiOrchestratorService.setGeminiClient(null);
  aiOrchestratorService.setVisionService(realVision);
});

interface TelegramCall {
  method: string;
  body: Record<string, unknown>;
}

/** The Bot API: accepts the webhook and sends, and serves one photo. */
function fakeTelegram(): TelegramCall[] {
  const calls: TelegramCall[] = [];
  let messageId = 9000;
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "api.telegram.org") return realFetch(input, init);
    if (url.pathname.startsWith("/file/")) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        headers: { "content-type": "image/jpeg" },
      });
    }
    const method = url.pathname.split("/").at(-1) as string;
    calls.push({ method, body: JSON.parse(String(init?.body)) });
    const result =
      method === "getMe"
        ? { id: 123456789, first_name: "Shop bot", username: "shop_bot" }
        : method === "getFile"
          ? { file_path: "photos/file_1.jpg" }
          : method === "sendMessage"
            ? { message_id: ++messageId }
            : method === "getUserProfilePhotos"
              ? { total_count: 0, photos: [] }
              : true;
    return Response.json({ ok: true, result });
  }) as typeof fetch;
  return calls;
}

async function waitFor(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out");
}

describe("AI replies on Telegram (e2e)", () => {
  integrationTest(
    "answers text and photos, stays out of groups, and hands over to a person",
    async () => {
      const userId = crypto.randomUUID();
      const email = `e2e-telegram-ai-${userId}@example.com`;
      let companyId: string | undefined;
      try {
        await db
          .insertInto("users")
          .values({
            id: userId,
            email,
            name: "Bot owner",
            password_hash: await hashPassword(PASSWORD),
            email_verified_at: new Date(),
          })
          .execute();
        const company = await createCompany({ name: "Telegram e2e" }, userId);
        companyId = company.id;
        const tenantDb = getTenantConnection(companyId);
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
            enabled_providers: sql<string[]>`${["telegram_bot"]}::text[]`,
            provider_enable_revision: stamp,
            revision: "1",
            created_by: userId,
            updated_by: userId,
          })
          .execute();

        const calls = fakeTelegram();
        const prompts: ChatMessage[][] = [];
        const systemPrompts: string[] = [];
        const judgedNames: string[] = [];
        aiOrchestratorService.setGeminiClient({
          generateChatResponse: async (options: {
            messages: ChatMessage[];
            systemInstruction?: string;
          }) => {
            const asked = String(options.messages[0]?.content);
            if (asked.startsWith("Name: ")) {
              judgedNames.push(asked);
              return { text: "male" };
            }
            systemPrompts.push(options.systemInstruction ?? "");
            prompts.push(options.messages);
            return { text: `AI answer ${prompts.length}` };
          },
        } as unknown as GeminiClient);
        const images: string[] = [];
        aiOrchestratorService.setVisionService({
          processIncomingImage: async (options: { imageSource: string }) => {
            images.push(options.imageSource);
            return { replyText: "This shirt is in stock" };
          },
        } as unknown as VisionService);

        const login = await app.request("/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password: PASSWORD }),
        });
        const { accessToken } = (
          (await login.json()) as { tokens: { accessToken: string } }
        ).tokens;
        const connected = await app.request(
          "/api/channel-accounts/telegram-bot",
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${accessToken}`,
              "x-company-id": companyId,
              "content-type": "application/json",
            },
            body: JSON.stringify({ botToken: BOT_TOKEN }),
          },
        );
        expect(connected.status).toBe(201);
        const hook = calls.find((call) => call.method === "setWebhook")?.body;

        // The bot is a line of its own in the AI settings.
        expect(
          await merchantKnowledgeService.listAllConnectionSettings(companyId),
        ).toMatchObject([{ channel: "telegram", connectionName: "Shop bot" }]);

        let updateId = 100;
        const receive = async (
          message: Record<string, unknown>,
          chat: Record<string, unknown> = { id: CUSTOMER.id, type: "private" },
        ) => {
          updateId += 1;
          const res = await app.request(new URL(String(hook?.url)).pathname, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-telegram-bot-api-secret-token": String(hook?.secret_token),
            },
            body: JSON.stringify({
              update_id: updateId,
              message: {
                message_id: updateId,
                date: Math.floor(Date.now() / 1000),
                from: CUSTOMER,
                chat,
                ...message,
              },
            }),
          });
          expect(res.status).toBe(200);
        };
        const sent = () =>
          calls
            .filter((call) => call.method === "sendMessage")
            .map((call) => call.body);
        const untilSent = (count: number) =>
          waitFor(async () => {
            await dispatchNextChannelOutbound();
            return sent().length >= count;
          });

        // Opening the bot is a greeting, and gets one answer.
        await receive({ text: "/start" });
        await untilSent(1);
        expect(prompts[0]?.at(-1)?.content).toBe("Hi");
        expect(sent()[0]).toMatchObject({
          chat_id: String(CUSTOMER.id),
          text: "AI answer 1",
        });
        expect(calls).toContainEqual({
          method: "sendChatAction",
          body: { chat_id: String(CUSTOMER.id), action: "typing" },
        });
        const reply = await tenantDb
          .selectFrom("messages")
          .select(["status", "sent_by_user_id"])
          .where("direction", "=", "outbound")
          .executeTakeFirstOrThrow();
        expect(reply).toMatchObject({
          status: "sent",
          sent_by_user_id: SYSTEM_AI_USER_ID,
        });

        // The name was judged once, and the answer kept on the contact.
        const honorific = () =>
          tenantDb
            .selectFrom("contacts")
            .select(["honorific_gender", "honorific_name"])
            .executeTakeFirstOrThrow();
        expect(judgedNames).toEqual(['Name: "Karim"']);
        expect(systemPrompts[0]).toContain('"Ji Karim bhaiya, bolun');
        expect(await honorific()).toEqual({
          honorific_gender: "male",
          honorific_name: "Karim",
        });

        // A photo is answered only once the AI can see it.
        await receive({
          photo: [{ file_id: "photo-1", width: 90, height: 90 }],
        });
        expect(images).toHaveLength(0);
        await waitFor(async () => {
          await dispatchNextChannelAttachmentFetch();
          return images.length === 1;
        });
        expect(images[0]).toBeTruthy();
        await untilSent(2);
        expect(sent()[1]?.text).toBe("This shirt is in stock");

        // A sticker and a group message get no answer.
        await receive({ sticker: { file_id: "sticker-1" } });
        await waitFor(
          async () => (await dispatchNextChannelAttachmentFetch()) === 0,
        );
        await receive(
          { text: "Dam koto?" },
          { id: -5005, type: "group", title: "Friends" },
        );
        await new Promise((resolve) => setTimeout(resolve, 500));
        await dispatchNextChannelOutbound();
        expect(prompts).toHaveLength(1);
        expect(images).toHaveLength(1);
        expect(sent()).toHaveLength(2);

        // What the customer says about themselves beats the name, for good.
        await receive({ text: "bhaiya na, apu bolun" });
        await untilSent(3);
        expect(systemPrompts[1]).toContain('"Ji Karim apu, bolun');
        expect(judgedNames).toHaveLength(1);
        expect(await honorific()).toEqual({
          honorific_gender: "female",
          honorific_name: null,
        });

        // Asking for a person: the customer is told, and the AI stops.
        await receive({ text: "I want to talk to a human agent" });
        await untilSent(4);
        expect(String(sent()[3]?.text).length).toBeGreaterThan(0);
        await receive({ text: "Dam koto?" });
        await new Promise((resolve) => setTimeout(resolve, 500));
        await dispatchNextChannelOutbound();
        expect(prompts).toHaveLength(2);
        expect(sent()).toHaveLength(4);

        // Unlinked and linked again, the bot is the same account with its
        // chats, and a reply left in the queue meanwhile is not sent late.
        const headers = {
          authorization: `Bearer ${accessToken}`,
          "x-company-id": companyId,
          "content-type": "application/json",
        };
        const accounts = () =>
          tenantDb
            .selectFrom("channel_accounts")
            .select(["id", "status", "display_name", "archived_at"])
            .execute();
        const [before] = await accounts();
        const messageCount = async () =>
          (await tenantDb.selectFrom("messages").select("id").execute()).length;
        const messagesBefore = await messageCount();
        await tenantDb
          .updateTable("channel_accounts")
          .set({ display_name: "Our bot" })
          .execute();
        const unlinked = await app.request(
          `/api/channel-accounts/${before?.id}`,
          { method: "DELETE", headers },
        );
        expect(unlinked.status).toBe(200);
        expect((await accounts())[0]?.status).toBe("archived");
        const stuck = await tenantDb
          .updateTable("outbound_message_intents")
          .set({ status: "pending", next_attempt_at: new Date() })
          .where("id", "=", (eb) =>
            eb.selectFrom("outbound_message_intents").select("id").limit(1),
          )
          .returning(["id", "message_id"])
          .executeTakeFirstOrThrow();

        const relinked = await app.request(
          "/api/channel-accounts/telegram-bot",
          {
            method: "POST",
            headers,
            body: JSON.stringify({ botToken: BOT_TOKEN }),
          },
        );
        expect(relinked.status).toBe(201);
        expect(await accounts()).toEqual([
          {
            id: before?.id as string,
            status: "connected",
            display_name: "Our bot",
            archived_at: null,
          },
        ]);
        expect(await messageCount()).toBe(messagesBefore);
        await dispatchNextChannelOutbound();
        expect(sent()).toHaveLength(4);
        expect(
          await tenantDb
            .selectFrom("messages")
            .select("status")
            .where("id", "=", stuck.message_id)
            .executeTakeFirstOrThrow(),
        ).toEqual({ status: "failed" });

        // The new webhook feeds the old conversation.
        const newHook = calls
          .filter((call) => call.method === "setWebhook")
          .at(-1)?.body;
        const incoming = await app.request(
          new URL(String(newHook?.url)).pathname,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-telegram-bot-api-secret-token": String(newHook?.secret_token),
            },
            body: JSON.stringify({
              update_id: 900,
              message: {
                message_id: 900,
                date: Math.floor(Date.now() / 1000),
                from: CUSTOMER,
                chat: { id: CUSTOMER.id, type: "private" },
                text: "Abar aschi",
              },
            }),
          },
        );
        expect(incoming.status).toBe(200);
        await waitFor(async () => (await messageCount()) === messagesBefore + 1);
        expect(
          await tenantDb.selectFrom("contacts").select("id").execute(),
        ).toHaveLength(1);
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
