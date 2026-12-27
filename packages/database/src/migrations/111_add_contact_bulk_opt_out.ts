import type { Kysely } from "kysely";
import { ensureContactBulkOptOutSchema } from "../contact-bulk-opt-out-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureContactBulkOptOutSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Contact broadcast opt-out is a forward-only migration");
}
