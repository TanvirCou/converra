/**
 * Connecting Facebook Pages to a workspace for Messenger, and the Instagram
 * accounts linked to those Pages.
 *
 * The flow, end to end:
 *  1. An owner or admin asks for the login link. It carries a signed `state`
 *     naming the workspace and the user, valid for ten minutes.
 *  2. Facebook sends the browser back to the web app with a one-time `code`.
 *     The web app hands code and state to the API, which checks the state,
 *     exchanges the code for a long-lived token, and lists the user's Pages.
 *  3. The Page tokens never reach the browser. They travel back to it sealed
 *     in an encrypted "ticket" (AES-GCM, bound to the workspace and user, with
 *     its own expiry), and the browser returns the ticket with the Pages the
 *     user picked. No server-side scratch table is needed.
 *  4. Each picked Page becomes a `messenger`/`meta_cloud` channel account, its
 *     token is stored encrypted, and the Page is subscribed to the app's
 *     webhook. An Instagram login does the same with the Instagram account
 *     linked to each Page: an `instagram`/`meta_cloud` account that keeps the
 *     Page's ID, because Instagram messages are sent through the Page.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { db, type TenantDatabase } from "@converra/database";
import type { Kysely, Transaction } from "kysely";
import { env } from "../lib/env.js";
import { discardUnfinishedWork } from "./channel-account-restore.service.js";
import {
  type ChannelCredentialCipher,
  configuredCipher,
  readChannelCredential,
  storeChannelCredential,
} from "./channel-credential.service.js";
import { countUsedConnectionSlots } from "./connection-quota.service.js";
import {
  buildLoginDialogUrl,
  exchangeLoginCode,
  listUserPages,
  type MetaChannel,
  MetaGraphError,
  type MetaPage,
  subscribePage,
  unsubscribePage,
} from "./meta-graph.js";
import { getMaxConnections } from "./whatsapp/connection.js";

export const MESSENGER_CHANNEL = "messenger";
export const INSTAGRAM_CHANNEL = "instagram";
export const META_PROVIDER = "meta_cloud";
const STATE_TTL_MS = 10 * 60_000;
const TICKET_TTL_MS = 15 * 60_000;

export class MetaConnectError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 402 | 409 | 502 = 400,
  ) {
    super(message);
    this.name = "MetaConnectError";
  }
}

/** Where Facebook sends the browser after login. Must be listed in the app. */
export function metaOAuthRedirectUri(): string {
  return `${env.APP_URL.replace(/\/$/, "")}/oauth/meta/callback`;
}

interface StateClaims {
  companyId: string;
  userId: string;
}

function stateKey(): Buffer {
  // Derived, not reused: a state signature can never pass as a JWT signature.
  return createHmac("sha256", env.JWT_SECRET)
    .update("meta-oauth-state:v1")
    .digest();
}

function sign(payload: string): string {
  return createHmac("sha256", stateKey()).update(payload).digest("base64url");
}

export function createOAuthState(
  claims: StateClaims,
  now = Date.now(),
  channel: MetaChannel = MESSENGER_CHANNEL,
): string {
  const payload = Buffer.from(
    JSON.stringify({
      c: claims.companyId,
      u: claims.userId,
      e: now + STATE_TTL_MS,
      n: crypto.randomUUID(),
      ...(channel === INSTAGRAM_CHANNEL ? { ch: channel } : {}),
    }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** True only for an unexpired state this server signed for this user and workspace. */
export function verifyOAuthState(
  state: string,
  claims: StateClaims,
  now = Date.now(),
): boolean {
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return false;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    return (
      parsed.c === claims.companyId &&
      parsed.u === claims.userId &&
      typeof parsed.e === "number" &&
      parsed.e > now
    );
  } catch {
    return false;
  }
}

/** Which network a login was started for. Read only after verifying the state. */
export function oauthStateChannel(state: string): MetaChannel {
  try {
    const parsed = JSON.parse(
      Buffer.from(state.split(".")[0] ?? "", "base64url").toString("utf8"),
    );
    return parsed.ch === INSTAGRAM_CHANNEL
      ? INSTAGRAM_CHANNEL
      : MESSENGER_CHANNEL;
  } catch {
    return MESSENGER_CHANNEL;
  }
}

export function buildMetaLoginUrl(
  appId: string,
  claims: StateClaims,
  channel: MetaChannel = MESSENGER_CHANNEL,
): string {
  return buildLoginDialogUrl({
    appId,
    redirectUri: metaOAuthRedirectUri(),
    state: createOAuthState(claims, Date.now(), channel),
    channel,
  });
}

interface TicketPage {
  /** The Page's ID, or the Instagram account's when `instagram` is set. */
  id: string;
  name: string;
  token: string;
  pictureUrl: string | null;
  instagram?: { pageId: string; username: string | null };
}

/** A Page to connect, or the Instagram account reached through one. */
interface ConnectablePage extends MetaPage {
  through?: { pageId: string; username: string | null };
}

function instagramAccounts(pages: MetaPage[]): ConnectablePage[] {
  return pages.flatMap((page) =>
    page.instagram
      ? [
          {
            id: page.instagram.id,
            name:
              page.instagram.name?.trim() ||
              page.instagram.username ||
              page.name,
            accessToken: page.accessToken,
            pictureUrl: page.instagram.pictureUrl,
            through: { pageId: page.id, username: page.instagram.username },
          },
        ]
      : [],
  );
}

function ticketAssociatedData(claims: StateClaims): string {
  return `meta-pages-ticket:v1:${claims.companyId}:${claims.userId}`;
}

export function sealPagesTicket(
  pages: ConnectablePage[],
  claims: StateClaims,
  cipher: ChannelCredentialCipher = configuredCipher(),
  now = Date.now(),
): string {
  const body: { e: number; p: TicketPage[] } = {
    e: now + TICKET_TTL_MS,
    p: pages.map((page) => ({
      id: page.id,
      name: page.name,
      token: page.accessToken,
      pictureUrl: page.pictureUrl,
      ...(page.through ? { instagram: page.through } : {}),
    })),
  };
  const sealed = cipher.encrypt(
    JSON.stringify(body),
    ticketAssociatedData(claims),
  );
  return [
    sealed.keyVersion,
    sealed.nonce.toString("base64url"),
    sealed.authTag.toString("base64url"),
    sealed.encryptedValue.toString("base64url"),
  ].join(".");
}

export function openPagesTicket(
  ticket: string,
  claims: StateClaims,
  cipher: ChannelCredentialCipher = configuredCipher(),
  now = Date.now(),
): TicketPage[] {
  const parts = ticket.split(".");
  if (parts.length !== 4)
    throw new MetaConnectError("The Page list is invalid. Start again.");
  const [keyVersion, nonce, authTag, encryptedValue] = parts as [
    string,
    string,
    string,
    string,
  ];
  let body: { e: number; p: TicketPage[] };
  try {
    body = JSON.parse(
      cipher.decrypt(
        {
          keyVersion,
          nonce: Buffer.from(nonce, "base64url"),
          authTag: Buffer.from(authTag, "base64url"),
          encryptedValue: Buffer.from(encryptedValue, "base64url"),
        },
        ticketAssociatedData(claims),
      ),
    );
  } catch {
    throw new MetaConnectError("The Page list is invalid. Start again.");
  }
  if (typeof body.e !== "number" || body.e <= now) {
    throw new MetaConnectError("The Page list has expired. Start again.");
  }
  return body.p;
}

export interface PageChoice {
  id: string;
  name: string;
  pictureUrl: string | null;
  /** Already connected to this workspace and working. */
  connected: boolean;
  /** The Instagram handle, when this is an Instagram account. */
  username?: string | null;
}

/** Step 2: trade the login code for the user's Pages. */
export async function exchangeCodeForPages(
  input: {
    claims: StateClaims;
    app: { appId: string; appSecret: string };
    code: string;
    tenantDb: Kysely<TenantDatabase>;
    channel?: MetaChannel;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{
  channel: MetaChannel;
  pages: PageChoice[];
  ticket: string;
  /** Shared Pages with no professional Instagram account linked to them. */
  pagesWithoutInstagram: string[];
}> {
  const channel = input.channel ?? MESSENGER_CHANNEL;
  let shared: MetaPage[];
  try {
    const userToken = await exchangeLoginCode(
      {
        appId: input.app.appId,
        appSecret: input.app.appSecret,
        redirectUri: metaOAuthRedirectUri(),
        code: input.code,
      },
      fetchImpl,
    );
    shared = await listUserPages(
      userToken,
      fetchImpl,
      channel === INSTAGRAM_CHANNEL,
    );
  } catch (error) {
    if (error instanceof MetaGraphError) {
      throw new MetaConnectError(`Facebook refused: ${error.message}`, 502);
    }
    throw error;
  }
  const pages: ConnectablePage[] =
    channel === INSTAGRAM_CHANNEL ? instagramAccounts(shared) : shared;
  const connected = new Set(
    (
      await input.tenantDb
        .selectFrom("channel_accounts")
        .select("external_account_id")
        .where("provider", "=", META_PROVIDER)
        .where("channel", "=", channel)
        .where("status", "=", "connected")
        .where("archived_at", "is", null)
        .execute()
    ).map((row) => row.external_account_id),
  );
  return {
    channel,
    pagesWithoutInstagram:
      channel === INSTAGRAM_CHANNEL
        ? shared.filter((page) => !page.instagram).map((page) => page.name)
        : [],
    pages: pages.map((page) => ({
      id: page.id,
      name: page.name,
      pictureUrl: page.pictureUrl,
      connected: connected.has(page.id),
      ...(page.through ? { username: page.through.username } : {}),
    })),
    ticket: sealPagesTicket(pages, input.claims),
  };
}

export interface ConnectedPageResult {
  pageId: string;
  name: string;
  channelAccountId: string | null;
  status: "connected" | "error" | "skipped";
  error?: string;
}

async function tenantTransaction<T>(
  companyId: string,
  work: (tenant: Transaction<TenantDatabase>) => Promise<T>,
): Promise<T> {
  const company = await db
    .selectFrom("companies")
    .select("schema_name")
    .where("id", "=", companyId)
    .executeTakeFirstOrThrow();
  return db
    .transaction()
    .execute((trx) =>
      work(
        trx.withSchema(
          company.schema_name,
        ) as unknown as Transaction<TenantDatabase>,
      ),
    );
}

function channelOf(page: TicketPage): MetaChannel {
  return page.instagram ? INSTAGRAM_CHANNEL : MESSENGER_CHANNEL;
}

/** Step 4: save the picked Pages and subscribe each to the app's webhook. */
export async function connectPages(
  input: {
    companyId: string;
    userId: string;
    appId: string;
    pages: TicketPage[];
    tenantDb: Kysely<TenantDatabase>;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ConnectedPageResult[]> {
  // For each Page its working account or, failing that, the one removed last:
  // connecting the Page again brings its conversations back with it. The Map
  // keeps the last row it is given, so the preferred one comes last.
  const existing = await input.tenantDb
    .selectFrom("channel_accounts")
    .select(["id", "channel", "external_account_id", "archived_at"])
    .where("provider", "=", META_PROVIDER)
    .orderBy("archived_at", (order) => order.asc().nullsLast())
    .execute();
  const existingByPage = new Map(
    existing.map((row) => [`${row.channel}:${row.external_account_id}`, row]),
  );
  const existingFor = (page: TicketPage) =>
    existingByPage.get(`${channelOf(page)}:${page.id}`);

  // A reconnected Page keeps its slot; a new one needs one, and so does a
  // removed one, which gave its slot up.
  const newPages = input.pages.filter((page) => {
    const current = existingFor(page);
    return !current || current.archived_at;
  });
  if (newPages.length > 0) {
    const max = await getMaxConnections(input.companyId);
    const used = await countUsedConnectionSlots(input.tenantDb);
    if (used + newPages.length > max) {
      throw new MetaConnectError(
        `Your plan allows ${max} connections and ${used} are in use, so ${newPages.length} more ${input.pages.some((page) => page.instagram) ? "Instagram account(s)" : "Page(s)"} do not fit.`,
        402,
      );
    }
  }

  const results: ConnectedPageResult[] = [];
  for (const page of input.pages) {
    const current = existingFor(page);
    const channel = channelOf(page);
    const accountId = current?.id ?? crypto.randomUUID();
    await tenantTransaction(input.companyId, async (tenant) => {
      const metadata = {
        metaAppId: input.appId,
        ...(page.pictureUrl ? { pictureUrl: page.pictureUrl } : {}),
        ...(page.instagram
          ? {
              pageId: page.instagram.pageId,
              ...(page.instagram.username
                ? { username: page.instagram.username }
                : {}),
            }
          : {}),
      };
      if (current) {
        if (current.archived_at) {
          await discardUnfinishedWork(tenant, accountId);
        }
        await tenant
          .updateTable("channel_accounts")
          .set({
            display_name: page.name,
            status: "connecting",
            provider_status: null,
            archived_at: null,
            provider_metadata: metadata,
            updated_at: new Date(),
          })
          .where("id", "=", accountId)
          .execute();
      } else {
        await tenant
          .insertInto("channel_accounts")
          .values({
            id: accountId,
            channel,
            provider: META_PROVIDER,
            display_name: page.name,
            external_account_id: page.id,
            external_scope_id: page.instagram
              ? "instagram-account"
              : "facebook-page",
            status: "connecting",
            provider_status: null,
            capabilities_revision: `meta-${channel}:v1`,
            provider_metadata: metadata,
            legacy_whatsapp_connection_id: null,
            connected_by: input.userId,
            connected_at: null,
            last_sync_at: null,
            archived_at: null,
          })
          .execute();
      }
      await storeChannelCredential(
        tenant,
        input.companyId,
        accountId,
        "meta_page_access_token",
        page.token,
      );
    });

    try {
      // Instagram messages need the linked Page subscribed. Both networks ask
      // for the same fields, so connecting one never narrows the other's.
      await subscribePage(
        page.instagram?.pageId ?? page.id,
        page.token,
        fetchImpl,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await input.tenantDb
        .updateTable("channel_accounts")
        .set({
          status: "error",
          provider_status: "webhook_subscription_failed",
          updated_at: new Date(),
        })
        .where("id", "=", accountId)
        .execute();
      results.push({
        pageId: page.id,
        name: page.name,
        channelAccountId: accountId,
        status: "error",
        error: message,
      });
      continue;
    }
    await input.tenantDb
      .updateTable("channel_accounts")
      .set({
        status: "connected",
        connected_at: new Date(),
        updated_at: new Date(),
      })
      .where("id", "=", accountId)
      .execute();
    results.push({
      pageId: page.id,
      name: page.name,
      channelAccountId: accountId,
      status: "connected",
    });
  }
  return results;
}

/** Read a connected Page's token, or null when there is none. */
export function readPageToken(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  channelAccountId: string,
): Promise<string | null> {
  return readChannelCredential(
    tenantDb,
    companyId,
    channelAccountId,
    "meta_page_access_token",
  );
}

/** Stop a Page's webhook events. Throws when Facebook refuses. */
export async function unsubscribeConnectedPage(
  pageId: string,
  pageToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await unsubscribePage(pageId, pageToken, fetchImpl);
}

/** Start a paused Page's webhook events again. Throws when Facebook refuses. */
export async function resubscribeConnectedPage(
  pageId: string,
  pageToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await subscribePage(pageId, pageToken, fetchImpl);
}

export type PageActionResult =
  | { ok: true; webhookRemoved?: boolean }
  | { ok: false; status: 409 | 502; error: string };

/**
 * The Facebook Page an account's messages travel through: itself for
 * Messenger, the linked Page for Instagram.
 */
export function graphPageId(account: {
  channel: string;
  external_account_id: string | null;
  provider_metadata: Record<string, unknown> | null;
}): string | null {
  if (account.channel !== INSTAGRAM_CHANNEL) return account.external_account_id;
  const pageId = account.provider_metadata?.pageId;
  return typeof pageId === "string" && pageId ? pageId : null;
}

/**
 * The Page to (un)subscribe for an account, and whether another working
 * account - Messenger beside Instagram - still needs its events.
 */
async function pageOf(
  tenantDb: Kysely<TenantDatabase>,
  accountId: string,
): Promise<{ pageId: string | null; shared: boolean }> {
  const rows = await tenantDb
    .selectFrom("channel_accounts")
    .select([
      "id",
      "channel",
      "external_account_id",
      "provider_metadata",
      "status",
      "archived_at",
    ])
    .where("provider", "=", META_PROVIDER)
    .execute();
  const own = rows.find((row) => row.id === accountId);
  const pageId = own ? graphPageId(own) : null;
  return {
    pageId,
    shared:
      pageId !== null &&
      rows.some(
        (row) =>
          row.id !== accountId &&
          !row.archived_at &&
          row.status !== "disabled" &&
          graphPageId(row) === pageId,
      ),
  };
}

interface PageAccountRef {
  id: string;
  externalAccountId: string | null;
  status: string;
}

/** Pause: stop the Page's events but keep its token, slot and conversations. */
export async function pauseMetaPage(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  account: PageAccountRef,
  fetchImpl: typeof fetch = fetch,
): Promise<PageActionResult> {
  const token = await readPageToken(tenantDb, companyId, account.id);
  if (!token || !account.externalAccountId) {
    return {
      ok: false,
      status: 409,
      error:
        "The stored Page token is unavailable. Remove the Page and connect it again.",
    };
  }
  try {
    const page = await pageOf(tenantDb, account.id);
    if (page.pageId && !page.shared) {
      await unsubscribePage(page.pageId, token, fetchImpl);
    }
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error: `Facebook refused to stop the Page's messages: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  await tenantDb
    .updateTable("channel_accounts")
    .set({
      status: "disabled",
      provider_status: null,
      connected_at: null,
      updated_at: new Date(),
    })
    .where("id", "=", account.id)
    .execute();
  return { ok: true };
}

/** Resume: subscribe the paused Page again with its stored token. */
export async function resumeMetaPage(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  account: PageAccountRef,
  fetchImpl: typeof fetch = fetch,
): Promise<PageActionResult> {
  const token = await readPageToken(tenantDb, companyId, account.id);
  if (!token || !account.externalAccountId) {
    return {
      ok: false,
      status: 409,
      error:
        "The stored Page token is unavailable. Remove the Page and connect it again.",
    };
  }
  try {
    const { pageId } = await pageOf(tenantDb, account.id);
    if (!pageId) throw new Error("the linked Facebook Page is unknown");
    await subscribePage(pageId, token, fetchImpl);
  } catch (error) {
    await tenantDb
      .updateTable("channel_accounts")
      .set({
        status: "error",
        provider_status: "webhook_subscription_failed",
        updated_at: new Date(),
      })
      .where("id", "=", account.id)
      .execute();
    return {
      ok: false,
      status: 502,
      error: `Facebook refused to resume the Page: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  await tenantDb
    .updateTable("channel_accounts")
    .set({
      status: "connected",
      provider_status: null,
      connected_at: new Date(),
      updated_at: new Date(),
    })
    .where("id", "=", account.id)
    .execute();
  return { ok: true };
}

/**
 * Remove: archive the Page and erase its token. Unlike pausing, a refusal
 * from Facebook does not block removal - a Page whose owner already revoked
 * the app can never be unsubscribed, and must still be removable. Its stray
 * events are dropped at ingress because the account is archived.
 */
export async function removeMetaPage(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  account: PageAccountRef,
  fetchImpl: typeof fetch = fetch,
): Promise<PageActionResult> {
  let webhookRemoved = false;
  let token: string | null = null;
  try {
    token = await readPageToken(tenantDb, companyId, account.id);
  } catch {
    token = null;
  }
  if (token && account.externalAccountId && account.status !== "disabled") {
    try {
      const page = await pageOf(tenantDb, account.id);
      if (page.pageId && !page.shared) {
        await unsubscribePage(page.pageId, token, fetchImpl);
      }
      webhookRemoved = true;
    } catch {
      webhookRemoved = false;
    }
  } else if (account.status === "disabled") {
    // Already unsubscribed when it was paused.
    webhookRemoved = true;
  }
  await tenantTransaction(companyId, async (tenant) => {
    await tenant
      .updateTable("channel_accounts")
      .set({
        status: "archived",
        provider_status: null,
        archived_at: new Date(),
        updated_at: new Date(),
      })
      .where("id", "=", account.id)
      .execute();
    await tenant
      .deleteFrom("channel_account_credentials")
      .where("channel_account_id", "=", account.id)
      .execute();
  });
  return { ok: true, webhookRemoved };
}
