import type { Kysely } from "kysely";
import { ensureStockRiderSchema } from "../stock-rider-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureStockRiderSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Stock and riders are a forward-only migration");
}
