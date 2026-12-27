import type { Kysely } from "kysely";
import { ensureContactHonorificSchema } from "../contact-honorific-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureContactHonorificSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Contact honorific is a forward-only migration");
}
