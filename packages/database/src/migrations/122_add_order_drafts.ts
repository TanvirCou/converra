import type { Kysely } from "kysely";
import { ensureOrderDraftSchema } from "../order-draft-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureOrderDraftSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Order drafts are a forward-only migration");
}
