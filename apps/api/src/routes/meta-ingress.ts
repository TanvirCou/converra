/**
 * Meta (Messenger and Instagram) webhook: GET verifies the callback URL, POST
 * delivers events for every Page and Instagram account connected through the
 * workspace's Meta app.
 *
 * One URL per workspace app, not per Page, so this cannot use the generic
 * one-route-per-account ingress: the URL's key finds the workspace, the app
 * secret verifies the signature, and each entry's ID - a Page's, or an
 * Instagram account's - finds the channel account.
 *
 * Meta disables a webhook that keeps failing, so once the signature is good
 * the answer is 200 even if one event cannot be applied; that event is logged
 * instead of retried forever.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { TenantDatabase } from "@converra/database";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import { applyNormalizedChannelEvent } from "../channel-spine/application/event-processor.js";
import {
  customerPsid,
  type MessengerEntry,
  type MessengerWebhookBody,
  messengerPlaceholderName,
  normalizeMessengerItem,
  psidScope,
  verifyMetaSignature,
} from "../channel-spine/providers/meta-messenger/normalize.js";
import { isOwnInstagramEcho } from "../channel-spine/providers/meta-messenger/own-echo.js";
import { createLogger, formatError } from "../lib/logger.js";
import { uploadMedia } from "../lib/storage.js";
import { pauseAiAfterHumanReply } from "../services/ai-agent/conversation/handoff.service.js";
import { storedContentType } from "../services/channel-attachment-fetch.service.js";
import { ChannelCredentialKeyError } from "../services/channel-credential.service.js";
import {
  getChannelSpineWorkspaceAuthority,
  isChannelProviderEnabled,
} from "../services/channel-spine-authority.service.js";
import { isChannelSpineTenantReady } from "../services/channel-spine-readiness.service.js";
import {
  findCompanyByWebhookKey,
  readMetaAppCredential,
} from "../services/meta-app.service.js";
import {
  downloadMessengerAttachment,
  getInstagramProfile,
  getMessengerConversationName,
  getMessengerProfile,
  isProfilePermissionError,
  type MetaChannel,
  MetaGraphError,
} from "../services/meta-graph.js";
import {
  graphPageId,
  META_PROVIDER,
  readPageToken,
} from "../services/meta-pages.service.js";
import { getTenantConnection } from "../services/tenant.service.js";

const MAX_BODY_BYTES = 1_048_576;
const MAX_NAME_LOOKUPS = 20;
const logger = createLogger("MetaIngress");

export const metaIngressRoutes = new Hono();

/** Compare secrets without leaking how much of them matched. */
function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function validKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test(key);
}

async function enabledCompany(key: string) {
  if (!validKey(key)) return null;
  const found = await findCompanyByWebhookKey(key);
  if (!found) return null;
  const authority = await getChannelSpineWorkspaceAuthority(found.companyId);
  if (
    authority.writeAuthority !== "neutral" ||
    !isChannelProviderEnabled(authority, META_PROVIDER)
  ) {
    return null;
  }
  return found;
}

/** Meta's callback check: echo the challenge when the verify token matches. */
metaIngressRoutes.get("/:routeKey", async (c) => {
  // The URL key alone finds the workspace; it does not need Messenger to be
  // enabled yet, so the operator can verify the webhook before connecting.
  const key = c.req.param("routeKey");
  const found = validKey(key) ? await findCompanyByWebhookKey(key) : null;
  if (!found) return c.text("Not found", 404);
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token");
  const challenge = c.req.query("hub.challenge");
  let expected: string | null;
  try {
    expected = await readMetaAppCredential(found.companyId, "verify_token");
  } catch (error) {
    if (error instanceof ChannelCredentialKeyError) {
      return c.text("Credentials unavailable", 503);
    }
    throw error;
  }
  if (
    mode !== "subscribe" ||
    !token ||
    !expected ||
    !sameSecret(token, expected) ||
    !challenge
  ) {
    return c.text("Forbidden", 403);
  }
  return c.text(challenge, 200);
});

metaIngressRoutes.post("/:routeKey", async (c) => {
  const found = await enabledCompany(c.req.param("routeKey"));
  if (!found) return c.text("Not found", 404);
  const { companyId } = found;

  const declared = Number(c.req.header("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return c.text("Too large", 413);
  }
  const rawBody = new Uint8Array(await c.req.arrayBuffer());
  if (rawBody.byteLength === 0 || rawBody.byteLength > MAX_BODY_BYTES) {
    return c.text("Invalid body", 413);
  }

  let appSecret: string | null;
  try {
    appSecret = await readMetaAppCredential(companyId, "app_secret");
  } catch (error) {
    if (error instanceof ChannelCredentialKeyError) {
      logger.error(
        { err: formatError(error), companyId },
        "Meta ingress cannot read the app secret",
      );
      return c.text("Credentials unavailable", 503);
    }
    throw error;
  }
  if (
    !appSecret ||
    !verifyMetaSignature(
      rawBody,
      c.req.header("x-hub-signature-256"),
      appSecret,
    )
  ) {
    return c.text("Signature mismatch", 401);
  }

  let body: MessengerWebhookBody;
  try {
    body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(rawBody),
    );
  } catch {
    return c.text("Invalid JSON", 400);
  }
  const channel = CHANNEL_BY_OBJECT[body.object ?? ""];
  if (!channel || !Array.isArray(body.entry)) {
    return c.text("EVENT_RECEIVED", 200);
  }

  const tenantDb = await getTenantConnection(companyId);
  if (!(await isChannelSpineTenantReady(tenantDb, companyId))) {
    return c.text("Not ready", 503);
  }
  const receivedAt = new Date().toISOString();
  for (const entry of body.entry) {
    await applyEntry(
      tenantDb,
      companyId,
      found.appId,
      channel,
      entry,
      receivedAt,
    );
  }
  return c.text("EVENT_RECEIVED", 200);
});

const CHANNEL_BY_OBJECT: Record<string, MetaChannel | undefined> = {
  page: "messenger",
  instagram: "instagram",
};

/** The connected account an entry belongs to. */
interface MetaLine {
  channel: MetaChannel;
  channelAccountId: string;
  /** The Page's ID, or the Instagram account's: what customers write to. */
  pageId: string;
  /** The Page to ask the Graph API about; differs only for Instagram. */
  graphPageId: string;
}

async function applyEntry(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  appId: string,
  channel: MetaChannel,
  entry: MessengerEntry,
  receivedAt: string,
): Promise<void> {
  const pageId = entry.id;
  if (!pageId || !Array.isArray(entry.messaging)) return;
  const account = await tenantDb
    .selectFrom("channel_accounts")
    .select(["id", "channel", "external_account_id", "provider_metadata"])
    .where("provider", "=", META_PROVIDER)
    .where("channel", "=", channel)
    .where("external_account_id", "=", pageId)
    .where("status", "=", "connected")
    .where("archived_at", "is", null)
    .executeTakeFirst();
  // A Page that was paused or removed here may still be subscribed on Meta's
  // side for a moment; its events are dropped.
  if (!account) return;
  const line: MetaLine = {
    channel,
    channelAccountId: account.id,
    pageId,
    graphPageId: graphPageId(account) ?? pageId,
  };

  // Meta repeats every message this account sends. Instagram does not say
  // which app sent it, so the workspace's own replies are recognised here;
  // taken for a teammate's, they would appear twice and silence the AI.
  const messaging: NonNullable<MessengerEntry["messaging"]> = [];
  for (const item of entry.messaging) {
    if (
      channel === "instagram" &&
      item.message?.is_echo &&
      (await isOwnInstagramEcho(tenantDb, account.id, pageId, item))
    ) {
      continue;
    }
    messaging.push(item);
  }
  if (messaging.length === 0) return;

  const profiles = await customerProfiles(tenantDb, companyId, line, messaging);
  // The connections page shows when this Page last delivered anything, the
  // way a WhatsApp number shows its last sync.
  await tenantDb
    .updateTable("channel_accounts")
    .set({ last_sync_at: new Date() })
    .where("id", "=", account.id)
    .execute();
  for (const item of messaging) {
    try {
      const events = normalizeMessengerItem(item, {
        companyId,
        channelAccountId: account.id,
        channel,
        pageId,
        receivedAt,
        ownAppId: appId,
        names: profiles.names,
      });
      for (const event of events) {
        await applyNormalizedChannelEvent(tenantDb, event);
      }
    } catch (error) {
      logger.warn(
        { err: formatError(error), companyId, channel, pageId },
        "Meta event could not be applied",
      );
    }
  }
  await pauseAiForPageInboxReplies(tenantDb, companyId, line, appId, messaging);
  // After the events, so the customer's endpoint and contact exist to update.
  await labelNamelessContacts(tenantDb, line, messaging, profiles.names);
  // Copying pictures into storage is slow and only cosmetic, so it runs after
  // Meta has its answer: a webhook that keeps timing out gets disabled.
  void saveFetchedProfiles(tenantDb, companyId, line, profiles.fetched).catch(
    (error) =>
      logger.warn(
        { err: formatError(error), companyId, channel, pageId },
        "Messenger profiles could not be saved",
      ),
  );
}

/**
 * Give a nameless customer's contact the "Facebook user · 1234" label. New
 * contacts get it on creation; this also covers ones created before the label
 * existed, which would otherwise stay "Unknown".
 */
async function labelNamelessContacts(
  tenantDb: Kysely<TenantDatabase>,
  { channel, channelAccountId, pageId }: MetaLine,
  items: NonNullable<MessengerEntry["messaging"]>,
  names: Map<string, string>,
): Promise<void> {
  const nameless = [
    ...new Set(
      items
        .map((item) => customerPsid(item, pageId))
        .filter(
          (psid): psid is string => Boolean(psid) && !names.has(psid as string),
        ),
    ),
  ];
  for (const psid of nameless) {
    try {
      const endpoint = await tenantDb
        .selectFrom("contact_endpoints")
        .select("contact_id")
        .where("channel_account_id", "=", channelAccountId)
        .where("identity_scope", "=", psidScope(pageId, channel))
        .where("external_id", "=", psid)
        .executeTakeFirst();
      if (!endpoint?.contact_id) continue;
      await tenantDb
        .updateTable("contacts")
        .set({ push_name: messengerPlaceholderName(psid, channel) })
        .where("id", "=", endpoint.contact_id)
        .where((eb) =>
          eb.or([eb("push_name", "is", null), eb("push_name", "=", "")]),
        )
        .execute();
    } catch (error) {
      logger.debug(
        { err: formatError(error), pageId },
        "Messenger contact label could not be set",
      );
    }
  }
}

/**
 * A teammate answering from the Page's own inbox (Meta Business Suite, the
 * Facebook app) has taken the chat over, exactly as a reply typed on the
 * phone does for WhatsApp, so the AI steps back. Echoes of this workspace's
 * own sends - the AI's included - never get here: they carry our app ID.
 */
async function pauseAiForPageInboxReplies(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  { channel, channelAccountId, pageId }: MetaLine,
  appId: string,
  items: NonNullable<MessengerEntry["messaging"]>,
): Promise<void> {
  const humans = new Set<string>();
  for (const item of items) {
    const message = item.message;
    if (!message?.is_echo) continue;
    if (message.app_id !== undefined && String(message.app_id) === appId)
      continue;
    const psid = customerPsid(item, pageId);
    if (psid) humans.add(psid);
  }
  for (const psid of humans) {
    const endpoint = await tenantDb
      .selectFrom("contact_endpoints")
      .select("contact_id")
      .where("channel_account_id", "=", channelAccountId)
      .where("identity_scope", "=", psidScope(pageId, channel))
      .where("external_id", "=", psid)
      .executeTakeFirst();
    await pauseAiAfterHumanReply(
      companyId,
      endpoint?.contact_id,
      null,
      tenantDb,
    );
  }
}

/** Longest the webhook waits for Meta to name new customers. */
const PROFILE_WAIT_MS = 4_000;
/** Re-read a customer's name and picture after this long. */
const PROFILE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** After Meta refuses a profile, wait this long before asking again. */
const PROFILE_RETRY_MS = 60 * 60 * 1000;
const refusedProfiles = new Map<string, number>();
const permissionWarnings = new Map<string, number>();

interface FetchedProfile {
  name: string | null;
  pictureUrl: string | null;
  /** From the profile API; only then is the profile due again in a week. */
  complete: boolean;
}

/**
 * Names for the customers in this delivery, and fresh profiles where one is
 * missing or old. A stored name is reused; a new or stale customer is asked
 * of Meta, at most once an hour after a refusal.
 */
async function customerProfiles(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  line: MetaLine,
  items: NonNullable<MessengerEntry["messaging"]>,
): Promise<{
  names: Map<string, string>;
  fetched: Map<string, FetchedProfile>;
}> {
  const { channel, channelAccountId, pageId } = line;
  const names = new Map<string, string>();
  const fetched = new Map<string, FetchedProfile>();
  const psids = [
    ...new Set(
      items
        .map((item) => customerPsid(item, pageId))
        .filter((psid): psid is string => Boolean(psid)),
    ),
  ];
  if (psids.length === 0) return { names, fetched };
  const known = await tenantDb
    .selectFrom("contact_endpoints")
    .select(["external_id", "display_name", "avatar_fetched_at"])
    .where("channel_account_id", "=", channelAccountId)
    .where("identity_scope", "=", psidScope(pageId, channel))
    .where("external_id", "in", psids)
    .execute();
  const fresh = new Set<string>();
  for (const row of known) {
    if (row.display_name) names.set(row.external_id, row.display_name);
    if (
      row.display_name &&
      row.avatar_fetched_at &&
      Date.now() - new Date(row.avatar_fetched_at).getTime() <
        PROFILE_REFRESH_MS
    ) {
      fresh.add(row.external_id);
    }
  }
  const due = psids
    .filter((psid) => !fresh.has(psid))
    .filter(
      (psid) =>
        Date.now() - (refusedProfiles.get(`${pageId}:${psid}`) ?? 0) >=
        PROFILE_RETRY_MS,
    )
    .slice(0, MAX_NAME_LOOKUPS);
  if (due.length === 0) return { names, fetched };
  let token: string | null = null;
  try {
    token = await readPageToken(tenantDb, companyId, channelAccountId);
  } catch {
    token = null;
  }
  if (!token) return { names, fetched };
  const pageToken = token;
  const lookups = Promise.all(
    due.map(async (psid) => {
      const result = await (channel === "instagram"
        ? getInstagramProfile
        : getMessengerProfile)(psid, pageToken);
      if (result.ok) {
        refusedProfiles.delete(`${pageId}:${psid}`);
        if (result.name) names.set(psid, result.name);
        fetched.set(psid, { ...result, complete: true });
        return;
      }
      rememberRefusal(`${pageId}:${psid}`);
      warnProfileRefused(companyId, line, result.error);
      // Without profile access, the Page's own conversation still names the
      // customer. No picture comes this way, so the profile is asked for
      // again later and a picture appears once access is granted.
      if (names.has(psid)) return;
      const name = await getMessengerConversationName(
        line.graphPageId,
        psid,
        pageToken,
        undefined,
        channel,
      );
      if (name) {
        names.set(psid, name);
        fetched.set(psid, { name, pictureUrl: null, complete: false });
      }
    }),
  );
  // Bounded: a slow Graph API must not hold up the webhook's answer. Stored
  // names are already in `names`; a lookup that finishes late is simply asked
  // again with the customer's next message.
  await Promise.race([
    lookups,
    new Promise((resolve) => setTimeout(resolve, PROFILE_WAIT_MS)),
  ]);
  return { names, fetched };
}

/**
 * Note a refusal, keeping the memory bounded: entries older than the retry
 * window no longer hold anything back, so they are dropped once it grows.
 */
function rememberRefusal(key: string): void {
  const now = Date.now();
  if (refusedProfiles.size >= 5_000) {
    for (const [entry, at] of refusedProfiles) {
      if (now - at >= PROFILE_RETRY_MS) refusedProfiles.delete(entry);
    }
  }
  refusedProfiles.set(key, now);
}

/** One clear log line per Page per hour, not one per message. */
function warnProfileRefused(
  companyId: string,
  { channel, pageId }: MetaLine,
  error: MetaGraphError,
): void {
  const last = permissionWarnings.get(pageId) ?? 0;
  if (Date.now() - last < PROFILE_RETRY_MS) return;
  permissionWarnings.set(pageId, Date.now());
  logger.warn(
    {
      companyId,
      pageId,
      code: error.code,
      subcode: error.subcode,
      reason: error.message,
    },
    channel === "instagram"
      ? "Meta refused an Instagram customer profile"
      : isProfilePermissionError(error)
        ? "Meta refused Messenger customer profiles: add the Business Asset User Profile Access feature to the Meta app (App Review → Permissions and Features)"
        : "Meta refused a Messenger customer profile",
  );
}

/**
 * Keep what Meta told us: the name on the endpoint (and on the contact, unless
 * someone already named it), and the picture copied into our own storage,
 * because Meta's picture links expire.
 */
async function saveFetchedProfiles(
  tenantDb: Kysely<TenantDatabase>,
  companyId: string,
  { channel, channelAccountId, pageId }: MetaLine,
  fetched: Map<string, FetchedProfile>,
): Promise<void> {
  for (const [psid, profile] of fetched) {
    try {
      const endpoint = await tenantDb
        .selectFrom("contact_endpoints")
        .select(["id", "contact_id"])
        .where("channel_account_id", "=", channelAccountId)
        .where("identity_scope", "=", psidScope(pageId, channel))
        .where("external_id", "=", psid)
        .executeTakeFirst();
      if (!endpoint) continue;
      let avatarReference: string | null = null;
      if (profile.pictureUrl) {
        try {
          const image = await downloadMessengerAttachment(profile.pictureUrl);
          const uploaded = await uploadMedia(
            image.data,
            storedContentType(image.contentType, "image/jpeg"),
            companyId,
            `${channel}-${psid}.jpg`,
          );
          avatarReference = uploaded.reference;
        } catch (error) {
          logger.debug(
            { err: formatError(error), companyId, pageId },
            "Messenger profile picture could not be copied",
          );
        }
      }
      await tenantDb
        .updateTable("contact_endpoints")
        .set({
          ...(profile.name ? { display_name: profile.name } : {}),
          ...(avatarReference ? { avatar_url: avatarReference } : {}),
          ...(profile.complete ? { avatar_fetched_at: new Date() } : {}),
          updated_at: new Date(),
        })
        .where("id", "=", endpoint.id)
        .execute();
      if (!endpoint.contact_id) continue;
      if (avatarReference) {
        await tenantDb
          .updateTable("contacts")
          .set({ profile_picture_url: avatarReference, updated_at: new Date() })
          .where("id", "=", endpoint.contact_id)
          .execute();
      }
      if (profile.name) {
        // Replaces nothing or the "Facebook user · 1234" label; a teammate's
        // own name for the contact (custom_name) is a separate field and wins.
        await tenantDb
          .updateTable("contacts")
          .set({
            push_name: profile.name,
            display_name: profile.name,
            updated_at: new Date(),
          })
          .where("id", "=", endpoint.contact_id)
          .where((eb) =>
            eb.or([
              eb("push_name", "is", null),
              eb("push_name", "=", ""),
              eb("push_name", "=", messengerPlaceholderName(psid, channel)),
            ]),
          )
          .execute();
      }
    } catch (error) {
      logger.warn(
        { err: formatError(error), companyId, pageId },
        "Messenger profile could not be saved",
      );
    }
  }
}
