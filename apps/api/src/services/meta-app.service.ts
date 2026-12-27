/**
 * Per-workspace Meta (Facebook) app settings for Messenger.
 *
 * The app id is public. The app secret, the webhook verify token and the
 * webhook route key are secrets: they are stored only as AES-256-GCM
 * ciphertext (the channel credential keyring) and the app secret is never
 * returned to a client after it is saved, only its last four characters.
 */

import { createHash, randomBytes } from "node:crypto";
import { db, type MetaAppCredentialKind } from "@converra/database";
import {
  type ChannelCredentialCipher,
  configuredCipher,
} from "./channel-credential.service.js";

export const META_APP_ID_PATTERN = /^[0-9]{5,32}$/;
export const META_APP_SECRET_PATTERN = /^[A-Za-z0-9]{16,128}$/;

export interface MetaAppSettingsView {
  appId: string;
  /** Last four characters of the app secret, for recognising it. */
  appSecretHint: string;
  /** Shown so it can be pasted into the Meta app's webhook settings. */
  verifyToken: string;
  /** Secret path segment of this workspace's webhook URL. */
  webhookKey: string;
  updatedAt: Date;
}

export class MetaAppValidationError extends Error {}

function associatedData(companyId: string, kind: MetaAppCredentialKind) {
  return `meta-app-credential:v1:${companyId}:${kind}`;
}

/** URL-safe random secret, 43 characters (fits the ingress route key rule). */
function randomSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function hashWebhookKey(webhookKey: string): string {
  return createHash("sha256").update(webhookKey).digest("hex");
}

export function secretHint(secret: string): string {
  return secret.slice(-4);
}

async function writeCredential(
  // biome-ignore lint/suspicious/noExplicitAny: Kysely transaction or db
  trx: any,
  cipher: ChannelCredentialCipher,
  companyId: string,
  kind: MetaAppCredentialKind,
  plaintext: string,
): Promise<void> {
  const encrypted = cipher.encrypt(plaintext, associatedData(companyId, kind));
  const values = {
    encrypted_value: encrypted.encryptedValue,
    nonce: encrypted.nonce,
    auth_tag: encrypted.authTag,
    key_version: encrypted.keyVersion,
  };
  await trx
    .insertInto("meta_app_credentials")
    .values({ company_id: companyId, credential_kind: kind, ...values })
    // biome-ignore lint/suspicious/noExplicitAny: Kysely conflict builder
    .onConflict((oc: any) =>
      oc
        .columns(["company_id", "credential_kind"])
        .doUpdateSet({ ...values, rotated_at: new Date() }),
    )
    .execute();
}

/** Decrypt one stored secret, or null when it was never saved. */
export async function readMetaAppCredential(
  companyId: string,
  kind: MetaAppCredentialKind,
  cipher: ChannelCredentialCipher = configuredCipher(),
): Promise<string | null> {
  const stored = await db
    .selectFrom("meta_app_credentials")
    .select(["encrypted_value", "nonce", "auth_tag", "key_version"])
    .where("company_id", "=", companyId)
    .where("credential_kind", "=", kind)
    .executeTakeFirst();
  if (!stored) return null;
  return cipher.decrypt(
    {
      encryptedValue: stored.encrypted_value,
      nonce: stored.nonce,
      authTag: stored.auth_tag,
      keyVersion: stored.key_version,
    },
    associatedData(companyId, kind),
  );
}

/** The workspace's Meta app settings, or null when none are saved. */
export async function getMetaAppSettings(
  companyId: string,
  cipher: ChannelCredentialCipher = configuredCipher(),
): Promise<MetaAppSettingsView | null> {
  const row = await db
    .selectFrom("meta_app_settings")
    .select(["app_id", "app_secret_hint", "updated_at"])
    .where("company_id", "=", companyId)
    .executeTakeFirst();
  if (!row) return null;
  const [verifyToken, webhookKey] = await Promise.all([
    readMetaAppCredential(companyId, "verify_token", cipher),
    readMetaAppCredential(companyId, "webhook_key", cipher),
  ]);
  if (!verifyToken || !webhookKey) return null;
  return {
    appId: row.app_id,
    appSecretHint: row.app_secret_hint,
    verifyToken,
    webhookKey,
    updatedAt: row.updated_at,
  };
}

/**
 * Save the Meta app. The app secret is required the first time and optional
 * afterwards (leave it out to keep the stored one). The verify token and the
 * webhook key are generated once and kept, so the URL pasted into Meta keeps
 * working when the app id or secret is updated.
 */
export async function saveMetaAppSettings(
  companyId: string,
  userId: string,
  input: { appId: string; appSecret?: string },
  cipher: ChannelCredentialCipher = configuredCipher(),
): Promise<MetaAppSettingsView> {
  const appId = input.appId.trim();
  const appSecret = input.appSecret?.trim() || undefined;
  if (!META_APP_ID_PATTERN.test(appId)) {
    throw new MetaAppValidationError("App ID must be 5 to 32 digits");
  }
  if (appSecret !== undefined && !META_APP_SECRET_PATTERN.test(appSecret)) {
    throw new MetaAppValidationError(
      "App secret must be 16 to 128 letters and numbers",
    );
  }

  await db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("meta_app_settings")
      .select(["company_id"])
      .where("company_id", "=", companyId)
      .forUpdate()
      .executeTakeFirst();

    if (!existing) {
      if (!appSecret) {
        throw new MetaAppValidationError("App secret is required");
      }
      const webhookKey = randomSecret();
      await trx
        .insertInto("meta_app_settings")
        .values({
          company_id: companyId,
          app_id: appId,
          app_secret_hint: secretHint(appSecret),
          webhook_key_hash: hashWebhookKey(webhookKey),
          updated_by: userId,
        })
        .execute();
      await writeCredential(trx, cipher, companyId, "app_secret", appSecret);
      await writeCredential(
        trx,
        cipher,
        companyId,
        "verify_token",
        randomSecret(),
      );
      await writeCredential(trx, cipher, companyId, "webhook_key", webhookKey);
      return;
    }

    await trx
      .updateTable("meta_app_settings")
      .set({
        app_id: appId,
        ...(appSecret ? { app_secret_hint: secretHint(appSecret) } : {}),
        updated_by: userId,
        updated_at: new Date(),
      })
      .where("company_id", "=", companyId)
      .execute();
    if (appSecret) {
      await writeCredential(trx, cipher, companyId, "app_secret", appSecret);
    }
  });

  const saved = await getMetaAppSettings(companyId, cipher);
  if (!saved) throw new Error("Meta app settings were not saved");
  return saved;
}

/** Remove the workspace's Meta app and all of its secrets. */
export async function deleteMetaAppSettings(
  companyId: string,
): Promise<boolean> {
  const result = await db
    .deleteFrom("meta_app_settings")
    .where("company_id", "=", companyId)
    .executeTakeFirst();
  return Number(result.numDeletedRows) > 0;
}

export type MetaAppCheckResult =
  | { ok: true; appName: string }
  | { ok: false; error: string };

/**
 * Ask Meta whether the app id and secret belong together, using an app access
 * token ("id|secret"). The secret only travels to graph.facebook.com.
 */
export async function checkMetaAppCredentials(
  appId: string,
  appSecret: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MetaAppCheckResult> {
  const url = new URL(
    `https://graph.facebook.com/${encodeURIComponent(appId)}`,
  );
  url.searchParams.set("fields", "name");
  url.searchParams.set("access_token", `${appId}|${appSecret}`);
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json().catch(() => null)) as {
      name?: string;
      error?: { message?: string };
    } | null;
    if (response.ok && body?.name) return { ok: true, appName: body.name };
    return {
      ok: false,
      error:
        body?.error?.message ?? `Meta answered with HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Could not reach Meta: ${error.message}`
          : "Could not reach Meta",
    };
  }
}

/** The workspace whose Meta webhook URL ends in this key, or null. */
export async function findCompanyByWebhookKey(
  webhookKey: string,
): Promise<{ companyId: string; appId: string } | null> {
  const row = await db
    .selectFrom("meta_app_settings")
    .select(["company_id", "app_id"])
    .where("webhook_key_hash", "=", hashWebhookKey(webhookKey))
    .executeTakeFirst();
  return row ? { companyId: row.company_id, appId: row.app_id } : null;
}
