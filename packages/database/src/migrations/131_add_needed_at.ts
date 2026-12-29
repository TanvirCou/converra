import type { Kysely } from "kysely";
import { ensureNeededAtSchema } from "../needed-at-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureNeededAtSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("The time an order is needed is a forward-only migration");
}
