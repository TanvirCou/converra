import type { Kysely } from "kysely";
import { ensurePaymentSchema } from "../payment-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensurePaymentSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Payments are a forward-only migration");
}
