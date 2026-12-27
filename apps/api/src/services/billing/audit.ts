import type { Database } from "@converra/database";
import type { Transaction } from "kysely";

/** `actorId` is null when the system acted, for example on a gateway payment. */
export async function writePlatformAudit(
  trx: Transaction<Database>,
  entry: {
    actorId: string | null;
    companyId?: string | null;
    action: string;
    details?: Record<string, unknown>;
  },
) {
  await trx
    .insertInto("platform_audit_logs")
    .values({
      actor_id: entry.actorId,
      company_id: entry.companyId ?? null,
      action: entry.action,
      details: JSON.stringify(entry.details ?? {}),
    })
    .execute();
}
