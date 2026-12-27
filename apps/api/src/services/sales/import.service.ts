import { createHash } from "node:crypto";
import {
  type CachedBusinessResolution,
  extractDistrictFromText,
  type GeocodeEngine,
  type RawImportRow,
  type ResolvedImportRow,
} from "@converra/shared";
import type { Insertable, Updateable } from "kysely";
import type { BusinessRow } from "./businesses.service.js";
import {
  normalizePhone,
  num,
  reserveQuota,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { type GeocodingKeys, resolveDualGeocoding } from "./geocoding.js";
import { getGeocodingKeys } from "./map-settings.service.js";
import { findMatchingBusiness } from "./place-matching.js";
import { mapImportStatus } from "./status.js";
import { settleStock } from "./stock.service.js";

const CHUNK = 500;

function* chunks<T>(rows: T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += CHUNK) yield rows.slice(i, i + CHUNK);
}

/**
 * Businesses a sheet may refer to. The phone decides; a shared name counts only
 * when the phones or the places do not contradict it.
 */
interface SheetBusiness {
  name: string;
  phone: string;
  location: string;
  id?: string;
}

async function loadMatches(db: SalesDb, rows: SheetBusiness[]) {
  const names = [...new Set(rows.map((r) => r.name.trim().toLowerCase()))];
  const phones = [...new Set(rows.map((r) => r.phone).filter(Boolean))];
  const ids = [...new Set(rows.flatMap((r) => (r.id ? [r.id] : [])))];
  const found: BusinessRow[] = [];
  for (const part of chunks(names)) {
    found.push(
      ...(await db
        .selectFrom("salesBusinesses")
        .selectAll()
        .where((eb) => eb(eb.fn<string>("lower", ["name"]), "in", part))
        .execute()),
    );
  }
  for (const part of chunks(phones)) {
    found.push(
      ...(await db
        .selectFrom("salesBusinesses")
        .selectAll()
        .where("phoneNormalized", "in", part)
        .execute()),
    );
  }
  for (const part of chunks(ids)) {
    found.push(
      ...(await db
        .selectFrom("salesBusinesses")
        .selectAll()
        .where("id", "in", part)
        .execute()),
    );
  }
  const byId = new Map(found.map((b) => [b.id, b]));
  const all = [...byId.values()];
  const byName = Map.groupBy(all, (b) => b.name.trim().toLowerCase());
  const byPhone = Map.groupBy(all, (b) => b.phoneNormalized);
  return ({ name, phone, location, id }: SheetBusiness) =>
    (id ? byId.get(id) : undefined) ??
    findMatchingBusiness({ name, phoneNormalized: phone, location }, [
      ...((phone && byPhone.get(phone)) || []),
      ...(byName.get(name.trim().toLowerCase()) ?? []),
    ]);
}

async function resolveBusiness(
  keys: GeocodingKeys,
  raw: RawImportRow,
  match: BusinessRow | undefined,
  engine: GeocodeEngine,
): Promise<CachedBusinessResolution> {
  let osm = {
    lat: num(match?.osmLatitude ?? match?.latitude) ?? undefined,
    lng: num(match?.osmLongitude ?? match?.longitude) ?? undefined,
    placeId: match?.osmPlaceId ?? undefined,
    address: match?.osmFormattedAddress ?? undefined,
  };
  let google = {
    lat: num(match?.googleLatitude) ?? undefined,
    lng: num(match?.googleLongitude) ?? undefined,
    placeId: match?.googlePlaceId ?? undefined,
    address: match?.googleFormattedAddress ?? undefined,
  };
  let confidence = 1;
  const wantsOsm = engine !== "GOOGLE" && osm.lat === undefined;
  const wantsGoogle = engine !== "GEOAPIFY" && google.lat === undefined;
  if (wantsOsm || wantsGoogle) {
    const dual = await resolveDualGeocoding(
      keys,
      raw.businessName,
      raw.location,
      wantsOsm && wantsGoogle ? "BOTH" : wantsGoogle ? "GOOGLE" : "GEOAPIFY",
    );
    confidence =
      (dual.google?.success ? dual.google : dual.osm)?.confidence ?? 0;
    if (osm.lat === undefined && dual.osm?.success) {
      osm = {
        lat: dual.osm.latitude,
        lng: dual.osm.longitude,
        placeId: dual.osm.placeId,
        address: dual.osm.formattedAddress,
      };
    }
    if (wantsGoogle && dual.google?.success) {
      google = {
        lat: dual.google.latitude,
        lng: dual.google.longitude,
        placeId: dual.google.placeId,
        address: dual.google.formattedAddress,
      };
    }
  }
  const latitude = google.lat ?? osm.lat;
  const longitude = google.lng ?? osm.lng;
  return {
    isExisting: Boolean(match),
    existingId: match?.id,
    placeId:
      google.placeId || osm.placeId || match?.externalPlaceId || undefined,
    latitude,
    longitude,
    formattedAddress:
      google.address || osm.address || match?.address || raw.location,
    geocodeStatus: latitude === undefined ? "needs_location" : "resolved",
    confidence,
    osmLatitude: osm.lat,
    osmLongitude: osm.lng,
    osmPlaceId: osm.placeId,
    osmFormattedAddress: osm.address,
    googleLatitude: google.lat,
    googleLongitude: google.lng,
    googlePlaceId: google.placeId,
    googleFormattedAddress: google.address,
    providerUsed:
      google.lat !== undefined
        ? osm.lat !== undefined
          ? "BOTH"
          : "GOOGLE"
        : osm.lat !== undefined
          ? "GEOAPIFY"
          : "NONE",
  };
}

const dedupeKey = (name: string, phone: string) =>
  phone.length >= 7 ? `phone_${phone}` : `name_${name.trim().toLowerCase()}`;

/** Match and locate a few rows; the screen repeats this to show progress. */
export async function previewAndGeocodeChunk(
  ctx: SalesContext,
  rows: RawImportRow[],
  knownCache: Record<string, CachedBusinessResolution> = {},
  engine: GeocodeEngine = "BOTH",
) {
  const cache = new Map(Object.entries(knownCache));
  const keys = await getGeocodingKeys(ctx);
  const named = rows.map((raw) => ({
    raw,
    name: raw.businessName,
    phone: normalizePhone(raw.phoneRaw),
    location: raw.location,
  }));
  const findMatch = await loadMatches(ctx.db, named);

  // One lookup per distinct business, a few at a time.
  const missing = new Map(
    named
      .map((row) => [dedupeKey(row.name, row.phone), row] as const)
      .filter(([key]) => !cache.has(key))
      .reverse(),
  );
  const queue = [...missing];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [key, row] = next;
        cache.set(
          key,
          await resolveBusiness(keys, row.raw, findMatch(row), engine),
        );
      }
    }),
  );

  const resolved = named.map(({ raw, name, phone }): ResolvedImportRow => {
    const key = dedupeKey(name, phone);
    const { isExisting, existingId, ...location } = cache.get(
      key,
    ) as CachedBusinessResolution;
    return {
      ...location,
      rowId: raw.rowId,
      businessName: name.trim(),
      category: raw.category?.trim() || "General",
      location: raw.location.trim(),
      totalPrice: raw.totalPrice && raw.totalPrice > 0 ? raw.totalPrice : null,
      phoneRaw: raw.phoneRaw.trim().replace(/^(?=1[3-9]\d{8}$)/, "0"),
      phoneNormalized: phone,
      date: raw.date,
      status: mapImportStatus(raw.statusRaw),
      statusRaw: raw.statusRaw,
      isExistingBusiness: isExisting,
      existingBusinessId: existingId,
      businessDedupeKey: key,
      consignmentId: raw.consignmentId,
      trackingCode: raw.trackingCode,
      orderId: raw.orderId,
      invoice: raw.invoice,
    };
  });
  return {
    success: true,
    rows: resolved,
    updatedCache: Object.fromEntries(cache),
  };
}

const EMPTY_WORDS = new Set(["n/a", "na", "-", "none", "null", "undefined"]);
const field = (value?: string | null) => {
  const trimmed = value?.trim() ?? "";
  return EMPTY_WORDS.has(trimmed.toLowerCase()) ? "" : trimmed;
};

type ImportedOrder = Omit<
  Insertable<SalesTables["salesOrders"]>,
  "businessId" | "source" | "externalOrderId"
> & { source: string; externalOrderId: string; businessKey: string };

/**
 * Turn sheet rows into orders with one stable id each, so importing the same
 * file again updates its orders instead of adding them twice. Rows without any
 * id are identified by their content; a counter keeps identical rows apart.
 */
export function toImportedOrders(rows: ResolvedImportRow[]): ImportedOrder[] {
  const used = new Set<string>();
  return rows.map((row) => {
    const invoice = field(row.invoice);
    const orderId = field(row.orderId);
    const tracking = field(row.trackingCode);
    const consignment = field(row.consignmentId);
    const source =
      consignment || tracking || orderId ? "steadfast" : "excel_import";
    const withInvoice = (id: string) =>
      id && (invoice ? `${invoice}-${id}` : id);
    const base =
      invoice ||
      orderId ||
      tracking ||
      consignment ||
      `IMP-${createHash("sha256")
        .update(
          JSON.stringify([
            row.businessDedupeKey,
            row.date,
            row.totalPrice,
            row.location,
          ]),
        )
        .digest("hex")
        .slice(0, 16)}`;
    const candidates = [
      base,
      withInvoice(orderId),
      withInvoice(tracking),
      withInvoice(consignment),
    ].filter(Boolean);
    let id = candidates.find((candidate) => !used.has(candidate));
    for (let n = 2; !id; n++) {
      if (!used.has(`${base}-${n}`)) id = `${base}-${n}`;
    }
    used.add(id);

    const date = row.date ? new Date(row.date) : null;
    const total = row.totalPrice && row.totalPrice > 0 ? row.totalPrice : null;
    return {
      businessKey: row.businessDedupeKey,
      source,
      externalOrderId: id,
      orderedAt: date && !Number.isNaN(date.getTime()) ? date : null,
      status: row.status,
      sourceStatusRaw: row.statusRaw || null,
      consignmentId: consignment || orderId || null,
      trackingCode: tracking || null,
      codAmount: total,
      totalAmountBdt: total,
    };
  });
}

/** What an existing business gains from a sheet; it never loses anything. */
function missingDetails(
  existing: BusinessRow,
  row: ResolvedImportRow,
): Updateable<SalesTables["salesBusinesses"]> {
  const provider = row.googleLatitude !== undefined ? "google" : "geoapify";
  return {
    ...(!existing.isActive && { isActive: true }),
    ...(existing.osmLatitude === null &&
      row.osmLatitude !== undefined && {
        osmLatitude: row.osmLatitude,
        osmLongitude: row.osmLongitude,
        osmPlaceId: row.osmPlaceId ?? existing.osmPlaceId,
        osmFormattedAddress:
          row.osmFormattedAddress ?? existing.osmFormattedAddress,
      }),
    ...(existing.googleLatitude === null &&
      row.googleLatitude !== undefined && {
        googleLatitude: row.googleLatitude,
        googleLongitude: row.googleLongitude,
        googlePlaceId: row.googlePlaceId ?? existing.googlePlaceId,
        googleFormattedAddress:
          row.googleFormattedAddress ?? existing.googleFormattedAddress,
      }),
    ...(existing.latitude === null &&
      row.latitude !== undefined && {
        latitude: row.latitude,
        longitude: row.longitude,
        address: existing.address ?? row.formattedAddress,
        placeProvider: provider,
        externalPlaceId: row.placeId ?? existing.externalPlaceId,
      }),
    ...(row.category &&
      (!existing.category || existing.category === "General") &&
      row.category !== existing.category && { category: row.category }),
  };
}

export async function commitImportBatch(
  ctx: SalesContext,
  rows: ResolvedImportRow[],
) {
  if (rows.length === 0) throw new SalesError("No rows provided to commit.");
  const orders = toImportedOrders(rows);
  const groups = new Map<string, ResolvedImportRow>();
  for (const row of rows) {
    if (!groups.has(row.businessDedupeKey)) {
      groups.set(row.businessDedupeKey, row);
    }
  }

  const counts = await ctx.db.transaction().execute(async (trx) => {
    const toLookup = (row: ResolvedImportRow) => ({
      name: row.businessName,
      phone: normalizePhone(row.phoneRaw),
      location: row.location,
      id: row.existingBusinessId,
    });
    const findMatch = await loadMatches(
      trx,
      [...groups.values()].map(toLookup),
    );
    const matched = [...groups].map(
      ([key, row]) => [key, row, findMatch(toLookup(row))] as const,
    );
    const fresh = matched.filter(([, , existing]) => !existing);
    const restored = new Set(
      matched.flatMap(([, , b]) => (b && !b.isActive ? [b.id] : [])),
    );

    let alreadyImported = 0;
    for (const part of chunks(orders)) {
      const { count } = await trx
        .selectFrom("salesOrders")
        .select((eb) => eb.fn.countAll<string>().as("count"))
        .where((eb) =>
          eb.or(
            [...Map.groupBy(part, (o) => o.source)].map(([source, list]) =>
              eb.and([
                eb("source", "=", source),
                eb(
                  "externalOrderId",
                  "in",
                  list.map((o) => o.externalOrderId),
                ),
              ]),
            ),
          ),
        )
        .executeTakeFirstOrThrow();
      alreadyImported += Number(count);
    }
    await reserveQuota(trx, ctx, {
      businesses: fresh.length + restored.size,
      orders: orders.length - alreadyImported,
    });

    const businessIds = new Map<string, string>();
    for (const [key, row, existing] of matched) {
      if (!existing) continue;
      businessIds.set(key, existing.id);
      const changes = missingDetails(existing, row);
      if (Object.keys(changes).length > 0) {
        await trx
          .updateTable("salesBusinesses")
          .set({ ...changes, updatedAt: new Date() })
          .where("id", "=", existing.id)
          .execute();
      }
    }
    for (const part of chunks(fresh)) {
      const values = part.map(([key, row]) => {
        const id = crypto.randomUUID();
        businessIds.set(key, id);
        return {
          id,
          name: row.businessName,
          category: text(row.category) ?? "General",
          area: text(row.location),
          district:
            extractDistrictFromText(row.location) ??
            extractDistrictFromText(row.formattedAddress),
          phoneRaw: text(row.phoneRaw),
          phoneNormalized: normalizePhone(row.phoneRaw) || null,
          address: text(row.formattedAddress) ?? text(row.location),
          latitude: row.latitude ?? null,
          longitude: row.longitude ?? null,
          coordinateSource:
            row.latitude === undefined
              ? null
              : row.manualLocation
                ? "import_manual"
                : "import_geocoded",
          placeProvider:
            row.googleLatitude !== undefined
              ? "google"
              : row.osmLatitude !== undefined
                ? "geoapify"
                : null,
          externalPlaceId: row.placeId ?? null,
          osmLatitude: row.osmLatitude ?? null,
          osmLongitude: row.osmLongitude ?? null,
          osmPlaceId: row.osmPlaceId ?? null,
          osmFormattedAddress: row.osmFormattedAddress ?? null,
          googleLatitude: row.googleLatitude ?? null,
          googleLongitude: row.googleLongitude ?? null,
          googlePlaceId: row.googlePlaceId ?? null,
          googleFormattedAddress: row.googleFormattedAddress ?? null,
        };
      });
      await trx.insertInto("salesBusinesses").values(values).execute();
    }

    for (const part of chunks(orders)) {
      const saved = await trx
        .insertInto("salesOrders")
        .values(
          part.map(({ businessKey, ...order }) => ({
            ...order,
            businessId: businessIds.get(businessKey) as string,
            createdBy: ctx.userId,
          })),
        )
        .onConflict((oc) =>
          oc.columns(["source", "externalOrderId"]).doUpdateSet((eb) => ({
            businessId: eb.ref("excluded.businessId"),
            orderedAt: eb.ref("excluded.orderedAt"),
            status: eb.ref("excluded.status"),
            sourceStatusRaw: eb.ref("excluded.sourceStatusRaw"),
            consignmentId: eb.ref("excluded.consignmentId"),
            trackingCode: eb.ref("excluded.trackingCode"),
            codAmount: eb.ref("excluded.codAmount"),
            totalAmountBdt: eb.ref("excluded.totalAmountBdt"),
            updatedAt: new Date(),
          })),
        )
        .returning("id")
        .execute();
      // A sheet read again may cancel an order that has products on it.
      await settleStock(
        trx,
        ctx.userId,
        saved.map((order) => order.id),
        { allowShort: true },
      );
    }
    const result = {
      importedOrders: orders.length,
      newBusinesses: fresh.length,
      linkedBusinesses: matched.length - fresh.length,
    };
    await trx
      .insertInto("salesImportBatches")
      .values({ ...result, createdBy: ctx.userId })
      .execute();
    return result;
  });

  return {
    success: true,
    message: `Imported ${counts.importedOrders} orders across ${groups.size} businesses (${counts.newBusinesses} new, ${counts.linkedBusinesses} already in your directory).`,
    importedOrdersCount: counts.importedOrders,
    newBusinessesCount: counts.newBusinesses,
    linkedBusinessesCount: counts.linkedBusinesses,
  };
}
