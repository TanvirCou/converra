import {
  type AutocompleteSuggestion,
  type BusinessFilters,
  type BusinessInput,
  type BusinessListItem,
  extractDistrictFromText,
  type GeocodeAddressActionResult,
  type LocationSuggestion,
} from "@converra/shared";
import { type Selectable, sql } from "kysely";
import {
  likeTerm,
  normalizePhone,
  num,
  requireAlso,
  reserveQuota,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
  text,
} from "./context.js";
import { writtenAddress } from "./business-address.js";
import { balanceOf, paidTotals, refuseIfPaid } from "./payments.service.js";
import {
  fetchProvider,
  type ProviderJson,
  resolveDualGeocoding,
} from "./geocoding.js";
import { getGeocodingKeys } from "./map-settings.service.js";
import { listStages, stageOf } from "./stages.service.js";
import { settleStock } from "./stock.service.js";

type BusinessRow = Selectable<SalesTables["salesBusinesses"]>;

/** Businesses matching the list and map filters, aliased `b`. */
export function filterBusinesses(db: SalesDb, filters: BusinessFilters = {}) {
  let query = db.selectFrom("salesBusinesses as b");
  if (filters.isActive !== undefined) {
    query = query.where("b.isActive", "=", filters.isActive);
  }
  for (const column of ["category", "area", "district"] as const) {
    const value = filters[column]?.trim();
    if (value && value !== "ALL")
      query = query.where(`b.${column}`, "=", value);
  }
  const q = filters.q?.trim();
  if (q) {
    const term = likeTerm(q);
    const phone = normalizePhone(q);
    query = query.where((eb) =>
      eb.or([
        eb("b.name", "ilike", term),
        eb("b.phoneRaw", "ilike", term),
        eb("b.contactName", "ilike", term),
        eb("b.address", "ilike", term),
        eb("b.area", "ilike", term),
        ...(phone ? [eb("b.phoneNormalized", "like", likeTerm(phone))] : []),
      ]),
    );
  }
  if (filters.orderColor === "YELLOW") {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom("salesOrders as fo")
          .select("fo.id")
          .whereRef("fo.businessId", "=", "b.id")
          .where("fo.status", "=", "PENDING"),
      ),
    );
  } else if (filters.orderColor === "GREEN" || filters.orderColor === "RED") {
    const wantsOrders = filters.orderColor === "GREEN";
    query = query.where((eb) => {
      const hasOrder = eb.exists(
        eb
          .selectFrom("salesOrders as fo")
          .select("fo.id")
          .whereRef("fo.businessId", "=", "b.id"),
      );
      return wantsOrders ? hasOrder : eb.not(hasOrder);
    });
  }
  return query;
}

export async function getBusinesses(
  ctx: SalesContext,
  filters?: BusinessFilters,
): Promise<BusinessListItem[]> {
  const rows = await filterBusinesses(ctx.db, filters)
    .leftJoin(
      (eb) =>
        eb
          .selectFrom("salesOrders")
          .select((s) => [
            "businessId",
            s.fn.countAll<string>().as("orderCount"),
            s.fn.max("orderedAt").as("latestOrderedAt"),
          ])
          .groupBy("businessId")
          .as("stats"),
      (join) => join.onRef("stats.businessId", "=", "b.id"),
    )
    .selectAll("b")
    .select(["stats.orderCount", "stats.latestOrderedAt"])
    // Latest dated order first; businesses without one come last.
    .orderBy("stats.latestOrderedAt", (ob) => ob.desc().nullsLast())
    .orderBy("b.createdAt", "desc")
    .execute();

  return rows.map((b) => ({
    id: b.id,
    name: b.name,
    category: b.category,
    area: b.area,
    district: b.district,
    contactName: b.contactName,
    phoneRaw: b.phoneRaw,
    phoneNormalized: b.phoneNormalized,
    address: writtenAddress(b),
    latitude: num(b.latitude),
    longitude: num(b.longitude),
    coordinateSource: b.coordinateSource,
    isActive: b.isActive,
    orderCount: Number(b.orderCount ?? 0),
    customerType: b.customerType,
    isGreen: true,
    createdAt: b.createdAt.toISOString(),
    latestOrderTime: b.latestOrderedAt?.getTime() ?? null,
  }));
}

export async function getBusiness(ctx: SalesContext, id: string) {
  const business = await ctx.db
    .selectFrom("salesBusinesses")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!business) return null;
  const seesOrders = ctx.permissions?.can_view_orders ?? true;
  const orders = !seesOrders
    ? []
    : await ctx.db
        .selectFrom("salesOrders as o")
        .leftJoin(paidTotals(ctx.db).as("paid"), "paid.orderId", "o.id")
        .selectAll("o")
        .select("paid.paidBdt")
        .where("o.businessId", "=", id)
        .orderBy("o.orderedAt", (ob) => ob.desc().nullsLast())
        .orderBy("o.createdAt", "desc")
        .execute();
  const stages = await listStages(ctx.db);
  const items = orders.length
    ? await ctx.db
        .selectFrom("salesOrderItems as i")
        .innerJoin("salesOrders as o", "o.id", "i.orderId")
        .leftJoin("salesProducts as p", "p.id", "i.productId")
        .select([
          "i.id",
          "i.orderId",
          "i.quantity",
          "i.unitPriceBdt",
          "i.sourceProductName",
          "p.name as productName",
        ])
        .where("o.businessId", "=", id)
        .orderBy("i.createdAt")
        .execute()
    : [];

  return {
    ...business,
    address: writtenAddress(business),
    latitude: num(business.latitude),
    longitude: num(business.longitude),
    osmLatitude: num(business.osmLatitude),
    osmLongitude: num(business.osmLongitude),
    googleLatitude: num(business.googleLatitude),
    googleLongitude: num(business.googleLongitude),
    customLatitude: num(business.customLatitude),
    customLongitude: num(business.customLongitude),
    orderCount: orders.length,
    isGreen: business.isActive,
    orders: orders.map((o) => ({
      id: o.id,
      externalOrderId: o.externalOrderId,
      orderedAt: o.orderedAt?.toISOString() ?? null,
      status: o.status,
      stage: stageOf(stages, o),
      source: o.source,
      totalBdt: num(o.totalAmountBdt),
      balance: balanceOf(o),
      items: items
        .filter((i) => i.orderId === o.id)
        .map((i) => ({
          id: i.id,
          name: i.sourceProductName || i.productName || "Unspecified Item",
          quantity: Number(i.quantity),
          unitPriceBdt: Number(i.unitPriceBdt),
          totalBdt: Number(i.quantity) * Number(i.unitPriceBdt),
        })),
    })),
  };
}

export async function getBusinessFilterOptions(ctx: SalesContext) {
  const distinct = async (column: "category" | "area" | "district") => {
    const rows = await ctx.db
      .selectFrom("salesBusinesses")
      .select(column)
      .distinct()
      .where(column, "is not", null)
      .where(column, "!=", "")
      .orderBy(column)
      .execute();
    return rows.map((row) => row[column] as string);
  };
  const [categories, areas, districts] = await Promise.all([
    distinct("category"),
    distinct("area"),
    distinct("district"),
  ]);
  return { categories, areas, districts };
}

export async function geocodeAddressAction(
  ctx: SalesContext,
  businessName: string,
  location: string,
): Promise<GeocodeAddressActionResult> {
  if (!location.trim()) {
    throw new SalesError("Please enter an address or area to search.");
  }
  const dual = await resolveDualGeocoding(
    await getGeocodingKeys(ctx),
    businessName,
    location,
  );
  const success = dual.primaryLatitude !== null;
  return {
    success,
    latitude: dual.primaryLatitude ?? undefined,
    longitude: dual.primaryLongitude ?? undefined,
    formattedAddress: dual.primaryFormattedAddress ?? location,
    // What the person wrote says more than the address a map found for it.
    resolvedDistrict:
      extractDistrictFromText(location) ??
      extractDistrictFromText(dual.primaryFormattedAddress),
    osmLatitude: dual.osm?.latitude,
    osmLongitude: dual.osm?.longitude,
    osmPlaceId: dual.osm?.placeId,
    osmFormattedAddress: dual.osm?.formattedAddress,
    googleLatitude: dual.google?.latitude,
    googleLongitude: dual.google?.longitude,
    googlePlaceId: dual.google?.placeId,
    googleFormattedAddress: dual.google?.formattedAddress,
    providerUsed: dual.providerUsed,
    error: success
      ? undefined
      : "Location could not be verified on Google Map or Open Street Map.",
  };
}

const ROAD_WORDS = /\b(road|rd|lane|ln|avenue|ave|street|st|sarani)\b/gi;
const withoutRoadWords = (value: string) =>
  value.replace(ROAD_WORDS, "").replace(/\s+/g, " ").trim();

async function googleSuggestions(
  key: string,
  query: string,
): Promise<AutocompleteSuggestion[]> {
  const { data } = await fetchProvider(
    `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&components=country:BD&key=${encodeURIComponent(key)}`,
  );
  if (data?.status !== "OK") return [];
  return (data.results as ProviderJson[])
    .slice(0, 6)
    .map((result) => {
      const district = extractDistrictFromText(result.formatted_address) ?? "";
      const component = (types: string[]) =>
        result.address_components?.find((part: ProviderJson) =>
          types.some((type) => part.types.includes(type)),
        )?.long_name;
      return {
        formatted: result.formatted_address,
        area:
          component(["sublocality", "sublocality_level_1"]) ||
          component(["neighborhood"]) ||
          component(["locality"]) ||
          district,
        district,
        latitude: Number(result.geometry?.location?.lat),
        longitude: Number(result.geometry?.location?.lng),
        placeId: result.place_id,
        provider: "GOOGLE" as const,
      };
    })
    .filter((s) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude));
}

async function geoapifySuggestions(
  key: string,
  query: string,
  limit: number,
): Promise<AutocompleteSuggestion[]> {
  const { data } = await fetchProvider(
    `https://api.geoapify.com/v1/geocode/autocomplete?text=${encodeURIComponent(query)}&filter=countrycode:bd&limit=${limit}&apiKey=${encodeURIComponent(key)}`,
  );
  return ((data?.features ?? []) as ProviderJson[])
    .map((feature) => {
      const p = feature.properties || {};
      const [lon, lat] = feature.geometry?.coordinates || [p.lon, p.lat];
      return {
        formatted: p.formatted as string,
        area:
          p.suburb ||
          p.neighbourhood ||
          p.quarter ||
          p.district ||
          p.city ||
          p.street ||
          "",
        district:
          extractDistrictFromText(
            [p.formatted, p.city, p.county, p.state].filter(Boolean).join(" "),
          ) ?? "",
        latitude: Number(lat),
        longitude: Number(lon),
        placeId: p.place_id,
        provider: "GEOAPIFY" as const,
      };
    })
    .filter(
      (s) =>
        s.formatted &&
        Number.isFinite(s.latitude) &&
        Number.isFinite(s.longitude),
    );
}

/**
 * Address suggestions while typing. `multiQuery` tries several phrasings, for
 * the auto-detect button.
 */
export async function searchAddressAutocomplete(
  ctx: SalesContext,
  query: string,
  multiQuery = false,
): Promise<AutocompleteSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const keys = await getGeocodingKeys(ctx);

  if (keys.google) {
    const found = await googleSuggestions(keys.google, trimmed).catch(() => []);
    if (found.length > 0) return found;
  }
  if (!keys.geoapify) return [];

  const full = trimmed.replace(/,+/g, " ").replace(/\s+/g, " ");
  const [poi, ...rest] = trimmed.split(",").map((part) => part.trim());
  const area = withoutRoadWords(rest.join(" "));
  const focused = (area ? `${poi} ${area}` : withoutRoadWords(full)) || full;
  const queries = multiQuery
    ? new Set([full, focused, ...(rest.length > 0 && poi ? [poi] : [])])
    : new Set([focused]);

  const found = (
    await Promise.all(
      [...queries].map((q) =>
        geoapifySuggestions(keys.geoapify, q, 8).catch(() => []),
      ),
    )
  ).flat();
  const terms = full
    .toLowerCase()
    .split(" ")
    .filter((term) => term.length > 1);
  const score = (s: AutocompleteSuggestion) =>
    terms.filter((term) => s.formatted.toLowerCase().includes(term)).length;
  const unique = new Map(found.map((s) => [s.formatted, s]));
  return [...unique.values()].sort((a, b) => score(b) - score(a)).slice(0, 7);
}

export async function searchLocationSuggestions(
  ctx: SalesContext,
  query: string,
): Promise<LocationSuggestion[]> {
  const found = await searchAddressAutocomplete(ctx, query);
  return found.slice(0, 5).map((s) => ({
    placeId: s.placeId ?? "",
    latitude: s.latitude,
    longitude: s.longitude,
    formattedAddress: s.formatted,
  }));
}

export function findBusinessMatch(
  db: SalesDb,
  match: { name: string; phone?: string | null; externalPlaceId?: string },
) {
  return db
    .selectFrom("salesBusinesses")
    .selectAll()
    .where((eb) =>
      eb.or([
        eb(sql`lower(name)`, "=", match.name.trim().toLowerCase()),
        ...(match.phone ? [eb("phoneNormalized", "=", match.phone)] : []),
        ...(match.externalPlaceId
          ? [eb("externalPlaceId", "=", match.externalPlaceId)]
          : []),
      ]),
    )
    .orderBy("isActive", "desc")
    .orderBy("createdAt")
    .limit(1)
    .executeTakeFirst();
}

const pair = (
  lat: number | null | undefined,
  lng: number | null | undefined,
): [number, number] | null => (lat != null && lng != null ? [lat, lng] : null);

/** The columns a business form describes, geocoding when it has no pin. */
export async function resolveBusinessForm(
  ctx: SalesContext,
  data: BusinessInput,
) {
  let address = text(data.address);
  const area = text(data.area);
  let main = pair(data.latitude, data.longitude);
  let osm = pair(data.osmLatitude, data.osmLongitude) ?? main;
  // Only a place Google found itself; without one the Google map shows the main pin.
  let google = pair(data.googleLatitude, data.googleLongitude);
  let osmPlaceId = data.osmPlaceId;
  let googlePlaceId = data.googlePlaceId;

  if (!main && (address || area)) {
    const dual = await resolveDualGeocoding(
      await getGeocodingKeys(ctx),
      data.name,
      [address, area].filter(Boolean).join(", "),
      "BOTH",
      text(data.district),
    );
    main = pair(dual.primaryLatitude, dual.primaryLongitude);
    if (main) {
      osm = pair(dual.osm?.latitude, dual.osm?.longitude) ?? main;
      google = pair(dual.google?.latitude, dual.google?.longitude) ?? google;
      osmPlaceId = osmPlaceId || dual.osm?.placeId;
      googlePlaceId = googlePlaceId || dual.google?.placeId;
      address = address || (dual.primaryFormattedAddress ?? null);
    }
  }

  let district = text(data.district);
  if (!district || district === "Dhaka") {
    district = extractDistrictFromText(
      [area, address].filter(Boolean).join(", "),
      district,
    );
  }
  const custom = pair(data.customLatitude, data.customLongitude);

  return {
    details: {
      name: data.name.trim(),
      category: text(data.category),
      ...(data.customerType && { customerType: data.customerType }),
      area,
      district,
      contactName: text(data.contactName),
      phoneRaw: text(data.phoneRaw),
      phoneNormalized: normalizePhone(data.phoneRaw) || null,
      address,
    },
    /** Only what is known, so an edit never erases an existing pin. */
    location: {
      ...(main && {
        latitude: main[0],
        longitude: main[1],
        coordinateSource: "dual_verified",
      }),
      ...(osm && {
        osmLatitude: osm[0],
        osmLongitude: osm[1],
        osmFormattedAddress: text(data.osmFormattedAddress) ?? address,
      }),
      ...(google && {
        googleLatitude: google[0],
        googleLongitude: google[1],
        googleFormattedAddress: text(data.googleFormattedAddress),
      }),
      ...(osmPlaceId && { osmPlaceId }),
      ...(googlePlaceId && { googlePlaceId }),
      ...(custom && { customLatitude: custom[0], customLongitude: custom[1] }),
      placeProvider:
        text(data.placeProvider) ??
        (google ? "google" : osm ? "geoapify" : null),
    },
  };
}

const known = <T extends object>(values: T) =>
  Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null),
  ) as Partial<{ [K in keyof T]: NonNullable<T[K]> }>;

const NO_GOOGLE_PIN = {
  googleLatitude: null,
  googleLongitude: null,
  googlePlaceId: null,
  googleFormattedAddress: null,
};

const restoredMessage = (name: string) =>
  `‘${name}’ was previously archived. It has been restored with its order history.`;

export async function createBusiness(ctx: SalesContext, data: BusinessInput) {
  const { details, location } = await resolveBusinessForm(ctx, data);

  return ctx.db.transaction().execute(async (trx) => {
    const existing = await findBusinessMatch(trx, {
      name: details.name,
      phone: details.phoneNormalized,
    });
    if (existing?.isActive) {
      throw new SalesError(
        `‘${existing.name}’ already exists in the active client directory.`,
        409,
        { isExisting: true, businessId: existing.id },
      );
    }
    await reserveQuota(trx, ctx, { businesses: 1 });
    if (existing) {
      const { name: _name, ...changes } = known({ ...details, ...location });
      await trx
        .updateTable("salesBusinesses")
        .set({
          ...(location.latitude !== undefined && NO_GOOGLE_PIN),
          ...changes,
          isActive: true,
          updatedAt: new Date(),
        })
        .where("id", "=", existing.id)
        .execute();
      return {
        success: true,
        businessId: existing.id,
        restored: true,
        message: restoredMessage(existing.name),
      };
    }
    const { id } = await trx
      .insertInto("salesBusinesses")
      .values({ ...details, ...location })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { success: true, businessId: id };
  });
}

export async function updateBusiness(
  ctx: SalesContext,
  id: string,
  data: BusinessInput,
) {
  const { details, location } = await resolveBusinessForm(ctx, data);
  const existing = await ctx.db
    .selectFrom("salesBusinesses")
    .select([
      "address",
      "area",
      "district",
      "coordinateSource",
      "latitude",
      "longitude",
    ])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!existing) throw new SalesError("Business not found.", 404);
  const differs = (saved: unknown, next?: number) =>
    next !== undefined &&
    (saved === null || Math.abs(Number(saved) - next) > 0.000001);
  const addressChanged =
    (writtenAddress(existing) ?? "") !== (details.address ?? "");
  const moved =
    addressChanged ||
    differs(existing.latitude, location.latitude) ||
    differs(existing.longitude, location.longitude);
  return updated(
    await ctx.db
      .updateTable("salesBusinesses")
      .set({
        ...details,
        // The old Google pin stays only while the address and location are the same.
        ...(moved && NO_GOOGLE_PIN),
        // Without a new pin, a changed address still counts over the imported one.
        ...(addressChanged && { coordinateSource: null }),
        ...location,
        updatedAt: new Date(),
      })
      .where("id", "=", id)
      .executeTakeFirst(),
  );
}

function updated(result: { numUpdatedRows: bigint }) {
  if (result.numUpdatedRows === 0n) {
    throw new SalesError("Business not found.", 404);
  }
  return { success: true };
}

export async function archiveBusiness(ctx: SalesContext, id: string) {
  return updated(
    await ctx.db
      .updateTable("salesBusinesses")
      .set({ isActive: false, updatedAt: new Date() })
      .where("id", "=", id)
      .executeTakeFirst(),
  );
}

export async function restoreBusiness(ctx: SalesContext, id: string) {
  return ctx.db.transaction().execute(async (trx) => {
    const business = await trx
      .selectFrom("salesBusinesses")
      .select("isActive")
      .where("id", "=", id)
      .executeTakeFirst();
    if (!business) throw new SalesError("Business not found.", 404);
    if (business.isActive) return { success: true };
    await reserveQuota(trx, ctx, { businesses: 1 });
    await trx
      .updateTable("salesBusinesses")
      .set({ isActive: true, updatedAt: new Date() })
      .where("id", "=", id)
      .execute();
    return { success: true };
  });
}

/** Permanently delete businesses together with their orders. */
export async function bulkDeleteBusinesses(ctx: SalesContext, ids: string[]) {
  const count = await ctx.db.transaction().execute(async (trx) => {
    await refuseIfPaid(trx, { businessIds: ids });
    const orders = await trx
      .selectFrom("salesOrders")
      .select("id")
      .where("businessId", "in", ids)
      .execute();
    if (orders.length > 0) {
      requireAlso(
        ctx,
        "can_delete_orders",
        "Deleting a customer deletes their orders too, which you may not do. Archive the customer instead.",
      );
    }
    await settleStock(
      trx,
      ctx.userId,
      orders.map((order) => order.id),
      { deleting: true },
    );
    await trx
      .deleteFrom("salesOrders")
      .where("businessId", "in", ids)
      .execute();
    const result = await trx
      .deleteFrom("salesBusinesses")
      .where("id", "in", ids)
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  });
  if (count === 0) throw new SalesError("Business not found.", 404);
  return { success: true, count };
}

export type { BusinessRow };
export { restoredMessage };
