/**
 * Minimal Meta Graph API client for connecting Messenger Pages and the
 * Instagram accounts linked to them.
 *
 * Unversioned endpoints are used on purpose: they follow the Meta app's
 * configured default Graph version instead of a version hardcoded here that
 * Meta would eventually retire.
 */

const GRAPH = "https://graph.facebook.com";
const DIALOG = "https://www.facebook.com/dialog/oauth";

/** Permissions needed to list Pages, receive their messages and reply. */
export const MESSENGER_LOGIN_SCOPES = [
  "pages_show_list",
  "pages_messaging",
  "pages_manage_metadata",
  "pages_read_engagement",
  // Pages held in a Business Portfolio are only listed with this permission;
  // it is also part of Meta's Messenger use case.
  "business_management",
] as const;

/**
 * What an Instagram account needs. Its messages travel through the Facebook
 * Page it is linked to, so the Page permissions are needed as well.
 */
export const INSTAGRAM_LOGIN_SCOPES = [
  ...MESSENGER_LOGIN_SCOPES,
  "instagram_basic",
  "instagram_manage_messages",
] as const;

/**
 * Events on the app's Instagram webhook. Echoes of outgoing messages come with
 * `messages`; Instagram has no separate field for them.
 */
export const INSTAGRAM_WEBHOOK_FIELDS = [
  "messages",
  "messaging_postbacks",
  "message_reactions",
] as const;

/** The two networks reached through a Facebook Page. */
export type MetaChannel = "messenger" | "instagram";

/** Webhook events each connected Page sends to the app. */
export const MESSENGER_WEBHOOK_FIELDS = [
  "messages",
  "messaging_postbacks",
  "message_deliveries",
  "message_reads",
  "message_echoes",
  "message_reactions",
] as const;

export class MetaGraphError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
  ) {
    super(message);
    this.name = "MetaGraphError";
  }
}

export interface MetaPage {
  id: string;
  name: string;
  accessToken: string;
  pictureUrl: string | null;
  /** The professional Instagram account linked to this Page, when asked for. */
  instagram?: MetaInstagramAccount | null;
}

export interface MetaInstagramAccount {
  id: string;
  username: string | null;
  name: string | null;
  pictureUrl: string | null;
}

type Fetch = typeof fetch;

async function graphRequest<T>(
  fetchImpl: Fetch,
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const url = new URL(`${GRAPH}/${path.replace(/^\//, "")}`);
  const init: RequestInit = { method, signal: AbortSignal.timeout(15_000) };
  if (method === "POST") {
    // Tokens go in the body for writes, so they never land in a URL log.
    init.body = new URLSearchParams(params);
  } else {
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
  }
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new MetaGraphError(
      `Could not reach Meta: ${error instanceof Error ? error.message : String(error)}`,
      0,
    );
  }
  const body = (await response.json().catch(() => null)) as
    | (T & {
        error?: { message?: string; code?: number; error_subcode?: number };
      })
    | null;
  if (!response.ok || !body || body.error) {
    throw new MetaGraphError(
      body?.error?.message ?? `Meta answered with HTTP ${response.status}`,
      response.status,
      body?.error?.code,
      body?.error?.error_subcode,
    );
  }
  return body;
}

/** The Facebook login dialog that asks the user to share their Pages. */
export function buildLoginDialogUrl(input: {
  appId: string;
  redirectUri: string;
  state: string;
  channel?: MetaChannel;
}): string {
  const url = new URL(DIALOG);
  url.searchParams.set("client_id", input.appId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set(
    "scope",
    (input.channel === "instagram"
      ? INSTAGRAM_LOGIN_SCOPES
      : MESSENGER_LOGIN_SCOPES
    ).join(","),
  );
  return url.toString();
}

/** Exchange the login code for a long-lived user access token. */
export async function exchangeLoginCode(
  input: {
    appId: string;
    appSecret: string;
    redirectUri: string;
    code: string;
  },
  fetchImpl: Fetch = fetch,
): Promise<string> {
  const short = await graphRequest<{ access_token: string }>(
    fetchImpl,
    "GET",
    "oauth/access_token",
    {
      client_id: input.appId,
      client_secret: input.appSecret,
      redirect_uri: input.redirectUri,
      code: input.code,
    },
  );
  // Page tokens derived from a long-lived user token do not expire, so a
  // connected Page keeps working until the user revokes access.
  const long = await graphRequest<{ access_token: string }>(
    fetchImpl,
    "GET",
    "oauth/access_token",
    {
      grant_type: "fb_exchange_token",
      client_id: input.appId,
      client_secret: input.appSecret,
      fb_exchange_token: short.access_token,
    },
  );
  return long.access_token;
}

/** The Pages the user shared in the login dialog, with their Page tokens. */
export async function listUserPages(
  userAccessToken: string,
  fetchImpl: Fetch = fetch,
  /** Also read each Page's Instagram account; needs `instagram_basic`. */
  withInstagram = false,
): Promise<MetaPage[]> {
  const pages: MetaPage[] = [];
  let after: string | undefined;
  // Follow paging, but never loop forever on a misbehaving cursor.
  for (let page = 0; page < 20; page++) {
    const result = await graphRequest<{
      data: Array<{
        id: string;
        name: string;
        access_token?: string;
        picture?: { data?: { url?: string } };
        instagram_business_account?: {
          id: string;
          username?: string;
          name?: string;
          profile_picture_url?: string;
        };
      }>;
      paging?: { cursors?: { after?: string }; next?: string };
    }>(fetchImpl, "GET", "me/accounts", {
      access_token: userAccessToken,
      fields: withInstagram
        ? "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}"
        : "id,name,access_token,picture{url}",
      limit: "100",
      ...(after ? { after } : {}),
    });
    for (const item of result.data) {
      if (!item.access_token) continue;
      pages.push({
        id: item.id,
        name: item.name,
        accessToken: item.access_token,
        pictureUrl: item.picture?.data?.url ?? null,
        ...(withInstagram
          ? {
              instagram: item.instagram_business_account
                ? {
                    id: item.instagram_business_account.id,
                    username: item.instagram_business_account.username ?? null,
                    name: item.instagram_business_account.name ?? null,
                    pictureUrl:
                      item.instagram_business_account.profile_picture_url ??
                      null,
                  }
                : null,
            }
          : {}),
      });
    }
    after = result.paging?.next ? result.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return pages;
}

/**
 * Point the app's Instagram webhook at this server, so nobody has to do it by
 * hand in the Meta dashboard. Meta checks the callback URL during this call.
 *
 * A webhook that already points somewhere else is left alone: another system
 * may depend on it, and an app has only one Instagram callback.
 */
export async function ensureInstagramWebhook(
  input: {
    appId: string;
    appSecret: string;
    callbackUrl: string;
    verifyToken: string;
  },
  fetchImpl: Fetch = fetch,
): Promise<"ready" | "elsewhere"> {
  const path = `${encodeURIComponent(input.appId)}/subscriptions`;
  const accessToken = `${input.appId}|${input.appSecret}`;
  const current = await graphRequest<{
    data?: Array<{
      object?: string;
      callback_url?: string;
      active?: boolean;
      fields?: Array<{ name?: string } | string>;
    }>;
  }>(fetchImpl, "GET", path, { access_token: accessToken });
  const existing = current.data?.find((item) => item.object === "instagram");
  const fields = (existing?.fields ?? []).flatMap((field) => {
    const name = typeof field === "string" ? field : field.name;
    return name ? [name] : [];
  });
  if (existing?.callback_url && existing.callback_url !== input.callbackUrl) {
    return "elsewhere";
  }
  if (
    existing?.callback_url &&
    existing.active !== false &&
    INSTAGRAM_WEBHOOK_FIELDS.every((field) => fields.includes(field))
  ) {
    return "ready";
  }
  await graphRequest(fetchImpl, "POST", path, {
    access_token: accessToken,
    object: "instagram",
    callback_url: input.callbackUrl,
    verify_token: input.verifyToken,
    include_values: "true",
    // Saving replaces the list, so fields chosen by hand are kept.
    fields: [...new Set([...fields, ...INSTAGRAM_WEBHOOK_FIELDS])].join(","),
  });
  return "ready";
}

/** Start sending this Page's webhook events to the app. */
export async function subscribePage(
  pageId: string,
  pageAccessToken: string,
  fetchImpl: Fetch = fetch,
): Promise<void> {
  await graphRequest(
    fetchImpl,
    "POST",
    `${encodeURIComponent(pageId)}/subscribed_apps`,
    {
      access_token: pageAccessToken,
      subscribed_fields: MESSENGER_WEBHOOK_FIELDS.join(","),
    },
  );
}

/** Stop sending this Page's webhook events to the app. */
export async function unsubscribePage(
  pageId: string,
  pageAccessToken: string,
  fetchImpl: Fetch = fetch,
): Promise<void> {
  await graphRequest(
    fetchImpl,
    "DELETE",
    `${encodeURIComponent(pageId)}/subscribed_apps`,
    { access_token: pageAccessToken },
  );
}

export type MessengerProfileResult =
  | { ok: true; name: string | null; pictureUrl: string | null }
  | { ok: false; error: MetaGraphError };

/**
 * A Messenger customer's name and profile picture, as their Page sees them.
 *
 * Meta answers only when the app has the "Business Asset User Profile Access"
 * feature (code 100, subcode 33 otherwise), and never for accounts created
 * with a phone number. The picture URL expires, so callers copy the image.
 */
export async function getMessengerProfile(
  psid: string,
  pageAccessToken: string,
  fetchImpl: Fetch = fetch,
): Promise<MessengerProfileResult> {
  try {
    const profile = await graphRequest<{
      first_name?: string;
      last_name?: string;
      name?: string;
      profile_pic?: string;
    }>(fetchImpl, "GET", encodeURIComponent(psid), {
      access_token: pageAccessToken,
      fields: "first_name,last_name,profile_pic",
    });
    const name =
      [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
      profile.name;
    return {
      ok: true,
      name: name?.trim() || null,
      pictureUrl:
        typeof profile.profile_pic === "string" ? profile.profile_pic : null,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof MetaGraphError
          ? error
          : new MetaGraphError(String(error), 0),
    };
  }
}

/**
 * An Instagram customer's name and profile picture. Meta answers once the
 * customer has written to the account, unless they have blocked it.
 */
export async function getInstagramProfile(
  igsid: string,
  pageAccessToken: string,
  fetchImpl: Fetch = fetch,
): Promise<MessengerProfileResult> {
  try {
    const profile = await graphRequest<{
      name?: string;
      username?: string;
      profile_pic?: string;
    }>(fetchImpl, "GET", encodeURIComponent(igsid), {
      access_token: pageAccessToken,
      fields: "name,username,profile_pic",
    });
    return {
      ok: true,
      name: profile.name?.trim() || profile.username?.trim() || null,
      pictureUrl:
        typeof profile.profile_pic === "string" ? profile.profile_pic : null,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof MetaGraphError
          ? error
          : new MetaGraphError(String(error), 0),
    };
  }
}

/**
 * A Messenger customer's name from the Page's conversation with them.
 *
 * The Conversations API names a thread's participants with only the Page's
 * messaging permissions, so it still names customers while the app lacks
 * Advanced Access to user profiles. It gives no picture; the profile API
 * remains the only source of one. The participant's email is ignored.
 */
export async function getMessengerConversationName(
  pageId: string,
  psid: string,
  pageAccessToken: string,
  fetchImpl: Fetch = fetch,
  platform: MetaChannel = "messenger",
): Promise<string | null> {
  try {
    const result = await graphRequest<{
      data?: Array<{
        participants?: {
          data?: Array<{ id?: string; name?: string; username?: string }>;
        };
      }>;
    }>(fetchImpl, "GET", `${encodeURIComponent(pageId)}/conversations`, {
      access_token: pageAccessToken,
      platform,
      user_id: psid,
      fields: "participants",
    });
    for (const conversation of result.data ?? []) {
      const person = conversation.participants?.data?.find(
        (participant) => participant.id === psid,
      );
      const name = person?.name?.trim() || person?.username?.trim();
      if (name) return name;
    }
    return null;
  } catch {
    return null;
  }
}

/** True for Meta's "the app may not read this profile" answer. */
export function isProfilePermissionError(error: MetaGraphError): boolean {
  return error.code === 100 && error.subcode === 33;
}

const MESSENGER_ATTACHMENT_HOSTS = [
  "fbcdn.net",
  "fbsbx.com",
  "facebook.com",
  // Instagram's own CDN.
  "cdninstagram.com",
];
const MESSENGER_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

function allowedAttachmentHost(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    MESSENGER_ATTACHMENT_HOSTS.some(
      (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
    )
  );
}

/**
 * Download a Messenger attachment from Meta's CDN. Only Meta hosts are
 * fetched, so a forged payload cannot make the server read internal URLs.
 */
export async function downloadMessengerAttachment(
  url: string,
  fetchImpl: Fetch = fetch,
): Promise<{ data: Uint8Array; contentType: string | null }> {
  if (!allowedAttachmentHost(url)) {
    throw new Error("Messenger attachment has an invalid file URL");
  }
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(30_000),
    redirect: "follow",
  });
  if (response.url && !allowedAttachmentHost(response.url)) {
    throw new Error("Messenger attachment redirected to an invalid file URL");
  }
  if (!response.ok || !response.body) {
    throw new Error(
      `Messenger attachment download failed: HTTP ${response.status}`,
    );
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MESSENGER_ATTACHMENT_MAX_BYTES) {
    throw new Error("Messenger attachment exceeds the download limit");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MESSENGER_ATTACHMENT_MAX_BYTES) {
      await reader.cancel();
      throw new Error("Messenger attachment exceeds the download limit");
    }
    chunks.push(value);
  }
  const data = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { data, contentType: response.headers.get("content-type") };
}

export type MessengerOutboundMessage =
  | { text: string }
  | {
      attachment: {
        type: "image" | "video" | "audio" | "file";
        payload: { url: string; is_reusable?: false };
      };
    };

/**
 * Send one message from a Page to a customer, as a reply inside the 24-hour
 * window. Returns Messenger's message ID.
 */
export async function sendMessengerMessage(
  input: {
    pageId: string;
    pageAccessToken: string;
    psid: string;
    message: MessengerOutboundMessage;
    channel?: MetaChannel;
  },
  fetchImpl: Fetch = fetch,
): Promise<string> {
  const result = await graphRequest<{ message_id?: string }>(
    fetchImpl,
    "POST",
    `${encodeURIComponent(input.pageId)}/messages`,
    {
      access_token: input.pageAccessToken,
      recipient: JSON.stringify({ id: input.psid }),
      // Instagram's Send API takes no messaging type.
      ...(input.channel === "instagram" ? {} : { messaging_type: "RESPONSE" }),
      message: JSON.stringify(input.message),
    },
  );
  if (!result.message_id) {
    throw new MetaGraphError("Meta returned no message ID", 200);
  }
  return result.message_id;
}

/** Show or hide "typing…" for the customer, or mark their message seen. */
export async function sendMessengerSenderAction(
  input: {
    pageId: string;
    pageAccessToken: string;
    psid: string;
    action: "typing_on" | "typing_off" | "mark_seen";
  },
  fetchImpl: Fetch = fetch,
): Promise<void> {
  await graphRequest(
    fetchImpl,
    "POST",
    `${encodeURIComponent(input.pageId)}/messages`,
    {
      access_token: input.pageAccessToken,
      recipient: JSON.stringify({ id: input.psid }),
      sender_action: input.action,
    },
  );
}
