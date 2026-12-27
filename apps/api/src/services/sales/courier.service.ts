import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db as publicDb, type SalesOrderStatus } from "@converra/database";
import {
  type CourierConfigDTO,
  type CourierSyncResult,
  extractDistrictFromText,
  type WebhookEventsResponseDTO,
} from "@converra/shared";
import { env } from "../../lib/env.js";
import { AppError } from "../../lib/errors.js";
import { createLogger, formatError } from "../../lib/logger.js";
import type { Entitlements } from "../billing/entitlements.service.js";
import { findBusinessMatch } from "./businesses.service.js";
import {
  normalizePhone,
  num,
  reserveQuota,
  type SalesContext,
  type SalesDb,
  SalesError,
  text,
} from "./context.js";
import { resolveDualGeocoding } from "./geocoding.js";
import { getGeocodingKeys } from "./map-settings.service.js";
import { openSecret, sealSecret } from "./secrets.js";
import { mapCourierStatus } from "./status.js";
import { settleStock } from "./stock.service.js";

const logger = createLogger("SalesCourier");
const PROVIDER = "steadfast";
const API_BASE = "https://portal.packzy.com/api/v1";
const SYNC_BATCH = 50;

type Scope = Pick<SalesContext, "db" | "companyId">;
interface Credentials {
  apiKey: string;
  secretKey: string;
}

export const readConfig = (db: SalesDb) =>
  db
    .selectFrom("salesCourierConfigs")
    .selectAll()
    .where("provider", "=", PROVIDER)
    .executeTakeFirst();

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

export async function steadfast(
  path: string,
  credentials: Credentials,
  body?: Record<string, unknown>,
) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...(body && { method: "POST", body: JSON.stringify(body) }),
    headers: {
      "Api-Key": credentials.apiKey,
      "Secret-Key": credentials.secretKey,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(body ? 20_000 : 10_000),
  });
  const data = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  return { ok: response.ok, status: response.status, data };
}

export function readCredentials(
  companyId: string,
  config: { apiKey: string | null; secretKey: string | null } | undefined,
): Credentials | null {
  if (!config?.apiKey || !config.secretKey) return null;
  return {
    apiKey: openSecret(companyId, "steadfast_api_key", config.apiKey),
    secretKey: openSecret(companyId, "steadfast_secret_key", config.secretKey),
  };
}

/** Never returns a stored secret; the webhook address is the one exception. */
export async function getCourierConfig(
  ctx: SalesContext,
): Promise<CourierConfigDTO> {
  const config = await readConfig(ctx.db);
  const credentials = readCredentials(ctx.companyId, config);
  const webhookKey = openSecret(
    ctx.companyId,
    "steadfast_webhook_key",
    config?.webhookKey ?? null,
  );
  const origin = (env.CHANNEL_INGRESS_PUBLIC_URL || env.APP_URL).replace(
    /\/+$/,
    "",
  );
  return {
    provider: PROVIDER,
    hasCredentials: Boolean(credentials),
    apiKeyHint: credentials ? `••••${credentials.apiKey.slice(-4)}` : null,
    webhookUrl: webhookKey
      ? `${origin}/api/sales-webhooks/${PROVIDER}/${webhookKey}`
      : null,
    hasWebhookSecret: Boolean(config?.webhookSecret),
    isActive: config?.isActive ?? false,
    balance: num(config?.balance),
    lastSyncedAt: config?.lastSyncedAt?.toISOString() ?? null,
    lastTestedAt: config?.lastTestedAt?.toISOString() ?? null,
  };
}

/** Create the workspace's webhook address, replacing any earlier one. */
export async function rotateWebhookUrl(ctx: Scope) {
  const key = randomBytes(24).toString("base64url");
  const webhookKey = sealSecret(ctx.companyId, "steadfast_webhook_key", key);
  await ctx.db
    .insertInto("salesCourierConfigs")
    .values({ provider: PROVIDER, webhookKey })
    .onConflict((oc) =>
      oc.column("provider").doUpdateSet({ webhookKey, updatedAt: new Date() }),
    )
    .execute();
  const route = { key_hash: hashKey(key) };
  await publicDb
    .insertInto("sales_webhook_routes")
    .values({ company_id: ctx.companyId, provider: PROVIDER, ...route })
    .onConflict((oc) =>
      oc.columns(["company_id", "provider"]).doUpdateSet(route),
    )
    .execute();
  return { success: true };
}

async function checkCredentials(credentials: Credentials): Promise<number> {
  const response = await steadfast("/get_balance", credentials).catch(() => {
    throw new SalesError("Steadfast did not answer. Try again shortly.", 503);
  });
  const balance = response.data?.current_balance;
  if (!response.ok || balance === undefined || balance === null) {
    throw new SalesError("Steadfast did not accept these keys.");
  }
  return Number(balance);
}

/** Test the given keys, or the saved ones when none are given. */
export async function testSteadfastConnection(
  ctx: SalesContext,
  input?: Credentials,
) {
  const credentials =
    input ?? readCredentials(ctx.companyId, await readConfig(ctx.db));
  if (!credentials) {
    throw new SalesError("Enter the API key and secret key first.");
  }
  const balance = await checkCredentials(credentials);
  if (!input) {
    await ctx.db
      .updateTable("salesCourierConfigs")
      .set({ balance, lastTestedAt: new Date() })
      .where("provider", "=", PROVIDER)
      .execute();
  }
  return { success: true, balance };
}

export async function saveSteadfastApiCredentials(
  ctx: SalesContext,
  input: Credentials & { password: string },
) {
  const balance = await checkCredentials(input);
  const values = {
    apiKey: sealSecret(ctx.companyId, "steadfast_api_key", input.apiKey),
    secretKey: sealSecret(
      ctx.companyId,
      "steadfast_secret_key",
      input.secretKey,
    ),
    isActive: true,
    balance,
    lastTestedAt: new Date(),
    updatedAt: new Date(),
  };
  const saved = await ctx.db
    .insertInto("salesCourierConfigs")
    .values({ provider: PROVIDER, ...values })
    .onConflict((oc) => oc.column("provider").doUpdateSet(values))
    .returning("webhookKey")
    .executeTakeFirstOrThrow();
  // The scheduler also finds connected workspaces through this address.
  if (!saved.webhookKey) await rotateWebhookUrl(ctx);
  return { success: true, balance };
}

export async function saveWebhookSettings(
  ctx: SalesContext,
  input: { webhookSecret: string; password: string },
) {
  const webhookSecret = sealSecret(
    ctx.companyId,
    "steadfast_webhook_secret",
    input.webhookSecret,
  );
  await ctx.db
    .insertInto("salesCourierConfigs")
    .values({ provider: PROVIDER, webhookSecret })
    .onConflict((oc) =>
      oc
        .column("provider")
        .doUpdateSet({ webhookSecret, updatedAt: new Date() }),
    )
    .execute();
  return { success: true };
}

export async function disconnectSteadfastCourier(ctx: SalesContext) {
  await ctx.db
    .updateTable("salesCourierConfigs")
    .set({
      apiKey: null,
      secretKey: null,
      balance: null,
      lastTestedAt: null,
      isActive: false,
      updatedAt: new Date(),
    })
    .where("provider", "=", PROVIDER)
    .execute();
  return { success: true };
}

/**
 * The most exact way to ask about an order. A consignment ID is a number, and
 * some imported orders hold a tracking code in that field instead. An invoice
 * may be reused at Steadfast, so it comes last.
 */
export function courierLookupPath(order: {
  consignmentId: string | null;
  trackingCode: string | null;
  externalOrderId: string | null;
  courierInvoice: string | null;
  courierRequestedAt: Date | null;
}): string {
  const consignment = order.consignmentId?.trim();
  if (consignment && /^\d+$/.test(consignment)) {
    return `/status_by_cid/${consignment}`;
  }
  const tracking = order.trackingCode?.trim() || consignment;
  if (tracking)
    return `/status_by_trackingcode/${encodeURIComponent(tracking)}`;
  const invoice = order.courierRequestedAt
    ? order.courierInvoice
    : order.externalOrderId;
  return `/status_by_invoice/${encodeURIComponent(invoice?.trim() ?? "")}`;
}

/**
 * Ask Steadfast about open orders, least recently checked first, so a long
 * backlog is worked through over successive runs.
 */
export async function syncSteadfastOrders(
  ctx: Scope,
): Promise<CourierSyncResult> {
  const credentials = readCredentials(ctx.companyId, await readConfig(ctx.db));
  if (!credentials) {
    throw new SalesError("Connect Steadfast in Sales settings first.");
  }
  const pending = await ctx.db
    .selectFrom("salesOrders")
    .select([
      "id",
      "status",
      "sourceStatusRaw",
      "consignmentId",
      "trackingCode",
      "externalOrderId",
      "courierInvoice",
      "courierRequestedAt",
      "courierBookedAt",
    ])
    .where((eb) =>
      eb.or([
        eb("status", "in", ["PENDING", "UNKNOWN"]),
        // Not final yet: Steadfast can still change these after approval.
        eb("sourceStatusRaw", "like", "%approval_pending"),
      ]),
    )
    .where((eb) =>
      eb.or([
        eb("consignmentId", "is not", null),
        eb("trackingCode", "is not", null),
        eb("courierRequestedAt", "is not", null),
        // Once a parcel was taken back, its number says nothing any more.
        eb.and([
          eb("externalOrderId", "is not", null),
          eb("courierAttempts", "=", 0),
        ]),
      ]),
    )
    .orderBy("courierCheckedAt", (ob) => ob.asc().nullsFirst())
    .limit(SYNC_BATCH)
    .execute();

  let updatedCount = 0;
  let checkedCount = 0;
  let unknownCount = 0;
  let failedCount = 0;
  let failure: SalesError | null = null;
  const queue = [...pending];
  const check = async (order: (typeof pending)[number]) => {
    const response = await steadfast(
      courierLookupPath(order),
      credentials,
    ).catch(() => null);
    if (!response || response.status === 429 || response.status >= 500) {
      failedCount++;
      return;
    }
    if (response.status === 401 || response.status === 403) {
      failure = new SalesError("Steadfast no longer accepts the saved keys.");
      return;
    }
    checkedCount++;
    const raw = String(
      (response.ok && response.data?.delivery_status) || "",
    ).toLowerCase();
    // "unknown" says nothing, so the order keeps what it had.
    const known = mapCourierStatus(raw);
    if (raw && !known) unknownCount++;
    const status = known ?? order.status;
    const changed =
      known !== null &&
      (status !== order.status || raw !== order.sourceStatusRaw);
    const result = await ctx.db.transaction().execute(async (trx) => {
      const updated = await trx
        .updateTable("salesOrders")
        .set({
          courierCheckedAt: new Date(),
          ...(changed && {
            status,
            sourceStatusRaw: raw,
            updatedAt: new Date(),
          }),
          ...(changed &&
            order.courierRequestedAt &&
            !order.courierBookedAt && { courierBookedAt: new Date() }),
        })
        .where("id", "=", order.id)
        // Nor may the parcel have been taken back meanwhile.
        .where("consignmentId", "is not distinct from", order.consignmentId)
        // A webhook or a person may have settled it while we were asking.
        .where("status", "=", order.status)
        .executeTakeFirst();
      if (changed && updated.numUpdatedRows > 0n) {
        await settleStock(trx, null, [order.id], { allowShort: true });
      }
      return updated;
    });
    if (changed && result.numUpdatedRows > 0n) updatedCount++;
  };
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let next = queue.shift(); next && !failure; next = queue.shift()) {
        await check(next);
      }
    }),
  );
  if (failure) throw failure;
  // Nothing got through: say so instead of pretending the check worked.
  if (failedCount > 0 && checkedCount === 0) {
    throw new SalesError("Steadfast did not answer. Try again shortly.", 503);
  }

  const syncedAt = new Date();
  await ctx.db
    .updateTable("salesCourierConfigs")
    .set({ lastSyncedAt: syncedAt })
    .where("provider", "=", PROVIDER)
    .execute();
  return {
    success: true,
    checkedCount,
    updatedCount,
    unknownCount,
    failedCount,
    lastSyncedAt: syncedAt.toISOString(),
  };
}

export async function getRecentWebhookEvents(
  ctx: SalesContext,
  page = 1,
  pageSize = 5,
): Promise<WebhookEventsResponseDTO> {
  const [count, events] = await Promise.all([
    ctx.db
      .selectFrom("salesWebhookEvents")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom("salesWebhookEvents")
      .selectAll()
      .orderBy("createdAt", "desc")
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .execute(),
  ]);
  const total = Number(count.total);
  return {
    events: events.map((event) => {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      return {
        id: event.id,
        provider: event.provider,
        eventType: event.eventType,
        invoice: asText(payload.invoice ?? payload.invoice_id) || null,
        status: asText(payload.status ?? payload.delivery_status) || null,
        resultStatus: event.status,
        error: event.error,
        createdAt: event.createdAt.toISOString(),
        payloadSnippet: JSON.stringify(payload),
      };
    }),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

const asText = (value: unknown) =>
  typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";

export async function recordEvent(
  db: SalesDb,
  event: {
    provider: string;
    eventType: string;
    payload: unknown;
    status: "processed" | "ignored" | "failed" | "success";
    error?: string | null;
  },
) {
  await db
    .insertInto("salesWebhookEvents")
    .values({ ...event, payload: JSON.stringify(event.payload) })
    .execute();
}

/** The workspace an incoming webhook address belongs to. */
export async function findWebhookCompany(key: string): Promise<string | null> {
  const route = await publicDb
    .selectFrom("sales_webhook_routes")
    .select("company_id")
    .where("provider", "=", PROVIDER)
    .where("key_hash", "=", hashKey(key))
    .executeTakeFirst();
  return route?.company_id ?? null;
}

/** Refuses everything until the workspace has set a token. */
export async function isWebhookAuthorized(
  ctx: Scope,
  provided: string,
): Promise<boolean> {
  const config = await readConfig(ctx.db);
  const expected = openSecret(
    ctx.companyId,
    "steadfast_webhook_secret",
    config?.webhookSecret ?? null,
  );
  if (!expected) return false;
  return timingSafeEqual(
    Buffer.from(hashKey(provided)),
    Buffer.from(hashKey(expected)),
  );
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Apply one Steadfast event: update the order, or add it when it is new. */
export async function handleSteadfastWebhook(
  ctx: Scope & { entitlements: Entitlements },
  payload: Record<string, unknown>,
): Promise<{ matched: boolean; orderId: string | null }> {
  const consignmentId =
    asText(payload.consignment_id ?? payload.consignmentId) || null;
  const invoice = asText(
    payload.invoice ?? payload.invoice_id ?? payload.order_id,
  );
  const rawStatus = asText(
    payload.status ?? payload.delivery_status,
  ).toLowerCase();
  const status = mapCourierStatus(rawStatus);
  const cod = asText(payload.cod_amount ?? payload.codAmount);
  const codAmount = cod && Number.isFinite(Number(cod)) ? Number(cod) : null;

  let orderId: string | null = null;
  let error: string | null = null;
  try {
    const existing =
      invoice || consignmentId
        ? await ctx.db
            .selectFrom("salesOrders")
            .select([
              "id",
              "consignmentId",
              "codAmount",
              "courierInvoice",
              "courierAttempts",
              "courierRequestedAt",
              "courierBookedAt",
            ])
            .where((eb) =>
              eb.or([
                ...(invoice
                  ? [
                      eb("externalOrderId", "=", invoice),
                      eb("courierInvoice", "=", invoice),
                    ]
                  : []),
                ...(UUID.test(invoice) ? [eb("id", "=", invoice)] : []),
                ...(consignmentId
                  ? [eb("consignmentId", "=", consignmentId)]
                  : []),
              ]),
            )
            // The consignment is unique; an invoice may be reused.
            .orderBy((eb) =>
              eb
                .case()
                .when("consignmentId", "=", consignmentId ?? "")
                .then(0)
                .when("courierInvoice", "=", invoice)
                .then(1)
                .else(2)
                .end(),
            )
            .orderBy("createdAt", "desc")
            .limit(1)
            .executeTakeFirst()
        : undefined;
    // News of a parcel that was taken back must not touch the order.
    const isPast =
      existing !== undefined &&
      existing.courierAttempts > 0 &&
      (consignmentId === null || existing.consignmentId !== consignmentId) &&
      (!existing.courierRequestedAt || existing.courierInvoice !== invoice);
    if (isPast) {
      error = "This parcel no longer belongs to its order.";
    } else if (existing && status) {
      await ctx.db.transaction().execute(async (trx) => {
        await trx
          .updateTable("salesOrders")
          .set({
            status,
            sourceStatusRaw: rawStatus,
            consignmentId: consignmentId ?? existing.consignmentId,
            codAmount: codAmount ?? existing.codAmount,
            ...(existing.courierRequestedAt &&
              !existing.courierBookedAt && { courierBookedAt: new Date() }),
            updatedAt: new Date(),
          })
          .where("id", "=", existing.id)
          .execute();
        await settleStock(trx, null, [existing.id], { allowShort: true });
      });
      orderId = existing.id;
    } else if (existing) {
      error = `Unrecognized status: "${rawStatus}"`;
    } else {
      orderId = await addOrderFromWebhook(ctx, payload, {
        externalOrderId: invoice || consignmentId || "",
        consignmentId,
        status: status ?? "PENDING",
        rawStatus,
        codAmount,
      });
      if (!orderId) {
        error = `No order matches invoice "${invoice}" or consignment "${consignmentId ?? ""}".`;
      }
    }
  } catch (err) {
    if (!(err instanceof AppError)) {
      logger.error(
        { companyId: ctx.companyId, err: formatError(err) },
        "Courier webhook failed",
      );
    }
    error = err instanceof AppError ? err.message : "Could not save the order.";
  }

  await recordEvent(ctx.db, {
    provider: PROVIDER,
    eventType: rawStatus || "status_update",
    payload,
    status: orderId ? "processed" : "ignored",
    error,
  });
  if (orderId) {
    await ctx.db
      .updateTable("salesCourierConfigs")
      .set({ lastSyncedAt: new Date() })
      .where("provider", "=", PROVIDER)
      .execute();
  }
  return { matched: Boolean(orderId), orderId };
}

async function addOrderFromWebhook(
  ctx: Scope & { entitlements: Entitlements },
  payload: Record<string, unknown>,
  order: {
    externalOrderId: string;
    consignmentId: string | null;
    status: SalesOrderStatus;
    rawStatus: string;
    codAmount: number | null;
  },
): Promise<string | null> {
  const name = asText(payload.recipient_name ?? payload.customer_name);
  const phoneRaw = asText(payload.recipient_phone ?? payload.customer_phone);
  const address = asText(payload.recipient_address ?? payload.customer_address);
  if (!order.externalOrderId || !name || !phoneRaw) return null;
  if (!ctx.entitlements.canWrite) {
    throw new SalesError("The subscription has ended, so no order was added.");
  }

  const phone = normalizePhone(phoneRaw) || null;
  const known = await findBusinessMatch(ctx.db, { name, phone });
  const dual = known
    ? null
    : await resolveDualGeocoding(await getGeocodingKeys(ctx), name, address);

  return ctx.db.transaction().execute(async (trx) => {
    await reserveQuota(trx, ctx, { businesses: known ? 0 : 1, orders: 1 });
    // The quota lock is held only on limited plans, so look again here.
    const business = known ?? (await findBusinessMatch(trx, { name, phone }));
    let businessId = business?.id;
    if (!businessId) {
      const district =
        extractDistrictFromText(address) ??
        extractDistrictFromText(dual?.primaryFormattedAddress);
      const created = await trx
        .insertInto("salesBusinesses")
        .values({
          name,
          address: text(address) ?? dual?.primaryFormattedAddress ?? null,
          phoneRaw,
          phoneNormalized: phone,
          district,
          area: text(address) ?? district,
          latitude: dual?.primaryLatitude ?? null,
          longitude: dual?.primaryLongitude ?? null,
          osmLatitude: dual?.osm?.latitude ?? null,
          osmLongitude: dual?.osm?.longitude ?? null,
          osmPlaceId: dual?.osm?.placeId ?? null,
          osmFormattedAddress: dual?.osm?.formattedAddress ?? null,
          googleLatitude: dual?.google?.latitude ?? null,
          googleLongitude: dual?.google?.longitude ?? null,
          googlePlaceId: dual?.google?.placeId ?? null,
          googleFormattedAddress: dual?.google?.formattedAddress ?? null,
          placeProvider: dual?.google?.success ? "google" : "geoapify",
          coordinateSource: "webhook_dual_geocoded",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      businessId = created.id;
    }
    // Steadfast repeats events; a second copy updates the same order.
    const saved = await trx
      .insertInto("salesOrders")
      .values({
        businessId,
        source: PROVIDER,
        orderedAt: new Date(),
        externalOrderId: order.externalOrderId,
        consignmentId: order.consignmentId,
        status: order.status,
        sourceStatusRaw: order.rawStatus,
        codAmount: order.codAmount,
        totalAmountBdt: order.codAmount,
      })
      .onConflict((oc) =>
        oc.columns(["source", "externalOrderId"]).doUpdateSet({
          status: order.status,
          sourceStatusRaw: order.rawStatus,
          updatedAt: new Date(),
        }),
      )
      .returning("id")
      .executeTakeFirstOrThrow();
    return saved.id;
  });
}
