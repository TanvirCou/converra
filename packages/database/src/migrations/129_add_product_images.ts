import type { Kysely } from "kysely";
import { ensureProductImageSchema } from "../product-image-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureProductImageSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Product images are a forward-only migration");
}
