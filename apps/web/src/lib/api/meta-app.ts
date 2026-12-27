/**
 * Workspace Meta (Facebook) app settings, used to connect Messenger Pages and
 * Instagram accounts.
 * The app secret is write-only: the API returns only its last four characters.
 */

import { fetchWithAuth } from "./client.js";

/** What the Meta dashboard asks for that Converra fills in itself. */
export interface MetaSetupValues {
  appDomain: string;
  /** Site URL of the Website platform, on the App Domain. */
  siteUrl?: string;
  privacyPolicyUrl: string;
  dataDeletionUrl: string;
  oauthRedirectUrl: string;
  webhookFields: string[];
  instagramWebhookFields?: string[];
}

/** The networks connected through the workspace's Meta app. */
export type MetaChannel = "messenger" | "instagram";

export type MetaAppSettings =
  | {
      configured: false;
      canStoreCredentials: boolean;
      pagesUnavailableReason?: string | null;
      setup?: MetaSetupValues;
    }
  | {
      configured: true;
      canStoreCredentials: true;
      appId: string;
      appSecretHint: string;
      verifyToken: string;
      webhookUrl: string;
      /** Add to "Valid OAuth Redirect URIs" in Facebook Login settings. */
      oauthRedirectUrl: string;
      updatedAt: string;
      /** Why Pages cannot be connected yet, or null when they can. */
      pagesUnavailableReason: string | null;
      setup?: MetaSetupValues;
    };

export interface MetaPageChoice {
  id: string;
  name: string;
  pictureUrl: string | null;
  connected: boolean;
  /** The Instagram handle, when this is an Instagram account. */
  username?: string | null;
}

export interface MetaLoginResult {
  channel?: MetaChannel;
  pages: MetaPageChoice[];
  ticket: string;
  /** Shared Pages with no professional Instagram account linked to them. */
  pagesWithoutInstagram?: string[];
}

export interface MetaPageConnectResult {
  pageId: string;
  name: string;
  channelAccountId: string | null;
  status: "connected" | "error" | "skipped";
  error?: string;
}

/** The Facebook login link that asks the user to share their Pages. */
export function getMetaLoginUrl(
  channel: MetaChannel = "messenger",
): Promise<{ url: string }> {
  return fetchWithAuth<{ url: string }>(
    `/channel-apps/meta/pages/login-url?channel=${channel}`,
    { method: "POST" },
  );
}

/** Trade Facebook's one-time code for the user's Pages. */
export function exchangeMetaLoginCode(input: {
  code: string;
  state: string;
}): Promise<MetaLoginResult> {
  return fetchWithAuth("/channel-apps/meta/pages/exchange", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Connect the chosen Pages. The ticket carries their tokens, sealed. */
export function connectMetaPages(input: {
  ticket: string;
  pageIds: string[];
}): Promise<{
  results: MetaPageConnectResult[];
  /** Why Instagram messages will not arrive yet, or null when they will. */
  webhookWarning?: string | null;
}> {
  return fetchWithAuth("/channel-apps/meta/pages/connect", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

function readMetaState(state: string): { c?: unknown; ch?: unknown } {
  try {
    const payload = state.split(".")[0] ?? "";
    return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}

/**
 * The workspace a Facebook login was started from. The state is signed by the
 * API; this only reads the workspace id so the callback can talk to it.
 */
export function workspaceFromMetaState(state: string): string | null {
  const { c } = readMetaState(state);
  return typeof c === "string" ? c : null;
}

/** The network a Facebook login was started for, to word the page. */
export function channelFromMetaState(state: string): MetaChannel {
  return readMetaState(state).ch === "instagram" ? "instagram" : "messenger";
}

export type MetaAppCheckResult =
  | { ok: true; appName: string }
  | { ok: false; error: string };

export function getMetaAppSettings(): Promise<MetaAppSettings> {
  return fetchWithAuth<MetaAppSettings>("/channel-apps/meta");
}

export function saveMetaAppSettings(input: {
  appId: string;
  appSecret?: string;
}): Promise<MetaAppSettings> {
  return fetchWithAuth<MetaAppSettings>("/channel-apps/meta", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function checkMetaAppSettings(input: {
  appId?: string;
  appSecret?: string;
}): Promise<MetaAppCheckResult> {
  return fetchWithAuth<MetaAppCheckResult>("/channel-apps/meta/check", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteMetaAppSettings(): Promise<{ deleted: boolean }> {
  return fetchWithAuth<{ deleted: boolean }>("/channel-apps/meta", {
    method: "DELETE",
  });
}
