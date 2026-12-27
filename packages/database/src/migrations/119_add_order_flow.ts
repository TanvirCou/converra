import type { Kysely } from "kysely";
import { ensureOrderFlowSchema } from "../order-flow-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureOrderFlowSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Order flow is a forward-only migration");
}
