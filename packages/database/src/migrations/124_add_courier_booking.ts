import type { Kysely } from "kysely";
import { ensureCourierBookingSchema } from "../courier-booking-schema.js";
import { getTenantSchemas } from "./migration-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const schema of await getTenantSchemas(db)) {
    await ensureCourierBookingSchema(db, schema);
  }
}

export async function down(): Promise<void> {
  throw new Error("Courier booking is a forward-only migration");
}
