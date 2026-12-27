import { db } from "@converra/database";
import { createLogger, formatError } from "../lib/logger.js";
import {
  hasActiveFeature,
  syncConnectionAllowance,
} from "./billing/entitlements.service.js";
import { settleOpenCheckouts } from "./billing/checkout.service.js";
import { sendBillingReminders } from "./billing/reminders.service.js";
import { getSalesDb } from "./sales/context.js";
import { recordEvent, syncSteadfastOrders } from "./sales/courier.service.js";

const logger = createLogger("SaasScheduler");
const INTERVAL_MS = 5 * 60_000;
const EVENT_RETENTION_MS = 90 * 86_400_000;
/** 5:00 PM in Bangladesh, once a day. */
const SYNC_HOUR_UTC = 11;
/** A failed run is tried again after this long, a few times. */
const RETRY_AFTER_MS = 30 * 60_000;
const MAX_FAILURES = 3;
/** Of 50 orders each. */
const MAX_BATCHES = 4;

/** The most recent scheduled courier run at or before `now`. */
export function latestSyncSlot(now: Date): Date {
  const slot = new Date(now);
  slot.setUTCHours(SYNC_HOUR_UTC, 0, 0, 0);
  if (slot > now) slot.setUTCDate(slot.getUTCDate() - 1);
  return slot;
}

/** Run the scheduled courier sync of one workspace, at most once per slot. */
export async function runScheduledCourierSync(
  companyId: string,
  now = new Date(),
): Promise<boolean> {
  if (!(await hasActiveFeature(companyId, "courier"))) return false;
  const salesDb = getSalesDb(companyId);
  const slot = latestSyncSlot(now);
  const runs = await salesDb
    .selectFrom("salesWebhookEvents")
    .select("status")
    .where("provider", "=", "steadfast_cron")
    .where("createdAt", ">=", slot)
    .orderBy("createdAt", "desc")
    .limit(MAX_FAILURES)
    .execute();
  const mayRetry = runs[0]?.status === "failed" && runs.length < MAX_FAILURES;
  // The update is the claim: only one API replica wins a slot.
  const claimed = await salesDb
    .updateTable("salesCourierConfigs")
    .set({ lastAutoSyncAt: now })
    .where("provider", "=", "steadfast")
    .where("isActive", "=", true)
    .where("apiKey", "is not", null)
    .where((eb) =>
      eb.or([
        eb("lastAutoSyncAt", "is", null),
        eb("lastAutoSyncAt", "<", slot),
        ...(mayRetry
          ? [
              eb(
                "lastAutoSyncAt",
                "<",
                new Date(now.getTime() - RETRY_AFTER_MS),
              ),
            ]
          : []),
      ]),
    )
    .executeTakeFirst();
  if (claimed.numUpdatedRows === 0n) return false;

  const totals = { checkedCount: 0, updatedCount: 0 };
  let error: string | null = null;
  try {
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const result = await syncSteadfastOrders({ companyId, db: salesDb });
      totals.checkedCount += result.checkedCount;
      totals.updatedCount += result.updatedCount;
      if (result.checkedCount < 50) break;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : "Sync failed";
  }
  await recordEvent(salesDb, {
    provider: "steadfast_cron",
    eventType: "scheduled_sync",
    payload: totals,
    status: error ? "failed" : "success",
    error,
  });
  await salesDb
    .deleteFrom("salesWebhookEvents")
    .where("createdAt", "<", new Date(now.getTime() - EVENT_RETENTION_MS))
    .execute();
  return true;
}

export async function runSaasCycle(): Promise<void> {
  // An ended subscription must release its WhatsApp workers even when nobody
  // opens the workspace.
  await syncConnectionAllowance(db);
  await settleOpenCheckouts();
  try {
    await sendBillingReminders();
  } catch (err) {
    logger.error({ err: formatError(err) }, "Billing reminders failed");
  }
  const connected = await db
    .selectFrom("sales_webhook_routes as r")
    .innerJoin("companies as c", "c.id", "r.company_id")
    .select("r.company_id")
    .where("r.provider", "=", "steadfast")
    .where("c.status", "=", "active")
    .execute();
  for (const { company_id: companyId } of connected) {
    if (stopped) return;
    try {
      await runScheduledCourierSync(companyId);
    } catch (err) {
      logger.error(
        { companyId, err: formatError(err) },
        "Scheduled courier sync failed",
      );
    }
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let stopped = true;

export function initializeSaasScheduler(): void {
  if (!stopped) return;
  stopped = false;
  const cycle = async () => {
    running = runSaasCycle().catch((err) => {
      logger.error({ err: formatError(err) }, "SaaS cycle failed");
    });
    await running;
    // From completion, so a slow cycle never overlaps the next one.
    if (!stopped) timer = setTimeout(cycle, INTERVAL_MS);
  };
  timer = setTimeout(cycle, 5_000);
}

export async function shutdownSaasScheduler(): Promise<void> {
  stopped = true;
  if (timer) clearTimeout(timer);
  timer = null;
  await running;
}
