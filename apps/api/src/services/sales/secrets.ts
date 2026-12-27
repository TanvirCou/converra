import { ServiceUnavailableError } from "../../lib/errors.js";
import {
  canStoreChannelCredentials,
  configuredCipher,
} from "../channel-credential.service.js";

export type SalesSecretKind =
  | "steadfast_api_key"
  | "steadfast_secret_key"
  | "steadfast_webhook_key"
  | "steadfast_webhook_secret"
  | "google_server_key"
  | "paystation_password"
  | "gemini_api_key"
  | "admin_totp";

const associatedData = (companyId: string, kind: SalesSecretKind) =>
  `sales-secret:v1:${companyId}:${kind}`;

/** Encrypt with the credential keyring, bound to this workspace and use. */
export function sealSecret(
  companyId: string,
  kind: SalesSecretKind,
  plaintext: string,
): string {
  if (!canStoreChannelCredentials()) {
    throw new ServiceUnavailableError(
      "This server has no credential encryption key, so it cannot store API keys. Ask the operator to set CHANNEL_CREDENTIAL_ENCRYPTION_KEYS.",
    );
  }
  const sealed = configuredCipher().encrypt(
    plaintext,
    associatedData(companyId, kind),
  );
  return [
    sealed.keyVersion,
    sealed.nonce.toString("base64"),
    sealed.authTag.toString("base64"),
    sealed.encryptedValue.toString("base64"),
  ].join(".");
}

export function openSecret(
  companyId: string,
  kind: SalesSecretKind,
  stored: string | null,
): string {
  if (!stored) return "";
  // The key version may itself contain dots; base64 never does.
  const parts = stored.split(".");
  const [nonce, authTag, encryptedValue] = parts
    .slice(-3)
    .map((part) => Buffer.from(part, "base64"));
  return configuredCipher().decrypt(
    {
      keyVersion: parts.slice(0, -3).join("."),
      nonce,
      authTag,
      encryptedValue,
    },
    associatedData(companyId, kind),
  );
}
