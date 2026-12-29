import type { Kysely } from "kysely";
import { ensureAiPicturesSchema } from "../ai-pictures-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureAiPicturesSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("AI pictures are a forward-only migration");
}
