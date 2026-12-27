import { describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { ChannelCredentialCipher } from "./channel-credential.service.js";
import {
  deleteMetaAppSettings,
  getMetaAppSettings,
  hashWebhookKey,
  MetaAppValidationError,
  readMetaAppCredential,
  saveMetaAppSettings,
} from "./meta-app.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

// Fixed, non-secret test keyring (same shape as production's).
const cipher = new ChannelCredentialCipher(
  "v1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
  "v1",
);
const SECRET = "abcdef0123456789abcdef0123456789";
const NEW_SECRET = "fedcba9876543210fedcba9876543210";

async function withCompany(
  run: (companyId: string, userId: string) => Promise<void>,
): Promise<void> {
  const companyId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db
    .insertInto("users")
    .values({
      id: userId,
      email: `meta-${userId}@example.com`,
      password_hash: "x",
    })
    .execute();
  await db
    .insertInto("companies")
    .values({
      id: companyId,
      name: "Meta app test",
      schema_name: `tenant_${companyId.replaceAll("-", "_")}`,
      status: "active",
    })
    .execute();
  try {
    await run(companyId, userId);
  } finally {
    await db.deleteFrom("companies").where("id", "=", companyId).execute();
    await db.deleteFrom("users").where("id", "=", userId).execute();
  }
}

describe("meta app settings", () => {
  integrationTest("requires the app secret the first time", async () => {
    await withCompany(async (companyId, userId) => {
      await expect(
        saveMetaAppSettings(
          companyId,
          userId,
          { appId: "123456789012345" },
          cipher,
        ),
      ).rejects.toBeInstanceOf(MetaAppValidationError);
      expect(await getMetaAppSettings(companyId, cipher)).toBeNull();
    });
  });

  integrationTest(
    "stores the secret encrypted and shows only its last four characters",
    async () => {
      await withCompany(async (companyId, userId) => {
        const saved = await saveMetaAppSettings(
          companyId,
          userId,
          { appId: "123456789012345", appSecret: SECRET },
          cipher,
        );
        expect(saved.appId).toBe("123456789012345");
        expect(saved.appSecretHint).toBe("6789");
        expect(saved.verifyToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(saved.webhookKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(saved).not.toHaveProperty("appSecret");

        // Nothing readable at rest: no plaintext secret in any column.
        const settings = await db
          .selectFrom("meta_app_settings")
          .selectAll()
          .where("company_id", "=", companyId)
          .executeTakeFirstOrThrow();
        expect(JSON.stringify(settings)).not.toContain(SECRET);
        expect(settings.webhook_key_hash).toBe(
          hashWebhookKey(saved.webhookKey),
        );
        const credentials = await db
          .selectFrom("meta_app_credentials")
          .selectAll()
          .where("company_id", "=", companyId)
          .execute();
        expect(credentials.map((row) => row.credential_kind).sort()).toEqual([
          "app_secret",
          "verify_token",
          "webhook_key",
        ]);
        for (const row of credentials) {
          expect(row.encrypted_value.toString("utf8")).not.toContain(SECRET);
        }

        expect(
          await readMetaAppCredential(companyId, "app_secret", cipher),
        ).toBe(SECRET);
      });
    },
  );

  integrationTest(
    "keeps the secret, verify token and webhook URL when only the app id changes",
    async () => {
      await withCompany(async (companyId, userId) => {
        const first = await saveMetaAppSettings(
          companyId,
          userId,
          { appId: "123456789012345", appSecret: SECRET },
          cipher,
        );
        const updated = await saveMetaAppSettings(
          companyId,
          userId,
          { appId: "999999999999999" },
          cipher,
        );
        expect(updated.appId).toBe("999999999999999");
        expect(updated.appSecretHint).toBe("6789");
        expect(updated.verifyToken).toBe(first.verifyToken);
        expect(updated.webhookKey).toBe(first.webhookKey);
        expect(
          await readMetaAppCredential(companyId, "app_secret", cipher),
        ).toBe(SECRET);

        const rotated = await saveMetaAppSettings(
          companyId,
          userId,
          { appId: "999999999999999", appSecret: NEW_SECRET },
          cipher,
        );
        expect(rotated.appSecretHint).toBe("3210");
        expect(rotated.webhookKey).toBe(first.webhookKey);
        expect(
          await readMetaAppCredential(companyId, "app_secret", cipher),
        ).toBe(NEW_SECRET);
      });
    },
  );

  integrationTest("binds ciphertext to its workspace", async () => {
    await withCompany(async (companyId, userId) => {
      await saveMetaAppSettings(
        companyId,
        userId,
        { appId: "123456789012345", appSecret: SECRET },
        cipher,
      );
      const row = await db
        .selectFrom("meta_app_credentials")
        .selectAll()
        .where("company_id", "=", companyId)
        .where("credential_kind", "=", "app_secret")
        .executeTakeFirstOrThrow();
      // Copied to another workspace, the ciphertext does not decrypt.
      expect(() =>
        cipher.decrypt(
          {
            encryptedValue: row.encrypted_value,
            nonce: row.nonce,
            authTag: row.auth_tag,
            keyVersion: row.key_version,
          },
          `meta-app-credential:v1:${crypto.randomUUID()}:app_secret`,
        ),
      ).toThrow();
    });
  });

  integrationTest("deleting removes the app and every secret", async () => {
    await withCompany(async (companyId, userId) => {
      await saveMetaAppSettings(
        companyId,
        userId,
        { appId: "123456789012345", appSecret: SECRET },
        cipher,
      );
      expect(await deleteMetaAppSettings(companyId)).toBe(true);
      expect(await getMetaAppSettings(companyId, cipher)).toBeNull();
      const left = await db
        .selectFrom("meta_app_credentials")
        .select("company_id")
        .where("company_id", "=", companyId)
        .execute();
      expect(left).toHaveLength(0);
      expect(await deleteMetaAppSettings(companyId)).toBe(false);
    });
  });
});
