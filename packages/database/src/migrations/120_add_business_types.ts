import type { Kysely } from "kysely";
import { ensureBusinessTypeSchema } from "../business-type-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureBusinessTypeSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Business types are a forward-only migration");
}
